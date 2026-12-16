# 0343 — دورُ تشغيلٍ أدنى (`wasla_move_runtime`) منفصلٌ عن دورِ الهجرةِ والملكيّة

| الحقلُ | القيمةُ |
|---|---|
| الحالةُ | مقترَح (ينتظرُ مراجعةَ `xuuux-voox`؛ التفعيلُ في الإنتاجِ إجراءُ مالك) |
| التاريخُ | 2026-12-16 |
| السياقُ | الضابطُ `SEC-10` في `scripts/lib/security-controls-registry.ts` · توجيهُ المالكِ §10–§11 (فصلُ دورِ الهجرةِ عن دورِ التشغيل) |
| المرتبطُ | الهجرةُ `20261225100000_sec_10_runtime_role_least_privilege.sql` · `tests/integration/runtime-role-least-privilege.test.ts` · `deploy/casaos/DB-ROLES-ROLLOUT.md` · الدليلُ `docs/evidence/security/SEC-10-runtime-role-20261216.md` |

## 1. المشكلةُ (حقيقةٌ مقيسة)

- الخدمةُ تتّصلُ اليومَ بـ`postgres`، وهو **مالكُ كلِّ جدولٍ** في `public` (141 جدولًا غيرَ جداولِ الامتدادات، 7 تسلسلات، 3 عروض — مقيسٌ على قاعدةٍ مهجَّرةٍ محلّيًّا من `main` `02b66a7f`).
- المالكُ يملكُ `TRUNCATE` و`DROP` و`ALTER TABLE … DISABLE TRIGGER` **بالملكيّةِ لا بمنحٍ يُسحَب**؛ فحرّاسُ الإلحاقِ على `ledger_entries` و`audit_log` (زنادٌ يرفضُ `update/delete/truncate`) يسقطونَ أمامَ خدمةٍ مخترَقةٍ أو معيبة: `alter table ledger_entries disable trigger all` ثمَّ ما شاء.
- `20260809001000_phase_3_close_postgrest_surface_fix.sql:47` نصُّها `grant all on all tables in schema public to postgres, service_role;`، فـ`service_role` يملكُ `TRUNCATE` على كلِّ جدولٍ أُنشِئَ قبلَها (21 جدولًا محلّيًّا قبلَ هذه الهجرة).

## 2. القرارُ

دورانِ بدلَ دورٍ واحد:

| الدورُ | يستعملُه | يملكُ | يستطيعُ |
|---|---|---|---|
| `postgres` (كما هو) | `scripts/migrate.ts` وحدَه، والنسخُ الاحتياطيّ | كلَّ كائن | كلَّ شيء (دورُ الهجرةِ والملكيّة) |
| `wasla_move_runtime` (جديد) | البوّاباتُ والعمّالُ (`DATABASE_URL`) | **لا شيء** | `select/insert/update/delete` على كلِّ جدول، `usage/select` على التسلسلات، `execute` على الدوالّ، `connect` |

صفاتُ `wasla_move_runtime`: `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS`.

- `NOLOGIN` في الهجرة: الهجرةُ لا تحملُ سرًّا. تفعيلُ الدخولِ وكلمةُ المرورِ **إجراءُ مالكٍ** خارجَ المستودع (`deploy/casaos/DB-ROLES-ROLLOUT.md`).
- `BYPASSRLS` مساواةً بالحال: 47 جدولًا عليها `RLS` بلا سياسة (قياسُ `SEC-10` في `docs/evidence/security/SEC-10-20260917.md`)، فدورٌ بلا `BYPASSRLS` لا يرى صفًّا منها. نزعُه هو بقيّةُ `SEC-10` (سياساتٌ حقيقيّة)، لا هذا القرار.
- منحٌ افتراضيٌّ `for role postgres`: كلُّ جدولٍ أو تسلسلٍ أو دالّةٍ تُنشئُه هجرةٌ قادمةٌ يصلُ إلى دورِ التشغيلِ بلا سطرٍ جديد، **ودونَ** `truncate/trigger/references`.
- سحبُ `truncate, trigger, references` من `wasla_move_runtime` و`service_role` و`public` على كلِّ جدولٍ وفي المنحِ الافتراضيّ.
- سحبُ `create` على المخطّطِ `public`، و`create, temporary` على القاعدة، من الأدوارِ الثلاثة. لا جدولَ مؤقّتًا في الشيفرة (`rg -n -i "create temp" apps packages` فارغ).

**قياسُ الإقلاع:** gateway وworkers يقرآنِ وضعَ `current_user` (superuser، الجداولُ المملوكة، `TRUNCATE`، `CREATE` على `public`) ويسجّلانِ `db.role_posture`. `DB_RUNTIME_ROLE_POLICY=report` (الافتراضيّ، لأنّ الإنتاجَ ما زالَ على `postgres`) يسجّلُ فقط؛ و`enforce` يرفضُ الإقلاع. السببُ: منحُ الدورِ وحدَه لا يمنعُ رجوعَ `DATABASE_URL` إلى المالكِ بصمت. `BYPASSRLS` لا يُحكَمُ هنا لأنّه مُعلَنٌ في §3.

## 3. ما يبقى ممكنًا لدورِ التشغيلِ عن قصد

- الدوالُّ `security definer` المملوكةُ لـ`postgres` تعملُ بصلاحيّةِ مالكِها. منها اثنتانِ تُجريانِ `DDL` بطلبِ التطبيق: `ensure_driver_location_partitions` (تُنشئُ أقسامًا) و`location_archive_drop_day` (تفصلُ قسمَ يومٍ مؤرشَفٍ وتحذفُه بعدَ تحقّقِ الأرشيف). هذا **مسارٌ مصمَّمٌ ومقيَّدُ المدخلات** لا قدرةٌ عامّة، ويبقى مذكورًا خطرًا متبقّيًا.
- `BYPASSRLS` (انظر أعلاه).

## 4. البدائلُ المرفوضة

1. **دورٌ يملكُ الجداولَ ويُسحَبُ منه `TRUNCATE`**: مستحيل؛ المالكُ يملكُ `TRUNCATE` و`DISABLE TRIGGER` بالملكيّة ولا يُسحَبانِ منه.
2. **زنادُ `before truncate` وحدَه**: لا يصمدُ أمامَ المالك (`disable trigger`) ولا أمامَ `session_replication_role = replica` لدى الخارق.
3. **نقلُ الملكيّةِ إلى دورٍ جديدٍ غيرِ `postgres` الآن**: يلمسُ 141 جدولًا و444 دالّةً `security definer` (محلّيًّا)، ويغيّرُ صلاحيّةَ تنفيذِها؛ أكبرُ من هذا الطلبِ ويحتاجُ نافذةَ صيانة. `postgres` يبقى دورَ الهجرة، ويُفصَلُ التشغيلُ عنه أوّلًا.
4. **كلمةُ مرورٍ في الهجرة**: سرٌّ في المستودعِ العامّ؛ مرفوض.
5. **`grant … on all tables` في كلِّ هجرةٍ قادمة**: يُنسى؛ المنحُ الافتراضيُّ يكفي ويُختبَرُ بالاسم.

## 5. العواقب

- لا أثرَ على الإنتاجِ قبلَ أن يغيّرَ المالكُ `DATABASE_URL`؛ الهجرةُ وحدَها تُنشئُ دورًا بلا دخول.
- `scripts/migrate.ts` يقرأُ `DATABASE_URL` قبلَ `MIGRATION_DATABASE_URL` (السطر 122)؛ فبعدَ التحويلِ يُمرَّرُ رابطُ المالكِ بـ`--url` صراحةً. لو نُسيَ فشلَت الهجرةُ بـ`42501` (فشلٌ مغلق) ولم تُطبَّق نصفَ تطبيق.
- اختبارُ `tests/integration/runtime-role-least-privilege.test.ts` يسقطُ إن عادَ `TRUNCATE` أو `TRIGGER` لأيِّ الدورَين، أو ملكَ دورُ التشغيلِ كائنًا، أو نالَ `CREATE`، أو فقدَ `DML` أو `BYPASSRLS` (الطفراتُ في الدليل).
