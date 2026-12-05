# DEP-CORE-005 — إغلاقُ طزاجةِ العقودِ المنقولةِ آليًّا (2026-12-03 · `WR-80`)

| البند | القيمة |
|---|---|
| القرار | `O-6` ممنوحٌ ضمنَ `O-8` ([ADR 0339](../../adr/0339-integration-through-core-separate-repositories.md)) |
| الصلاحيّة | **لا شيء**: `uxxxug/wasla-core` عامٌّ (`visibility=public`، تحقّقٌ بـ`gh api` في 2026-12-03)، فيستنسخُه `verify` بلا رمزٍ ولا سرّ |
| أوّلُ قياسٍ على رأسِ CORE الحقيقيّ (`f58a7e9`) | خروجٌ `1`: **2 من 8** بائتان — `transport/core-v1.yaml` (آخرُ تغييرٍ عندَ CORE `ed1c47d`، 2026-09-15) و`transport/outbound-delivery.md` (`9e6a636`، 2026-09-12) |
| العلاج | إعادةُ نقلٍ حرفيّةٍ من `CORE@f58a7e9`، وتصحيحُ السندَين، ونسخُ البصمتَين القديمتَين إلى جدولِ «بصماتٌ منسوخة» في `PROVENANCE.md` |
| بعدَ العلاج | `check-core-contract-freshness.ts --from-dir`: «كلُّ مُثبَّتٍ يطابقُ مصدرَه»؛ `check-vendored-contract-integrity.ts` 8/8؛ `check-vendored-contract-pins.ts` 8/8؛ `check-core-contract-parity.ts` ✓ (شيفرةُ MOVE مطابقةٌ للعقدِ الجديد) |
| الإنفاذ | خطوةٌ مسمّاةٌ في `verify` قبلَ خطوةِ `city_id`: `git clone` إلى `RUNNER_TEMP` ثمّ المُقابِل. انحرافٌ لاحقٌ عندَ CORE يُسقِطُ `verify` عن قصد |

## ما لا يُدَّعى

- لا مرورَ حيَّ بين MOVE وCORE: CORE غيرُ منشور (`B-3`، `DEP-CORE-007`).
- `SEC-15` يبقى `partial` حتّى تجريَ الخطوةُ خضراءَ على `main`؛ ورفعُه في دفعةٍ لاحقةٍ بدليلِ تلك الجرية.
