# دليلُ WR-47 — تتبّعُ حملاتِ الشركاءِ لكلِّ منصّةٍ وإصلاحُ نفسِ الأصلِ

**التاريخ:** 2026-11-10 · **الحزمة:** `docs/work-packets/wr-47-partner-campaign-20261110.json`
**القرار:** [ADR 0310](../../adr/0310-partner-campaign-tracking-same-origin.md)

## ١) التشخيصُ قبلَ العمل (الإنتاج، بلا كتابة)

- `partner.js` و`referral.js` يناديانِ `https://api.waslareev.dpdns.org`، وطلبُ `OPTIONS` إليه يعودُ 404 بلا CORS.
- `POST https://app.waslareev.dpdns.org/v1/session/telegram` بلا `initData` يعودُ `400 INIT_DATA_MISSING`،
  فالمسارُ نفسُ الأصلِ يصلُ إلى البوّابة.
- `select channel, count(*) from referral_visits` على الإنتاجِ: صفرُ صفّ، و`REFERRAL_LANDING_ORIGIN` غيرُ مضبوط.

## ٢) الاختبارات

| المجموعة | النتيجة |
|---|---|
| `tests/unit/partner-campaign.test.ts` (الترميزُ ذهابًا وإيابًا · البوتُ يمرّرُ المصدر · `bot_start` · حدثُ المتصفّح · `register_complete` بعدَ النجاحِ وحدَه · العدّادات · نفسُ الأصل) | 18/18 |
| `tests/unit/partners-bot.test.ts` | 20/20 بلا تغيير |
| `tests/integration/partners-bot-identity.test.ts` على PostgreSQL محلّي | 4/4 |

## ٣) ما لا يُقاسُ هنا

سلوكُ تيليجرامَ الحقيقيُّ على الهاتف، وأعدادُ الحملةِ الفعليّةُ بعدَ النشر.

## ٤) تتمّة: حذفُ الرابطِ المكرَّرِ (ملاحظةُ المالكِ 2026-11-10)

- لوحةُ الشريكِ كانت تعرضُ «الرابطَ المباشرَ للعملاءِ» (`https://t.me/ODD_R_BOT?start=ref_CODE`) و«رابطَ الميني‌آبِ للعملاءِ» (`https://t.me/ODD_R_BOT?startapp=ref_CODE`)، وكلاهما يفتحُ بوتَ العميلِ نفسَه.
- بقيَ الأوّلُ وحُذفَ الثاني من اللوحةِ وحدَها؛ `links.miniappCustomer` باقٍ في الـAPI لشاشةِ السائق.
- `tests/unit/partner-campaign.test.ts`: 19/19، ولقطةُ اللوحةِ (بياناتٌ مُحاكاةٌ) تُظهرُ ثلاثةَ روابط.

## ٥) تتمّة ٢: الشاشةُ نفسُها في ميني‌آبِ السائق (أمرُ المالكِ 2026-11-10)

- `toReferralPanel` في `apps/miniapp/src/surfaces/driver/referrals/referrals-view.ts` كان يُرجِعُ أربعةَ روابطَ منها `miniappCustomer` (`?startapp=`)؛ صارَ يُرجِعُ ثلاثة.
- مفتاحُ `driver.referrals.links.miniappCustomer` حُذفَ من `ar.json` و`en.json` و`ur.json`؛ والحقلُ باقٍ في عقدِ الـAPI.
- اختبارٌ في `tests/unit/partner-campaign.test.ts` يُثبّتُ المفاتيحَ الثلاثةَ وغيابَ `startapp=`.
