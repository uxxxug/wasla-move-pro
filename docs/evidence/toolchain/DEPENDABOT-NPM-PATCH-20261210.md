# Dependabot npm في الجذر لا يُحدِّثُ شيئًا: `EPATCHNOTFOUND` (2026-12-10)

> نوعُ الدليل: قياسٌ من سجلّاتِ تشغيلاتِ «Dependabot Updates» على GitHub. لا تغييرَ في الشيفرةِ ولا في الإعداد.
> النطاق: مُدخَلُ `package-ecosystem: npm` · `directory: /` في `.github/dependabot.yml` فقط. مُدخَلُ `/apps/miniapp`
> وgithub-actions وdocker تعملُ (تشغيلاتُها `success`).

## ما قِيس

| التشغيل | التاريخ | التحديثاتُ التي حاولَها | أسطرُ `EPATCHNOTFOUND` |
| --- | --- | --- | --- |
| `47456339619` | 2026-12-05 | 10 (منها preact 11.2.0 وpreact-render-to-string 6.8.3 اللذان فُتحَ لهما طلبان) | 16 |
| `47643416621` | 2026-12-06 | 1 — تحديثُ **الأمانِ** `engine.io` 6.6.12 → 6.6.13 | 2 |
| `47949049809` | 2026-12-07 | 8 | 16 |
| `48592221428` | 2026-12-10 | 8 (biome · @types/bun · plugin-react · grammy · hono · postgres · react-dom · vite) | 16 |

في كلِّ تشغيلٍ ينتهي تحديثُ الحزمةِ بالخطأِ نفسِه (السطرُ حرفيًّا من `48592221428`):

```
npm error code EPATCHNOTFOUND
npm error path patches/postgres@3.4.9.patch
npm error patch file not found: patches/postgres@3.4.9.patch
```

وفي `48592221428` سُجِّلَ 18 `record_update_job_error` و36 `record_update_job_unknown_error`، ونسخةُ npm في المُحدِّث `npm 12.2.0`.

## السببُ الجذريّ

1. `package.json` في الجذرِ يعلنُ `"patchedDependencies": { "postgres@3.4.9": "patches/postgres@3.4.9.patch" }` — يقرؤه bun
   (مديرُ الحزمِ الحقيقيُّ هنا) ويطبّقُ الرقعة.
2. npm أضافَ دعمًا أصليًّا للحقلِ نفسِه (npm RFC 0053، `npm patch`)، ويرفضُ التثبيتَ رفضًا قاطعًا إن غابَ ملفُّ الرقعة
   (`EPATCHNOTFOUND` في `arborist/lib/patched-dependencies.js`).
3. مُحدِّثُ Dependabot لـnpm يجلبُ ملفّاتِ البيانِ والقفلِ فقط (`package.json` · `package-lock.json`) لا مجلّدَ `patches/`،
   فيُشغِّلُ `npm install --package-lock-only` على شجرةٍ بلا ملفِّ الرقعة، فيفشلُ كلُّ تحديثٍ يمسُّ القفل.

**تصحيحٌ لِما سُجِّل:** `DEPENDENCY_POLICY.md` §5 وصفَ فشلَ تحديثِ الأمانِ لـ`engine.io` (`47643416621`) بأنّه «`unknown_error` بلا
تفصيل». السجلُّ نفسُه يحملُ السبب: `EPATCHNOTFOUND` مرّتين. فليس فشلًا عشوائيًّا بل الفشلُ البنيويُّ نفسُه.

## ما لا يعنيه هذا

- **ليست الشجرةُ بلا حارسِ ثغرات:** `scripts/check-dependency-advisories.ts` يجري في CI على `bun.lock` مستقلًّا عن Dependabot.
  ما يتعطّلُ هو **الطلبُ الآليُّ للترقية**، لا كشفُ الثغرة.
- **لم يُختبَر بديلٌ:** لم يُثبَت أنّ `package-ecosystem: bun` يجلبُ `patches/`؛ ولم يُشغَّل. فلا يُقدَّمُ هنا حلًّا مُتحقَّقًا منه.

## الخياراتُ (قرارُ المالك)

| الخيار | الأثر | ما يلزمُ للتحقّق |
| --- | --- | --- |
| أ. التحويلُ إلى `package-ecosystem: bun` للجذر | يمسُّ ADR 0142 (Dependabot لا يصونُ `bun.lock`) ويُلغي `package-lock.json` سطحًا للتنبيهات | دمجٌ في فرعٍ ثمّ قراءةُ أوّلِ تشغيلِ Dependabot: هل يجلبُ الرقعةَ وينجحُ `bun install` |
| ب. إزالةُ الرقعةِ إن لم تعد لازمة | يُعيدُ المُحدِّثَ للعمل دونَ تغييرِ الآليّة | إثباتُ أنّ عيبَ `postgres@3.4.9` الذي تُصلحُه الرقعةُ مُصلَحٌ في إصدارٍ أعلى، باختباراتِ التكامل |
| ج. الإبقاءُ مع مراجعةٍ يدويّةٍ أسبوعيّة | لا طلباتِ ترقيةٍ آليّةً للجذر | `bun outdated` أسبوعيًّا وسطرٌ في هذا الملف |

إلى أن يُقرَّر: الخيارُ ج قائمٌ بحكمِ الواقع، والحارسُ `check-dependency-advisories.ts` باقٍ.

## ما تقرَّرَ هندسيًّا (2026-12-11 · WR-85)

الخيارُ ج لم يعد «مراجعةً يدويّةً» بلا قياس: العطلُ مُدخَلٌ `dependabot-root-npm-epatchnotfound` (`tooling-gap`) في
`scripts/lib/dependency-deferrals.ts` بموعدِ إعادةِ تقييمٍ **2027-01-12**، والسيرُ الأسبوعيُّ `.github/workflows/dependency-deferrals.yml`
يكتبُ `bun outdated` للجذرِ وللتطبيقِ في ملخّصِه (ما كانت المراجعةُ اليدويّةُ تَعِدُ به) ويُسقِطُ متى مضى الموعد. ومعيارُ الخروج:
تشغيلُ «Dependabot Updates» لمُدخَلِ الجذرِ بلا `EPATCHNOTFOUND`، أو إصدارُ postgres يُغني عن الرقعةِ (الخيارُ ب) باختباراتِ D7.
والخيارُ أ لم يُجرَّب: لا يُغيَّرُ المُدخَلُ بلا قياسِ أوّلِ تشغيلٍ على فرع. والرقعةُ باقية.
