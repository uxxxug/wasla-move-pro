# ADR 0323: رموزُ تصميمِ «شبكة وصلة» معزولةٌ عن `global.css`

**الحالة:** مقبول. أمرُ المالك (2026-11-29 · WR-60): «يُمنع إضافة أنماط الشبكة الجديدة داخل global.css القديم».
**التاريخ:** 2026-11-29
**Work Packet:** `docs/work-packets/wr-60-wasla-id-foundation-20261129.json`
**المرجع:** حزمةُ `Wasla-Trust-1A-1B-Handoff` — `Design-System/tokens.json` (2.1.0) و`Specs/Implementation-Notes.md` §1.

## ١) السياق

`apps/miniapp/src/styles/global.css` ورقةٌ واحدةٌ كبيرة، والحزمةُ تشترطُ ألّا تُحقَنَ فيها أنماطُ الشبكة. و`wasla-network.css`
في الحزمةِ ورقةُ عرضٍ للنماذج: فيها `@import` لخطٍّ من Google و`:root` و`*` و`body` وإطارُ هاتفٍ — لا تصلحُ للتطبيقِ كما هي.

## ٢) القرار

1. **الرموزُ وحدَها في المرحلة 0:** `apps/miniapp/src/styles/wasla-network/tokens.json` نسخةُ الحزمةِ حرفًا، و`tokens.css`
   مولَّدٌ منه: كلُّ ورقةٍ متغيّرٌ `--wn-<المسار-kebab>` بالقيمةِ نفسِها.
2. **العزل:** المتغيّراتُ محصورةٌ في `:where([data-wasla-network])` — حاويةٌ بسِمةٍ لا صنف، وخصوصيّةٌ صفريّة. لا `:root`
   ولا `*` ولا `body` ولا `@import` ولا `url(` ولا `@font-face` (أصلٌ واحدٌ للأصول؛ الخطُّ قرارُ 1A).
3. **لا استيراد في المرحلة 0:** لا يُستورَدُ من `main.tsx` ولا من غيرِه، و`global.css` لا يذكرُ `--wn-` ولا الحاوية.
4. **حاجزُ التغطية:** الورقةُ مُدرَجةٌ في `STYLESHEETS` وبادئةُ الكتلةِ `wn` في `DECLARED_BLOCKS`
   (`scripts/lib/css-class-coverage.ts`)، فأصنافُ 1A تُقاسُ من أوّلِ يوم ولا تمرُّ قاعدةٌ بلا مُصدِر.
5. **الحاجزُ الخاصّ:** `apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts` يفرضُ التطابقَ مع `tokens.json`
   والبنودَ 2 و3.

## ٣) البدائل المرفوضة

- **نسخُ `wasla-network.css` كما هو:** يُغيِّرُ `body` و`*` في التطبيقِ كلِّه ويجلبُ خطًّا من أصلٍ خارجيّ.
- **متغيّراتٌ على `:root`:** تتسرّبُ إلى كلِّ سطحٍ وتتصادمُ أسماؤها مع `global.css`.
- **أصنافُ المكوّناتِ الآن:** بلا مُصدِرٍ تُسقِطُ حاجزَ التغطية، وهيَ عملُ 1A.

## ٤) العواقب

- تعديلُ رمزٍ يكونُ في `tokens.json` ثمَّ `tokens.css`، والاختبارُ يُسقِطُ أيَّ اختلاف.
- 1A تستوردُ الورقةَ من جذرِ سطحِ الشبكةِ وتضعُ `data-wasla-network` على حاويتِه.

## ملحق (2026-11-30 · `WR-62` · ADR 0325): أوّلُ مستورِدٍ للورقة

- `tokens.css` و`network.css` (الجديد، `apps/miniapp/src/styles/wasla-network/`) يستوردُهما جذرا سطحِ الشبكةِ وحدَهما: `NetworkRootScreen.tsx` للراكب و`DriverNetworkScreen.tsx` للسائق.
  وكلاهما على `section[data-wasla-network].wn`.
- الورقتانِ داخلَ حزمةِ `wasla-network` المؤجَّلة (`wasla-network-*.css` نحوَ 6.58 kB، و1.45 kB بعدَ gzip)، فلا يدخلُ `--wn-` في `index.html`.
- `network.css` لا تعرّفُ متغيّرًا، ولا تقرأُ إلّا `--wn-`، ومحدِّداتُها كلُّها تحتَ `[data-wasla-network]`. ويُفرَضُ ذلك في `wasla-network-css.test.ts`، مع حصرِ المستوردينَ في الشاشتَين.
- `tokens.json` لم يتغيّر (`meta.version` = 2.1.0).
