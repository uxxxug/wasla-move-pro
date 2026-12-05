# ملاحظات التنفيذ الهندسي ونتائج البوابات والحوكمة (v2.3.0 · متزامنة مع `main @ 4b029627`)

هذا الملف يوثّق كل ما تحقّق فعليًا في `main`، ونتائج بوابات التحقق المسبقة لـ `PR 2 (WR-62)`، والحدود المفتوحة التي لا يجوز الادعاء بإغلاقها.

---

## 1. الأساس المُثبت على `main` (`4b0296271d440ba12b0cdd5d794ff8fed4ad714c`)
- **المرحلة 0 (`ceezr #794` / `WR-60` عند `99424fae` + `wasla-core #54` عند `cc57e774`):**
  - جدول `wasla_identities` وجدول `wasla_code_tombstones` محميان بـ RLS و`REVOKE ALL`، وتجزئة `identity_hash` عالمية بلا تصفية بـ `city_id`.
  - ميزانية الصمود (`tests/e2e/ride-soak.test.ts`): السقف الحالي `11150` كتلة (`commit f4499194` موثّق في `ADR 0322 §6`) وسقف الصفوف `10500`؛ قراءة `main` بعد الدمج `11076` (الهامش `74` كتلة، وأضيق هامش مرصود سابقًا `20` كتلة). **يُمنع رفع السقف تلقائيًا عند الفشل؛ شخّص السبب أولًا.**
  - مهلة اختبار الفهارس `F7-02`: `20` ثانية لأن البذر يُدرج `8000` مستخدم.
- **`PR 1` (`ceezr #795` / `WR-61` عند `4b029627`):**
  - أُغلقت `FX-01`: `single-flight.ts` + `dirty flag` + حارس تسلسلي على `GET /v1/driver/job`، تزامن `LocationBroadcast.tsx`، توست النجاح الثابت داخل `OrderChat` (4 ثوانٍ + إغلاق يدوي + تصفير عند تغيّر `job.orderId`)، تأكيد `SOS` بخطوتين (`armed` في `job-view.ts` + `ADR 0324`)، حاشية `ScreenFrame` في `global.css`، كلفة `driver-mission-fixes.css` في `main.tsx` (`+274` بايت مضغوطًا)، وإصلاحا `arr1s` والمنفذ الديناميكي (`port: 0`) وتنظيف `trace.stop()` في `tests/unit/load-trace-httpreq.test.ts`.
  - **لا تُعِد فتح أو تعديل أعمال `PR 1` داخل `PR 2`.**

---

## 2. بوابة `PR 2` رقم 2 — عزل CSS وتحميل الحزمة المؤجّلة (`ADR 0323` · D-30) — **[مُثبتة ومعتمدة]**
- **حظر النسخ الحرفي:** `Design-System/wasla-network.css` في هذه الحزمة للمعاينة المحلية فقط؛ يُمنع نسخه إلى `ceezr` ويُمنع إدخال أي `wn-*` أو `--wn-*` في `apps/miniapp/src/styles/global.css`.
- **البنية المعتمدة للتنفيذ في `PR 2` (مُثبتة على بناء إنتاجي `bun run build:miniapp` وفي Chromium حقيقي مع CSP الأصلية):**
  1. كتابة أصناف `wn-*` فقط فوق متغيرات `--wn-*` داخل `[data-wasla-network]` في `apps/miniapp/src/styles/wasla-network/network.css`، وإدراجها في `STYLESHEETS` داخل `scripts/lib/css-class-coverage.ts` (البادئة `wn` معلنة مسبقًا).
  2. تعريف مجموعة Vite جديدة `wasla-network` في `vite.config.ts` **قبل** `rider-home` (تغطي `/src/surfaces/(rider|driver)/network/` و`/src/styles/wasla-network/*.css`)، واعتبار `surfaces/rider/network/` مؤجّلة في `isDeferredRiderModule`.
  3. استيراد `tokens.css` و`network.css` من وحدات سطح الشبكة المؤجّلة وحدها عبر `import()` من `RiderRoot` و`DriverRoot`.
  4. **قاعدة حاسمة:** يُمنع لمس `apps/miniapp/src/main.tsx` (أُثبت أن وضع `import()` ديناميكي داخل `main.tsx` يكسر البناء الإنتاجي بـ `ReferenceError: __VITE_PRELOAD__ is not defined`).
- **القياسات المرجعية المُثبتة:**
  - `index.html` يبقى `31.00 KB` مضغوطًا دون أي زيادة، وبنفس وسوم `<link>` الأربعة وبصمات `<style>` المدمجة وخاليًا من `--wn-`.
  - تصدر ورقة مستقلة `wasla-network-*.css` (`0.58 KB` مضغوطًا) تُطلب فقط عند فتح «شبكتي»، وتجتاز `assert-asset-references` و`assert-rider-first-surface` وCSP الأصلية (`style-src 'self'`).
- **حد مفتوح موثّق:** لم يُختبر التحميل المؤجّل داخل `Telegram WebView` الحقيقي (Android WebView وiOS WKWebView) بعد؛ يظل هذا الفحص بوابة تحقق يدوية إلزامية قبل أي نشر إنتاجي ولا يُدّعى إنجازه في CI.

---

## 3. بوابة `PR 2` رقم 3 — هجرات قاعدة البيانات والخطة B (`PostgreSQL 17`) — **[مُثبتة ومعتمدة]**
- **المشكلة التي أُثبتت عمليًا على PostgreSQL 17:** الخطة الثلاثية التقليدية (`expand` بإضافة `RESTRICT NOT VALID` مع بقاء `CASCADE` القديم ← `validate` ← `contract`) **غير آمنة ومرفوضة**؛ لأن تعايش القيدين يسمح لـ `CASCADE` بتنفيذ حذف صفوف `wasla_code_tombstones` قبل تحقق `RESTRICT` في المرحلتين الأوليين.
- **الخطة B المعتمدة لـ `PR 2` (3 ملفات migration في المجموع، غير مطبّقة على الإنتاج):**
  1. `…_wr_62_rotate_wasla_qr_token.sql` (`-- migration-phase: expand`):
     - إنشاء الدالة الذرّية `rotate_wasla_qr_token(p_user_id uuid) returns table(qr_token_version int, qr_rotated_at timestamptz)` مع `security definer`، `set search_path`، `revoke all from public, anon, authenticated`، `grant execute to service_role`، وعبارة استرجاع آمنة.
  2. `…_wr_62_tombstones_city_restrict_swap.sql` (`-- migration-phase: contract`):
     - داخل معاملة واحدة قابلة لإعادة التطبيق (`idempotent`)، إضافة `wasla_code_tombstones_city_id_restrict_fkey … ON DELETE RESTRICT NOT VALID` بحارس `pg_constraint`، ثم `DROP CONSTRAINT IF EXISTS wasla_code_tombstones_city_id_fkey`.
     - **إلزام التوثيق:** يجب توثيق سبب سبق طور `contract` لطور `validate` صراحةً في تعليق ترويسة الملف (إثبات عيب تعايش `CASCADE` مع `RESTRICT` على PostgreSQL 17).
  3. `…_wr_62_tombstones_city_restrict_validate.sql` (`-- migration-phase: validate`):
     - `VALIDATE CONSTRAINT wasla_code_tombstones_city_id_restrict_fkey`.
- **اختبارات التكامل الإلزامية على PostgreSQL:**
  - تزامن تدوير `rotate_wasla_qr_token` يعطي إصدارين متتاليين دون فقدان؛ والنسخة القديمة تُرفض بـ `200 { found: false }`.
  - حذف مدينة لها `tombstone` يُرفض برمز `23503` وتبقى الصفوف وعالمية `code_hash` عبر المدن **بعد الملف الأول (`swap`)، وبعد الملف الثاني (`validate`)، وبعد تطبيق الملفين مرتين**.
  - التحقق من توافق `erasure-policy.ts` و`retention-policy.ts` و`wasla-migration-matrix.ts` و`check-schema-contract` و`check-migration-safety`.

---

## 4. مرمّز QR الداخلي الخالص ومسح QR وسر التوقيع
- **المرمّز (`packages/shared/qr/`):** `Pure TypeScript → SVG` (`encoder.ts`, `reed-solomon.ts`, `svg.ts`, `vectors.json`) **دون أي مكتبة خارجية ودون أي أسرار في الواجهة**.
  - النمط: وضع البايت (`Byte`)، مستوى تصحيح الخطأ `M`، الإصدارات `1–10` (حجم `WQ1...` ~65 بايت يحتاج الإصدار `5-M` بـ `37×37`)، والأقنعة الثمانية بعقوبات ISO/IEC 18004.
  - المتجهات القياسية: ملحق ISO/IEC 18004، كلمات Reed-Solomon لـ `HELLO WORLD` (`1-Q`)، وجدول Format/Version BCH، زائد اختبارات الحتمية والسعة ورفض ما يتجاوز الإصدار 10.
  - **حد مفتوح موثّق:** قراءة QR بكاميرا جهاز فعلي تبقى تحققًا يدويًا لاحقًا لا يُدَّعى في CI.
- **المسح:** في `NetworkRootScreen` و`DriverNetworkScreen` يُضاف زر مسح QR عبر `scanQrOnce` القائم في `tg/index.ts` بجانب حقل الإدخال النصي لـ `resolve` (مع إخفائه/تعطيله بأمان عند عدم دعم العميل).
- **السر في `render.yaml`:** إعلان `WASLA_QR_SIGNING_SECRET` بـ `sync: false` فقط (بلا قيمة فعلية وبلا لمس لأسرار الإنتاج).

---

## 5. قرار `trigger_sos` و`audit_log` المعتمد (`Decision #1`)
- **معتمد الخيار (1):** `safety_incidents` هو أثر استقبال البلاغ (`retainLegalBasis`، `service_role` فقط، لا يُمحى)، و`audit_log` (`SEC-12`) هو أثر أفعال الموظفين (`safety.incident_claimed` و`safety.incident_resolved`).
- يُمنع إضافة كتابة في `audit_log` داخل `trigger_sos` أو البوابة حفاظًا على مبدأ عزل استقبال الطوارئ (`F8-05` / `ADR 0077` / `check-sos-intake-isolation`).
- **فجوتان معلنتان (خارج `PR 2`):** الضغطات المكررة في نافذة منع التكرار لا تترك أثرًا دائمًا، وصف `safety_incidents` بلا عمود `request_id` مباشر (الربط عبر `notification_outbox`). تُعالجان فقط في PR أمني مستقل عند الحاجة.
- **التوثيق:** يُؤجّل ملحق `ADR 0324` الخاص بهذا القرار إلى PR وثائقي مستقل لاحق، **ولا يُمس مسار SOS في `PR 2` لا كودًا ولا توثيقًا**.

---

## 6. حوكمة `PR 2 (WR-62)` والاختبارات والحدود المفتوحة
- **ملفات الحوكمة والـ ADRs المطلوبة في `PR 2`:**
  - إضافة صف `WR-62` إلى `docs/roadmap/execution/STATUS.md` بحالة **«نُفذ في الشيفرة»** (يُمنع رفعه إلى «اجتاز الاختبارات الآلية» قبل نجاح تشغيلات GitHub Actions الأربعة على الرأس النهائي وموافقة المالك).
  - إنشاء `work-packet` لـ `WR-62`، وإنشاء `ADR 0325` (اعتماد الخيار A وعكس قرار تبويب `earn` السابق)، وإضافة ملاحق إلى `ADR 0234` و`ADR 0322` و`ADR 0323`. يُمنع وصف `PR 2` بالتوافق مع `ADR 0234` قبل تحديث العقد نفسه.
  - **حارس `Execution roadmap`:** يُذكر `WR-62` وحده في عنوان PR وجسمه ورسائل الالتزامات؛ يُمنع ذكر أي رقم `WR-xx` آخر.
- **الاختبارات القائمة المعتمدة للتحديث (`Decision #7`):**
  1. `apps/miniapp/src/surfaces/driver/guide/wr-46-driver-guides.test.tsx` (تحديث `ROOT_TABS.driver` و`app-frame__tab--earn` و`referrals` مع بقاء اختبار جولة «اربح معنا» داخل «شبكتي»).
  2. `driver-canonical-map.test.tsx` (`ReferralsScreen` داخل `network` بدل `earn`).
  3. `apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts` (استبدال المنع الكلي للاستيراد بقيد استيراد ضيق للوحدات المؤجّلة المصرح بها فقط، مع إبقاء منع أي `wn-*` أو `--wn-` في `global.css`).
  - يُمنع حذف أي فحص أو إضعاف assertions أو تخفيف أي حاجز في `bun run ci`.
- **`ride-soak`:** إضافة `wasla_identities` للجداول المراقبة لإثبات صفر قراءات إضافية في المسار العادي، دون تعديل `BLOCKS_TOUCHED_BUDGET` (`11150`) أو `ROWS_SCANNED_BUDGET` (`10500`).
- **ممنوعات وحدود مفتوحة خارج `PR 2`:**
  - لا يُعاد رابط `?startapp=` للعملاء (`referrals-view.ts:73`).
  - لا يُعالَج تداخل `.guide__jump--down` (`~6px`) في `PR 2`.
  - لا يُنفَّذ تبديل السطح الصريح عبر `capabilities` في `PR 2` (مؤجّل لما بعد `1A`).
  - لا تُنفَّذ أعمال `PR 3` أو `PR 4` أو `1B` أو أي تعديل في `wasla-core` أو `wasla-market`.
  - يبقى التحقق الفعلي داخل `Telegram WebView` وقراءة QR بكاميرا هاتف حقيقية حدودًا مفتوحة موثّقة حتى الفحص اليدوي قبل النشر.
