> **ميثاق استلام مشروع وَصْلَة — الجزء 5 من 7:** القرارات المغلقة 7–9، وتفاصيل نطاق PR 2 (القسم 9 الجزء الثاني، والقسم 10).
> المصدر: `paste-12.txt` (2026-11-30)، الأسطر 1241–1617 منقولة كما هي. التنقل: [السابق](04-closed-decisions-1-6.md) · [فهرس الميثاق](README.md) · [التالي](06-tests-method-prohibitions-onboarding.md)

## القرار 7: بوابة CSS المؤجل D-30

### الملفات والمكان

تُكتب أنماط الشبكة في:

`apps/miniapp/src/styles/wasla-network/network.css`

باستخدام أصناف:

`wn-*`

ومتغيرات:

`--wn-*`

داخل:

`[data-wasla-network]`

وتضاف إلى:

`scripts/lib/css-class-coverage.ts`

ضمن `STYLESHEETS`.

### Vite

تضاف مجموعة Vite باسم:

`wasla-network`

في:

`vite.config.ts`

قبل:

`rider-home`

وتشمل:

`/src/surfaces/(rider|driver)/network/`

و:

`/src/styles/wasla-network/*.css`

### Deferred loading

- تدرج `surfaces/rider/network/` في `isDeferredRiderModule`.
- تستورد `tokens.css` و`network.css` من وحدات سطح الشبكة المؤجلة وحدها.
- يتم الاستيراد عبر `import()` من `RiderRoot` و`DriverRoot`.

### محظورات

- لا تنسخ `Design-System/wasla-network.css` من الحزمة حرفيًا إلى `ceezr`.
- لا تلمس `main.tsx` لإضافة import ديناميكي.
- وُثق أن `import()` داخله يكسر الإنتاج بخطأ `__VITE_PRELOAD__ is not defined`.
- لا تضف `wn-*` أو `--wn-*` إلى `global.css`.
- لا تضف `@import`.
- لا تستخدم `:root`.
- لا تستخدم universal selector `*`.
- لا تستخدم محددات `html` أو `body`.
- لا تضف استثناءً لحارس CSS.

### إثبات عدم التأثير على المسار الأولي

يجب إثبات:

- صفر زيادة في `index.html`.
- الحجم المرجعي المضغوط: `31.00 KB`.
- نفس وسوم `<link>`.
- نفس بصمات `<style>`.
- خلو الملف من `--wn-`.
- نجاح `assert-asset-references`.
- نجاح `assert-rider-first-surface`.
- الحفاظ على CSP الأصلية.

Telegram WebView الحقيقي يبقى حدًا مفتوحًا للفحص اليدوي قبل النشر.

إذا تعذر إثبات سلامة lazy loading، توقف وارفع تقريرًا بالبديل.

## القرار 8: هجرات PostgreSQL — الخطة B

الخطة الثلاثية القديمة التي تضيف `RESTRICT NOT VALID` بجانب `CASCADE` القديم مرفوضة.

السبب: أثبت اختبار PostgreSQL 17 أن `CASCADE` يسبق `RESTRICT` ويحذف tombstones.

### الهجرات الثلاث المعتمدة في PR2

#### أ. هجرة التدوير الذري

الاسم المتوقع:

`..._wr_62_rotate_wasla_qr_token.sql`

المرحلة:

`expand`

وتتضمن دالة التدوير الذرية مع:

- `security definer`.
- `set search_path`.
- `revoke all from public, anon, authenticated`.
- `grant execute to service_role`.
- عبارة استرجاع.

#### ب. هجرة Swap

الاسم المتوقع:

`..._wr_62_tombstones_city_restrict_swap.sql`

المرحلة:

`contract`

داخل معاملة واحدة قابلة لإعادة التطبيق:

1. إضافة القيد:

`wasla_code_tombstones_city_id_restrict_fkey`

بصيغة:

`ON DELETE RESTRICT NOT VALID`

مع حارس `pg_constraint`.

2. حذف القيد القديم:

`DROP CONSTRAINT IF EXISTS wasla_code_tombstones_city_id_fkey`

يجب توثيق سبب سبق contract لـvalidate في ترويسة الملف.

#### ج. هجرة Validate

الاسم المتوقع:

`..._wr_62_tombstones_city_restrict_validate.sql`

المرحلة:

`validate`

وتنفذ:

`VALIDATE CONSTRAINT`

### الاختبارات المطلوبة

باستخدام PostgreSQL حقيقي:

- ذرّية تدوير QR المتزامن.
- رفض الإصدار القديم.
- رفض حذف المدينة بـ`23503`.
- بقاء tombstones.
- بقاء منع إعادة استخدام `code_hash` عالميًا عبر المدن.

ويجب إثبات النتائج:

- بعد Swap.
- بعد Validate.
- بعد تطبيق الملفين مرتين.

لا تستبدل اختبار PostgreSQL الحقيقي باختبار SQLite أو mock.

لا تنفذ migrations إنتاجية.

## القرار 9: الاختبارات والحوكمة وحارس Execution roadmap

هناك موافقة صريحة على تحديث توقعات ثلاثة اختبارات قائمة فقط، بسبب تغير العقد بقرار صريح.

هذه الموافقة لا تسمح بحذف أي فحص أو إضعاف أي assertion.

### الاختبارات المسموح بتحديث توقعاتها

1. `apps/miniapp/src/surfaces/driver/guide/wr-46-driver-guides.test.tsx`
   - مع بقاء اختبار جولة «اربح معنا» داخل «شبكتي».

2. `driver-canonical-map.test.tsx`

3. `apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts`
   - لتحويل المنع الكلي إلى قيد استيراد ضيق للوحدات المؤجلة المصرح بها.

لا توسع هذه القائمة من تلقاء نفسك.

### التوثيق

يجب:

- إضافة صف WR-62 إلى `docs/roadmap/execution/STATUS.md`.
- إنشاء Work-packet لـWR-62.
- إنشاء ADR 0325.
- إنشاء ملاحق ADR 0234 و0322 و0323.

حالة صف WR-62 تكون:

«نُفذ في الشيفرة»

ولا تُرفع أو تُعلن مكتملة قبل نجاح CI النهائي وموافقة المالك.

### حارس Execution roadmap

تنبيه حرج:

لا تذكر أي رقم بند WR آخر في:

- عنوان PR.
- جسم PR.
- رسائل commits.

اذكر:

`WR-62`

وحده.

لا تذكر مثلًا:

- WR-46.
- WR-55.
- WR-60.
- WR-61.

في هذه المواضع، لتفادي فشل:

`status-not-updated`

هذا لا يمنع ذكر هذه الأرقام في ملفات الاختبار أو الوثائق حيث يكون ذكرها مطلوبًا تقنيًا.

### ride-soak

أضف:

`wasla_identities`

إلى المراقبة لإثبات صفر قراءات إضافية على المسار العادي.

ممنوع تعديل:

- `BLOCKS_TOUCHED_BUDGET = 11150`
- `ROWS_SCANNED_BUDGET = 10500`

لا ترفع الميزانيات ولا تخفف الاختبار.

---

# القسم 10: تفاصيل نطاق PR2 / WR-62

## 10.1 الهدف

تنفيذ هوية وصلة وشبكتها الأولية في الواجهة، وربطها بعقود الخادم، مع إعادة تنظيم التنقل والحساب.

لا تحول المهمة إلى إعادة تصميم شامل للتطبيق.

## 10.2 الشاشات الأربع المعتمدة

### 1. MyWaslaCard

بطاقة مشتركة للراكب والسائق تعرض هوية وصلة وQR وفق المواصفات.

تراعي:

- Wasla ID.
- QR الموقع.
- حالات عدم توفر QR.
- تدوير الرمز.
- عدم كشف بيانات خاصة.
- قابلية إعادة الاستخدام بين الأدوار.

### 2. NetworkRootScreen للراكب

تضم:

- بطاقة المستخدم.
- البحث النصي.
- مسح QR.
- نتيجة resolve للقراءة فقط.
- `FavoritesScreen` الحالية.

لا تنشئ نظام علاقات أو دوائر جديدًا هنا.

### 3. DriverNetworkScreen للسائق

تضم:

- بطاقة المستخدم.
- البحث النصي.
- مسح QR.
- `ReferralsScreen` الحالية تحت مسمى «اربح معنا».
- `ClientsScreen` الحالية.

لا تنقل الأرباح والمستحقات من الحساب.

### 4. AccountScreen

للراكب:

- بطاقة «الدعم والمفقودات» في أعلى الصفحة.
- صف اختصار للمفضّلين، يوجه إلى «شبكتي».

للسائق:

- الأرباح والمستحقات تبقى في «حسابي».
- صف اختصار للعملاء يوجه إلى «شبكتي».

الاختصارات للتوجيه فقط، ولا تكرر الشاشات أو البيانات.

## 10.3 التنقل المعتمد

### الراكب

- `home` — الرئيسية.
- `rides` — رحلاتي.
- `network` — شبكتي.
- `account` — حسابي.

### السائق

- `offers` — العروض.
- `job` — مهمتي.
- `network` — شبكتي.
- `account` — حسابي.

التسميات:

- العربية: «شبكتي».
- الإنجليزية: `Network`.
- الأردية: `نیٹ ورک`.

### روابط قديمة يجب الحفاظ عليها

- `support`.
- `favorites`.
- `clients`.
- `direct`.
- `referrals`.

راجع قواعد توجيهها في القرار 3 بالقسم 9.

## 10.4 الشاشات والميزات المحظورة في PR2

لا تدخل:

- دوائر التنسيق.
- طلبات العلاقات المعلقة.
- ملفات الثقة.
- التزكيات.
- «اطلب من دائرتي أولًا».
- الروتين المتكرر.
- SOS.
- إعادة بناء المحادثات.
- تفعيل السوق.
- تبديل السطح الصريح عبر capabilities.
- أي ميزة من PR3 أو PR4 أو المرحلة 1B.

إذا ظهر اعتماد تقني يتطلب تغييرًا خارج النطاق، اشرح الاعتماد وتوقف لطلب القرار.

## 10.5 اللغات والأحجام

يجب فحص:

- 360px.
- 390px.
- `ar`.
- `en`.
- `ur`.

النص الأردي يجب أن يلتف بصورة صحيحة دون اقتطاع.

لا تعتبر نجاح Chromium دليلًا على نجاح Telegram WebView.

---
