# ١٤ — مدخلُ `retire-core-identity-link` (2026-12-19)

إزالةُ جسرِ الهويّةِ القديمِ مع CORE (قرارُ المالكِ §6.2، ADR-W13). كلُّ رقمٍ هنا من تشغيلٍ محلّيٍّ على الفرع
`fix/remove-legacy-identity-link` (Bun 1.4.5، Node 26.15.1).

- **المحذوف:** `packages/domain/identity/core-link.ts`، `packages/infrastructure/identity/core-identity-link.ts`،
  `tests/unit/move-identity-linked.test.ts`، واختبارا المنطقةِ المؤجَّلةِ `{move,core}-identity-linked.test.ts`،
  ومخطّطا `{move,core}.identity.linked.v1`، وسكربتاتُ `live:core-identity-link` و`live:core-identity-roundtrip`
  و`reconcile:core-identity-links`.
- **السجلّاتُ المعدَّلة:** `SKIP_REGISTRY` (حُذِفَ مدخلانِ مؤجَّلانِ؛ `core-erasure-live` من ٥ إلى ٤)،
  `tests/unit/skip-audit.test.ts` (٢٦٤ → ٢٦٢ ملفّاً، ٢١٦٤ → ٢١٣٥ حالة)،
  `tests/unit/check-deferred-area.test.ts` (١١ → ١٢ هجرةً مؤجَّلةً بإضافةِ `20261219120000_retire_core_identity_link`).
- **اختبارٌ جديد:** `tests/unit/core-erasure-dispatch.test.ts` — صفُّ `legacy_identity` يُرفَضُ محلّيّاً
  (`LEGACY_IDENTITY_RETIRED`) بلا نداءٍ شبكيٍّ ويصيرُ `failed_contract` ظاهراً، لا نجاحاً صامتاً.
- **القياس:** `bun test` ⇒ 9771 ناجح · 2469 متخطّى · 0 فاشل (962 ملفّاً). خطواتُ `bun run ci` المحلّيّةُ كلُّها
  خضراءُ عدا اثنتين لم تُشغَّلا: بيانُ `JOB_NAME` (يحتاجُ بيئةَ CI) وبناءُ الحاوية (لا Docker هنا).
- **ترتيبُ الدمج (مراجعةُ CORE #179، 2026-12-19):** `transport/core-v1.yaml` يبقى مطابقًا بايتًا لـCORE `main`،
  فحاجزُ الطزاجةِ أخضرُ هنا (`check-core-contract-freshness.ts` مقابلَ CORE `02c6f10`: كلُّ مُثبَّتٍ يطابقُ مصدرَه)،
  و`bun run test` محلّيًّا 9771 ناجحًا و0 إخفاق. يُدمَجُ هذا الطلبُ قبلَ #179، ويُعادُ نقلُ العقدِ بعدَ دمجِه.
- **حدودُ الإثبات:** اختباراتُ المنطقةِ المؤجَّلةِ على قاعدةٍ حقيقيّةٍ لم تُشغَّل (لا postgis محلّيّاً) — غيرُ متحقَّق.
