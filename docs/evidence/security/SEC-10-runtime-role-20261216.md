# دليلُ `SEC-10` — دورُ التشغيلِ الأدنى `wasla_move_runtime` (2026-12-16)

**النطاق:** فصلُ دورِ الهجرةِ والملكيّة (`postgres`) عن دورِ التشغيل، وسحبُ `TRUNCATE` و`TRIGGER` و`REFERENCES` و`CREATE`
من دورِ التشغيلِ و`service_role` و`public`. القرارُ في [ADR 0343](../../adr/0343-runtime-role-least-privilege.md)، والتفعيلُ
في [`deploy/casaos/DB-ROLES-ROLLOUT.md`](../../../deploy/casaos/DB-ROLES-ROLLOUT.md). **لم يُلمَس الإنتاج.**

## 1. الحقائقُ قبلَ التغيير (قاعدةٌ محلّيّةٌ مهجَّرةٌ من `main` `02b66a7f`، PostgreSQL 17.12)

| القياس | النتيجة |
|---|---|
| مالكُ الجداولِ في `public` (غيرُ جداولِ الامتدادات) | `postgres` لـ141 من 141 |
| `has_table_privilege('service_role', …, 'TRUNCATE')` | 21 جدولًا (منحُ `20260809001000_…:47` `grant all on all tables … to postgres, service_role`) |
| `TRUNCATE` في الشيفرةِ الإنتاجيّة (`apps/`، `packages/`) | لا شيء؛ كلُّ `truncate` في `tests/` وحدَها |
| `DDL` في مسارِ التشغيل | عبرَ دوالَّ `security definer` وحدَها: `ensure_driver_location_partitions`، `location_archive_drop_day` |
| `create temp` في `apps/` و`packages/` | 0 |

## 2. اختبارُ الدور — `tests/integration/runtime-role-least-privilege.test.ts`

```sh
export PATH=/tmp/node26/bin:$HOME/.bun/bin:$PATH
bun run scripts/migrate.ts --url postgres://postgres:…@127.0.0.1:5417/<db>
TEST_DATABASE_URL=postgres://postgres:…@127.0.0.1:5417/<db> bun test tests/integration/runtime-role-least-privilege.test.ts
```

| البيئة | النتيجة |
|---|---|
| PostgreSQL 17.12 (PGDG، postgis 3)، bun 1.4.5 | 7 ناجح · 0 فاشل · 22 `expect()` |
| PostgreSQL 18.7 (PGDG) | 7 ناجح · 0 فاشل · 22 `expect()` |
| بلا `TEST_DATABASE_URL` | 7 متخطّى (مسجَّلٌ في `scripts/lib/skip-registry.ts`) |

الحالاتُ السبع: صفاتُ الدور؛ لا يملكُ كائنًا؛ `DML` كاملٌ في الكتالوج ولا `TRUNCATE/TRIGGER/REFERENCES` له ولا لـ`service_role`؛
لا `CREATE/TEMP` وكلُّ دالّةٍ قابلةٌ للتنفيذ؛ سلسلةُ `DML` حقيقيّةٌ (مستخدم → سائق → دفع → قيدُ دفتر → أثرُ تدقيق) مع
`ensure_driver_location_partitions(1)`؛ `TRUNCATE` حقيقيٌّ يُرفَضُ بـ`42501` على كلِّ جدولٍ وبالاسمِ على `ledger_entries`
و`audit_log` (ومعَ `cascade`)؛ 16 عبارةَ `DDL` وإطفاءِ زنادٍ ونقلِ ملكيّةٍ و`session_replication_role` تُرفَضُ بـ`42501`.

الهجرةُ طُبِّقَت مرّتَينِ متتاليتَين بـ`--from 20261224100000` على PostgreSQL 17.12 و18.7 بلا خطأ (قابلةٌ للإعادة)،
و`bun run scripts/check-migration-safety.ts` يقبلُ 436 ملفًّا.

## 3. الشيفرةُ الحقيقيّةُ تحتَ دورِ التشغيل

145 ملفَّ تكاملٍ لا تستعملُ `truncate` ولا `DDL` ولا `grant` في نصِّها، شُغِّلَت مرّتَين على قاعدتَين متطابقتَين
(PostgreSQL 17.12): مرّةً بـ`postgres` ومرّةً بدخولٍ محلّيٍّ مؤقّتٍ لـ`wasla_move_runtime` (أُعيدَ `nologin` بعدَها).

| الدور | النتيجة |
|---|---|
| `postgres` | 1198 ناجح · 2 فاشل (1200 حالة) |
| `wasla_move_runtime` | 1186 ناجح · 8 فاشل (1194 حالة) |

- الفاشلانِ مع `postgres` يفشلانِ مع دورِ التشغيلِ أيضًا (لا علاقةَ لهما بالدور: مهلةُ `ECO-008` وحالةٌ في رفضِ منطقةِ الخدمة).
- الفروقُ الستّةُ كلُّها **في أدواتِ الاختبارِ لا في الشيفرة**:
  - `claim-skip-decided-offers.test.ts`: `beforeAll` يُنشئُ قاعدةً (`permission denied to create database`، `42501`) — الدورُ لا يملكُ `CREATEDB` عن قصد.
  - ثلاثُ حالاتِ `city_id … مرتبطٌ بـcities` (`me-places`، سجلُّ الموافقات، منطقةُ الخدمة) تقرأُ
    `information_schema.constraint_column_usage`، والعرضُ لا يُظهرُ إلّا قيودَ الجداولِ التي **يملكُها** القارئ.
- لم يظهرْ `42501` من مسارِ تطبيقٍ واحد.

## 4. الطفرات (كلٌّ على قاعدةٍ مهجَّرة، ثمّ أُعيدَت بإعادةِ الهجرة؛ PostgreSQL 17.12)

| الطفرة | الحالاتُ الفاشلة (من 7) |
|---|---|
| `grant truncate on ledger_entries to wasla_move_runtime` | 2 (الكتالوج، `TRUNCATE` الحيّ) |
| `grant all on all tables in schema public to service_role` | 1 (الكتالوج) |
| `alter table audit_log owner to wasla_move_runtime` | 4 (الملكيّة، الكتالوج، `TRUNCATE`، `DDL`) |
| `grant create on schema public to wasla_move_runtime` | 2 (`CREATE`، `DDL`) |
| `alter role wasla_move_runtime nobypassrls` | 2 (الصفات، `DML` الحقيقيّ) |
| `alter role wasla_move_runtime superuser` | 5 |
| `revoke insert on ledger_entries from wasla_move_runtime` | 2 (الكتالوج، `DML` الحقيقيّ) |
| `revoke execute on function ensure_driver_location_partitions(integer) …` | 2 (التنفيذ، `DML` الحقيقيّ) |
| `grant trigger on audit_log to wasla_move_runtime` | 2 (الكتالوج، `DDL`) |
| بلا طفرة (ضابط) | 0 |

## 5. ما لم يُثبَت

- لا قياسَ على قاعدةِ الإنتاج؛ عددُ الجداولِ والدوالِّ هناك قد يختلف.
- لم تُشغَّل البوّاباتُ نفسُها كاملةً تحتَ دورِ التشغيل؛ الدليلُ هو ملفّاتُ التكاملِ أعلاه.
- ملفّاتُ التكاملِ التي تستعملُ `truncate` أو `DDL` في إعدادِها لم تُشغَّل بدورِ التشغيل (تحتاجُ المالكَ لإعدادِها).

## تتمّة — عضويّةُ دورِ المالك (2026-12-16)

ملاحظةُ مراجعةِ #76 على `6c1fd13`: `OWNS_PUBLIC_TABLES` يقارنُ `relowner` بالدورِ نفسِه فقط. صارَ الشرطُ
`pg_has_role(r.oid, c.relowner, 'MEMBER')` لا `USAGE`، لأنّ العضويّةَ بلا وراثةٍ لا تمنحُ الصلاحيّاتِ مباشرةً (فلا يكشفُها
`has_table_privilege(..., 'TRUNCATE')`) لكنّها تسمحُ بـ`set role` إلى المالك. الحالةُ الثامنة في الاختبارِ التكامليّ تُنشئُ
عضوًا كهذا في معاملةٍ مُرجَعة؛ فشلَت قبلَ الإصلاح (`Received: 0`) ونجحَت بعدَه: 9 ناجح · 0 فاشل · 36 `expect()` على
PostgreSQL 18.7 محلّيًّا. ولا أثرَ للدورِ بعدَ الاختبار (`create role` معامليٌّ).
