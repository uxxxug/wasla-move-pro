# خطّةُ تفعيلِ دورِ التشغيلِ الأدنى على استضافةِ WASLA (`SEC-10` · ADR 0343)

**الحالة: خطّةٌ مكتوبةٌ لا تنفيذ.** لم يُلمَس خادمٌ ولا قاعدةٌ إنتاجيّةٌ ولا سرّ. كلُّ خطوةٍ أدناه **إجراءُ مالك**
على مضيفِ CasaOS (`wasla-db-1`، القاعدةُ `waslah`)، وتُنفَّذُ في نافذةِ صيانةٍ بنسخةٍ احتياطيّةٍ مُتحقَّقٍ منها.

## 0. ما الذي يتغيّر

| قبل | بعد |
|---|---|
| البوّاباتُ والعمّالُ يتّصلونَ بـ`postgres` (مالكُ كلِّ جدول) | يتّصلونَ بـ`wasla_move_runtime` (لا يملكُ شيئًا، `DML` وحدَه) |
| `scripts/migrate.ts` يتّصلُ بـ`postgres` | كما هو: `postgres` يبقى دورَ الهجرةِ والملكيّة |
| `TRUNCATE` و`DISABLE TRIGGER` و`DROP` ممكنةٌ من الخدمة | تُرفَضُ بـ`42501` (مقيسٌ في `tests/integration/runtime-role-least-privilege.test.ts`) |

## 1. فحصٌ مسبق (قراءةٌ فقط)

```sh
# على المضيف، بدورِ postgres، داخلَ الحاوية (لا يطبعُ سرًّا)
docker exec wasla-db-1 psql -U postgres -d waslah -Atc "select version()"
docker exec wasla-db-1 psql -U postgres -d waslah -Atc "select rolname from pg_roles where rolname in ('wasla_move_runtime','service_role')"
docker exec wasla-db-1 psql -U postgres -d waslah -Atc "select count(*) from pg_stat_activity where datname='waslah' and usename='postgres'"
```

وتُحفَظُ آخرُ هجرةٍ مطبَّقة (`--from <stamp>`) كما في إجراءِ النشرِ المعتاد.

## 2. نسخةٌ احتياطيّة

`deploy/casaos/backup.sh` (أو `pg_dump -Fc` يدويًّا) ثمَّ `pg_restore -l` للتحقّق. لا يُكمَلُ بلا نسخةٍ مقروءة.

## 3. تطبيقُ الهجرة (دورُ المالك)

```sh
bun run scripts/migrate.ts --url "$OWNER_URL" --from 20261224100000
```

- `OWNER_URL` رابطُ `postgres` من مخزنِ الأسرارِ، لا من `gateway.env` بعدَ التحويل. **تنبيه:** `scripts/migrate.ts` يقدّمُ
  `DATABASE_URL` على `MIGRATION_DATABASE_URL`؛ فيُمرَّرُ `--url` صراحةً دائمًا.
- الهجرةُ قابلةٌ للإعادة (مقيسٌ محلّيًّا بتطبيقَينِ متتاليَين على PostgreSQL 17.12 و18.7) ولا تغيّرُ بيانات.
- بعدَها الدورُ موجودٌ **بلا دخول**، والخدمةُ ما زالت على `postgres`: لا أثرَ تشغيليًّا بعد.

## 4. تفعيلُ الدخول (سرٌّ جديد — إجراءُ مالك)

```sh
# جلسةٌ تفاعليّةٌ (tty) كي يُقرأَ السرُّ من لوحةِ المفاتيح لا من سطرِ الأوامرِ ولا من سجلّ
docker exec -it wasla-db-1 psql -U postgres -d waslah
```

```
waslah=# \password wasla_move_runtime
waslah=# alter role wasla_move_runtime login connection limit 200;
```

`connection limit` يُختارُ بحسبِ مجموعِ أحواضِ البوّاباتِ والعمّالِ مع هامش (قرارُ مالك).

## 5. تحقّقٌ قبلَ التحويل (بدورِ التشغيل، بلا كتابة)

```sh
psql "$RUNTIME_URL" -Atc "select current_user, rolsuper, rolbypassrls from pg_roles where rolname=current_user"
psql "$RUNTIME_URL" -c "truncate audit_log"            # المتوقَّع: ERROR 42501
psql "$RUNTIME_URL" -c "alter table ledger_entries disable trigger all"   # المتوقَّع: ERROR 42501
psql "$RUNTIME_URL" -Atc "select count(*) from cities"  # المتوقَّع: عددٌ لا خطأ
```

## 6. التحويلُ بالتدرّج (كناري)

1. البوّابتانِ تقرآنِ `env_file` نفسَه (المرساةُ `*gateway` في `compose.gateways.yml`)، فالكناري يحتاجُ ملفًّا ثالثًا
   لـ`gateway-2` وحدَها: `/etc/wasla/gateway-runtime.env` (`600`، يملكُه root) فيه سطرٌ واحد `DATABASE_URL=<رابطُ wasla_move_runtime>`،
   يُضافُ آخرَ قائمةِ `env_file` لـ`gateway-2` بملفِّ تجاوزٍ على المضيفِ (`compose.override.yml`) فيغلبُ القيمةَ القديمة.
   `gateway-1` (وفيه العاملُ إن كان `RUN_WORKER_IN_GATEWAY` مفعَّلًا) يبقى على `postgres` حتّى ينجحَ الكناري.
2. إعادةُ تشغيلِ تلك البوّابة وحدَها، ثمّ مراقبةُ 30 دقيقة على الأقلّ:
   - `docker exec wasla-db-1 psql -U postgres -d waslah -Atc "select usename, count(*) from pg_stat_activity where datname='waslah' group by 1"`
   - سجلُّ البوّابة: لا `42501` ولا `permission denied`. أيُّ `42501` يعني مسارًا لم يغطِّه القياس ⇒ تراجعٌ فوريّ (§7) وفتحُ بند.
   - `/ready` و`/health` والمقاييسُ المعتادة.
3. ثمّ بقيّةُ البوّابات والعمّال، واحدًا واحدًا.
4. أخيرًا: يُتأكَّدُ أنّ لا جلسةَ تطبيقٍ بقيَت على `postgres` (الاستعلامُ أعلاه).
5. كلُّ بوّابةٍ وعاملٍ يسجّلُ عندَ الإقلاع سطرَ `db.role_posture` (الدور، superuser، عددُ الجداولِ المملوكة/القابلةِ لـ`TRUNCATE`،
   `CREATE` على `public`، والمخالفات). قبلَ التحويل يظهرُ `SUPERUSER`/`OWNS_PUBLIC_TABLES` — هذا متوقَّعٌ في وضعِ `report`.
   بعدَ أن يخلوَ السطرُ من المخالفات في كلِّ النُّسَخ، يُضبطُ `DB_RUNTIME_ROLE_POLICY=enforce` فترفضُ أيُّ نسخةٍ تُقلِعُ
   بدورٍ أعلى (حاجزُ عودةٍ ضدّ رجوعِ `DATABASE_URL` إلى `postgres` بصمت). التراجعُ عنه: إعادتُه إلى `report`.

## 7. التراجع

- إعادةُ `DATABASE_URL` القديم في `gateway.env` وإعادةُ تشغيلِ البوّابة. لا تغييرَ مخطّطٍ يُتراجَعُ عنه.
- إن لزمَ: `alter role wasla_move_runtime nologin;` (يقطعُ الدورَ دونَ حذفه). الهجرةُ نفسُها لا تحتاجُ تراجعًا: منحٌ
  لدورٍ بلا دخول، وسحبُ `truncate/trigger/references` من `service_role` و`public` لا تستعملُه الخدمة.

## 8. ما يبقى خارجَ هذه الخطّة

- `postgres` نفسُه ما زالَ خارقًا ومالكًا؛ يُستعمَلُ للهجرةِ والنسخِ وحدَهما. نقلُ الملكيّةِ إلى دورِ مالكٍ غيرِ خارقٍ قرارٌ لاحق.
- `BYPASSRLS` باقٍ لدورِ التشغيل حتّى تُكتَبَ سياساتُ `RLS` الحقيقيّة (بقيّةُ `SEC-10`).
- الدوالُّ `security definer` تعملُ بصلاحيّةِ `postgres`؛ منها `location_archive_drop_day` التي تحذفُ قسمًا مؤرشَفًا بطلبِ التطبيق.
