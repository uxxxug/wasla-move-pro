> **المصدر:** `Wasla-Trust-1A-1B-Handoff-v2.3.zip → Specs/04-Migrations-and-Gates.md` — الهجرات (الخطة B) وبوابة D-30 والفحوص البصرية.
> **الموقع في المراجع:** انظر [`README.md`](README.md) لترتيب القراءة وسلّم السلطة.

# الهجرات والبوابات التقنية — PR2

## 1. الهجرات الثلاث المسموح بها

### 1.1 دالة تدوير QR الذرية

- اسم مقترح: `…_wr_62_rotate_wasla_qr_token.sql`.
- `-- migration-phase: expand`.
- دالة `rotate_wasla_qr_token(p_user_id uuid)`.
- تحديث `qr_token_version` وزمن التدوير في عبارة UPDATE ذرية واحدة.
- `SECURITY DEFINER`.
- `SET search_path = public, pg_temp`.
- `REVOKE ALL FROM public, anon, authenticated`.
- `GRANT EXECUTE TO service_role`.
- لا تمنح التنفيذ لأي عميل مباشر.
- اختبار النداءات المتزامنة وإثبات إصدارين متتاليين.

### 1.2 الخطة B لتغيير `city_id` من CASCADE إلى RESTRICT

**الخطة A مرفوضة.** أثبتت تجربة PostgreSQL 17 أن وجود قيد CASCADE القديم مع RESTRICT NOT VALID يسمح لـCASCADE بحذف tombstones قبل فحص القيد الجديد. لذلك لا تنفذ expand ثم validate ثم contract مع بقاء القيدين.

#### الملف الثاني: `…_wr_62_tombstones_city_restrict_swap.sql`

- `-- migration-phase: contract`.
- معاملة واحدة `transactional: true`.
- إضافة القيد `wasla_code_tombstones_city_id_restrict_fkey`:
```sql
FOREIGN KEY (city_id)
REFERENCES cities(id)
ON DELETE RESTRICT
NOT VALID
```
- حماية الإضافة بحارس `pg_constraint`.
- إزالة القيد القديم `wasla_code_tombstones_city_id_fkey` الذي يحمل CASCADE داخل المعاملة نفسها.
- `idempotent`: أعد تطبيقه مرتين دون كسر أو إعادة حالة CASCADE.
- يجب أن تشرح ترويسة الملف لماذا يأتي contract قبل validate: منع نافذة تعايش CASCADE وRESTRICT.

#### الملف الثالث: `…_wr_62_tombstones_city_restrict_validate.sql`

- `-- migration-phase: validate`.
- تنفيذ `ALTER TABLE wasla_code_tombstones VALIDATE CONSTRAINT wasla_code_tombstones_city_id_restrict_fkey`.

### 1.3 اختبار PostgreSQL الحقيقي الإلزامي

لا يكفي mock أو تحليل SQL. استخدم PostgreSQL حقيقيًا (التقرير السابق استخدم PostgreSQL 17) وأثبت كل ما يلي:
- بعد swap: حذف مدينة مرتبطة بـtombstones يرفض بـ`23503`، والصفوف باقية.
- بعد validate: النتيجة نفسها.
- بعد إعادة تطبيق swap وvalidate مرتين: النتيجة نفسها.
- لا يمكن إعادة استخدام `code_hash` عالميًا حتى عبر مدينة أخرى.
- لا تُفقد سياسة RLS أو REVOKE ALL أو تصنيف المحو والاحتفاظ.

تحقق من `erasure-policy.ts` (`reference`) و`retention-policy.ts` (`lifecycleBound`) و`check-schema-contract` و`check-migration-safety`.

## 2. بوابة D-30: تحميل CSS المؤجل

هذه بوابة حرجة بسبب تحذير سابق من `vite.config.ts` و`inline-stylesheet.ts` حول تحميل CSS خارج المدخل.

قبل أي تعديل:
1. اقرأ `vite.config.ts` كاملًا في المواضع ذات الصلة.
2. اقرأ `inline-stylesheet.ts` كاملًا.
3. اقرأ اختبارات `assert-rider-first-surface` و`assert-asset-references` وحارس CSS.
4. افهم تحميل `tokens.css` و`network.css` في main الحالي.
5. تحقق من build production فعلي، لا dev server فقط.

البنية المعتمدة بعد تحققها:
- مجموعة `wasla-network` في Vite قبل `rider-home`.
- تشمل `/src/surfaces/(rider|driver)/network/` وملفات CSS التابعة.
- إضافة `surfaces/rider/network/` إلى `isDeferredRiderModule`.
- استيراد `tokens.css` و`network.css` من وحدات network المؤجلة وحدها.
- لا import في `main.tsx`.
- لا تحميل CSS الشبكة في مسار الراكب الأول العادي.

الممنوعات:
- `@import` لخطوط خارجية.
- `:root`, `*`, `html`, `body` في ملفات CSS الخاصة بالشبكة.
- أي `wn-*` أو `--wn-*` في `global.css`.
- نسخ `wasla-network.css` القديم حرفيًا.
- إضعاف حارس CSS لإمرار الاختبارات.

معايير القياس المذكورة في تقرير البوابة:
- بقاء `index.html` عند 31.00 KB مضغوطًا مع وسوم `<link>` وبصمتي `<style>` نفسيهما.
- خلو `index.html` من `--wn-`.
- نجاح `assert-asset-references` و`check-performance-budget` و`assert-rider-first-surface`.
- تحقق production build وChromium.
- Telegram Android WebView وiOS WKWebView لم يثبت اختباره؛ يجب توثيق ذلك كفحص يدوي قبل النشر.

إذا تعذر إثبات السلامة أو ظهر اختلاف عن البيئة المقاسة، توقف وارفع الأدلة.

## 3. الفحوص البصرية

- مقاسات العرض: 360px و390px.
- اللغات: العربية ar، الإنجليزية en، الأردية ur.
- التبويبات الأربعة ظاهرة بالكامل دون قص.
- نص «اربح معنا» الأردي يلتف داخل الشاشة ولا يضغط التبويب.
- RTL/LTR عبر الخصائص المنطقية.
- الأهداف التفاعلية لا تقل عن 44px.
- reduced motion محترم.
- لا تدّعِ اختبار Telegram WebView من Chromium.

## 4. اختبارات أخرى مطلوبة

- QR vectors وReed–Solomon.
- QR rotation concurrency.
- No Block Oracle byte-for-byte وثبات عدد استعلامات DB.
- rate-limit coverage.
- روابط deep-link القديمة.
- اختبار `scanQrOnce` مع عميل يدعم/لا يدعم المسح.
- تحديث الاختبارات الثلاثة المصرح بها دون حذف أو تخفيف assertions:
  - `apps/miniapp/src/surfaces/driver/guide/wr-46-driver-guides.test.tsx`
  - `driver-canonical-map.test.tsx`
  - `apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts`
- اختبار CSS يسمح بالاستيراد الضيق لوحدات network المؤجلة فقط، ويظل يمنع `wn-*` و`--wn-*` في `global.css`.
- `ride-soak`: صفر قراءات إضافية على المسار العادي لراكب بلا دوائر، ومراقبة `wasla_identities`.
- `bun run ci` كاملًا محليًا.

## 5. Checks على Draft PR

بعد الدفع وفتح Draft PR، راقب التشغيلات الأربعة على الرأس النهائي نفسه:
1. CI push.
2. CI pull_request.
3. Execution roadmap.
4. Roadmap freshness.

لا تعتبر نجاح check على commit قديم كافيًا إذا تغير HEAD بعدها.
