# سجلُّ اختبارِ `F-RLS-4` — سطحُ `TRUNCATE` لـ`anon`/`authenticated`

> مُقسَّمٌ من [`14-test-log.md`](14-test-log.md) في 2026-12-18: دمجُ main `45d6e3e2` في هذا الفرعِ أوصلَ السجلَّ إلى 404 سطرًا وسقفُ الوثيقةِ الجديدةِ 400 (`scripts/check-docs-budget.ts`).
> نُقِلَ المدخلُ كما هوَ بلا تعديل، وأُضيفَ بعدَه قياسُ ما بعدَ الدمج.

## 2026-12-16 — `F-RLS-4`: سطحُ `TRUNCATE` لـ`anon`/`authenticated` (الطبقات ٥–٧ في `database-privilege-surface`)

- **القياس:** PostgreSQL 17.12 + PostGIS 3 محلّيًّا (نسخةُ CI الكبرى)، وكلُّ الهجراتِ (435) على `main` `a3daff7d` بـ`scripts/migrate.ts`. واستُعمِلَ إقلاعان: خطوةُ أدوارِ CI حرفيًّا، وقالبُ Supabase (`authenticator` ومنحُ `postgres`/`supabase_admin` الافتراضيّة). جُرِّبَ `TRUNCATE` و`TRUNCATE … CASCADE` و`DELETE` و`UPDATE` و`SELECT` بدورَي `anon` و`authenticated` على 124 جدولًا، فكانَ المسموحُ **0/124** لكلِّ عمليّةٍ في الإقلاعَين.
- `tests/integration/database-privilege-surface.test.ts` — **9/9** على القاعدتَين، منها ثلاثُ حالاتٍ جديدة: الطبقة ٥ (لا صلاحيةَ جدوليّةَ ولا تسلسليّة)، والطبقة ٦ (محاولةُ `TRUNCATE` حقيقيّةٌ تُرفَضُ بـ`42501` وحدَه)، والطبقة ٧ (لا منحَ افتراضيَّ من دورِ الهجرات).
- **الضوابطُ السلبيّة:** م1 منحٌ جدوليٌّ واحد ⇒ تسقطُ الطبقة ٥ وحدَها (والقائمُ قبلَها أخضر). م2 `USAGE` + `TRUNCATE` ⇒ تسقطُ ٣ و٥ و٦ (`0A000` على `audit_log` و`orders`). م3 منحٌ افتراضيّ ⇒ تسقطُ ٧. م4 هجرةٌ مؤقّتةٌ تُعيدُ قالبَ Supabase ⇒ 142 جدولًا مُسرَّبًا في الطبقة ٦. وأُزيلَ كلُّ ضابطٍ بعدَ قياسِه.
- التسجيل: `skip-registry` (`database-privilege-surface` 6 ← 9)، و`skip-audit` (2132 ← 2135).
- **حدودُ الإثبات:** لا إنتاجَ ولا Supabase حيّ. والقالبُ تقريبٌ موثَّقٌ في الدليل، و`postgres` فيه دورٌ خارق. الدليل: `docs/evidence/security/F-RLS-4-anon-truncate-surface-20261216.md`.

## 2026-12-18 — بعدَ دمجِ main `45d6e3e2` (SEC-10، #76)

- PostgreSQL 18.7 محلّيًّا بإقلاعِ CI وكلِّ الهجرات (439): `database-privilege-surface` **9/9** و`runtime-role-least-privilege` **9/9**.
- `service_role` بلا `TRUNCATE` على **0/146** جدولًا في `public` بعدَ هجرةِ SEC-10. ولم يُعَدْ قياسُ قالبِ Supabase.
- التسجيل: `skip-audit` 2164 = 2161 من main + الحالاتُ الثلاث.
- **حدودُ الإثبات:** PostgreSQL 18 محلّيًّا لا postgis 17 الذي يستعملُه CI؛ حكمُ CI في الطلب.
