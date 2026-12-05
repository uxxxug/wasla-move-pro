> **المصدر:** `pr_2_wr_62.md` — توجيه المالك لإغلاق بوابات PR 2 قبل التنفيذ. **تاريخي**: مضمونه مدمج في المخطط التنفيذي v3.0.
> **الموقع في المراجع:** انظر [`README.md`](../README.md) لترتيب القراءة وسلّم السلطة.

# توجيه تنفيذ PR 2 (WR-62) — مرفق به المرجعان الأصليان وجدول فضّ التعارض

> **الملفان المطلوب إرفاقهما للوكيل مع هذا التوجيه (الأصليان كما هما):**
> 1. `Wasla-Trust-Network-Vision-Architecture.md` (النسخة الأصلية v1.0 بتاريخ `2026-11-29`)
> 2. `Wasla-Trust-1A-1B-Handoff.zip` (الأرشيف الأصلي — 20 ملفًا، أو محتوياته مفكوكةً إن لم تمرّر المنصة `.zip`)
>
> *(ملاحظة أمانة تقنية: راجعتُ نص `Wasla-Trust-Network-Vision-Architecture.md` كاملًا وقائمة ملفات وأحجام `Wasla-Trust-1A-1B-Handoff.zip` العشرين، ولم أطّلع على المحتوى الداخلي المفكوك لملفات الـ zip؛ لذا تبقى البوابة 1 على عاتق الوكيل لفحص `Specs/*.md` و`Design-System/tokens.json` و`Screens/01, 02, 03, 09` ومطابقتها مع الكود).*

---

## نص التوجيه الكامل الجاهز للنسخ والإرسال للوكيل

```text
اعتماد نتائج بوابات PR 2 (WR-62) وإرفاق المرجعين الأصليين — إذن التنفيذ بعد إغلاق البوابة 1

شكرًا على الالتزام بالتوقف عند البوابات وعلى الإثبات العملي على PostgreSQL 17 وفي Chromium الإنتاجي.
مرفق لك الآن المرجعان الأصليان المعتمدان لإغلاق البوابة 1:
1) Wasla-Trust-Network-Vision-Architecture.md (الوثيقة التأسيسية v1.0 بتاريخ 2026-11-29)
2) Wasla-Trust-1A-1B-Handoff.zip (الحزمة الأصلية ذات الـ 20 ملفًا: Assets · Design-System · Specs · Screens/01..09)

====================================================================
القسم 1: جدول فضّ التعارض المعتمد (المرجعية الحاكمة عند قراءة المرجعين)
====================================================================
الوثيقة التأسيسية v1.0 كُتبت قبل تنفيذ المرحلة 0 وPR 1؛ لذا عند مطابقة المرجعين في البوابة 1، تسود القرارات المعتمدة التالية على أي نص أقدم داخل المرجعين، ولا تُعدّ تعارضًا يوقف التنفيذ:

1. موضع الجداول والتكامل مع wasla-core:
   - تبقى جداول الشبكة في ceezr الآن (CORE / MOVE_TO_CORE)، ويبقى core_identity_id فارغًا، ولا يُنفَّذ أي تكامل تشغيلي حي مع wasla-core (قرار O-7 / ADR 0094).
2. صيغة Wasla ID:
   - الصيغة المعتمدة والمنفّذة في المرحلة 0 (ADR 0322) هي WSL-XXXX-XXXX-C (Crockford Base32 + Luhn mod 32) وليس المثال الأقدم WSL-7421-K.
3. اشتقاق active_surface وتبديل السطح:
   - يُشتق active_surface من users.role وليس من البوت (ADR 0322)، وتبديل السطح الصريح عبر capabilities مؤجّل لما بعد 1A؛ لا توسّع RoleRouter.
4. زر «مساعدة» في رؤوس الشاشات (§10.2 في الوثيقة التأسيسية):
   - مُلغى من نطاق PR 2 (قرار 2): لا يُضاف زر مساعدة في الرأس؛ يُكتفى ببطاقة «الدعم والمفقودات» أولًا في أعلى AccountScreen وبزر «طلب المساعدة» داخل ActiveRideScreen.
5. ملف Design-System/wasla-network.css داخل الـ zip:
   - مرجع بصري فقط ويُمنع نسخه حرفيًا (لوجود قواعد عامة مثل @import و:root و* وbody). تُكتب ورقة apps/miniapp/src/styles/wasla-network/network.css بأصناف wn-* فقط فوق متغيرات --wn-* ومحصورة داخل [data-wasla-network] وفق ADR 0323.
   - تحقّق من مطابقة Design-System/tokens.json مع tokens.json وtokens.css القائمين في main؛ لا تكسر رموز المرحلة 0 القائمة.
6. توزيع شاشات الحزمة الـ 9 حسب المراحل:
   - داخل نطاق PR 2 (WR-62):
     * Screens/01-my-wasla-card.html (MyWaslaCard)
     * Screens/02-network-root-rider.html (شريحة PR 2 فقط: البطاقة + البحث/مسح QR + المفضّلون WR-55؛ بلا دوائر ولا طلبات تواصل)
     * Screens/03-network-root-driver.html (شريحة PR 2 فقط: البطاقة + البحث/مسح QR + قسم «اربح معنا» + عملائي WR-55؛ بلا دوائر)
     * Screens/09-rider-account-option-a.html (تحديث «حسابي»: بطاقة الدعم والمفقودات أولًا + صف اختصار بسيط يوجّه للمفضلة/العملاء في «شبكتي»)
   - منجَز ومغلق في PR 1 (لا يُعاد فتحه): Screens/08-driver-mission-fixes.html.
   - خارج نطاق PR 2 (مؤجّل ويُمنع تنفيذه):
     * Screens/04-person-trust-profile.html وScreens/05-circle-detail.html (مؤجّلة لـ PR 3)
     * Screens/06-quote-circle-first.html (مؤجّلة لـ PR 4)
     * Screens/07-routine-circle-daily.html (مؤجّلة للمرحلة 1B)
7. تدقيق SOS (ذكر audit_entry في §8 من الوثيقة التأسيسية):
   - محسوم بقرار 1 (الخيار الأول): safety_incidents أثر الاستقبال، وaudit_log (SEC-12) أثر أفعال الموظفين. لا يُمس مسار SOS أو trigger_sos أو safety_incidents أو audit_log داخل PR 2 لا كودًا ولا توثيقًا (يُوثّق ملحق ADR 0324 في PR وثائقي مستقل لاحقًا).

====================================================================
القسم 2: قرارات البوابات الثلاث
====================================================================
1) البوابة 1 (مطابقة المرجعين الأصليين):
   - افحص الآن ملفات Specs/API-and-State-Contracts.md وSpecs/Implementation-Notes.md وSpecs/Screen-Specifications.md وDesign-System/tokens.json والشاشات 01 و02 و03 و09 مع تطبيق جدول فضّ التعارض في القسم 1.
   - إن لم يظهر تعارض جوهري جديد يتجاوز جدول فضّ التعارض، فالبوابة 1 مغلقة فنيًا فقط — ارفع تقرير الاستلام وتوقّف تمامًا بانتظار موافقة المالك الصريحة قبل إنشاء فرع التنفيذ أو تعديل أي ملف، ثم يُنفَّذ PR 2 وفق القسمين 3 و4 بعد الموافقة. (عُدّلت هذه العبارة عند الدمج لتوافق الجزء السابع من الميثاق.)
   - إن ظهر تعارض جوهري حقيقي غير مغطى في القسم 1 (أو لم تصل الملفات مجددًا)، توقّف فورًا قبل أي تعديل وارفع لي الفروقات.

2) البوابة 3 (انتقال wasla_code_tombstones.city_id إلى RESTRICT) — معتمدة الخطة B:
   - أرفض الخطة الثلاثية (A) وأعتمد الخطة B المثبتة على PostgreSQL 17:
     * الملف الأول (…_wr_62_tombstones_city_restrict_swap.sql بوسم -- migration-phase: contract): داخل معاملة واحدة، إضافة القيد wasla_code_tombstones_city_id_restrict_fkey … ON DELETE RESTRICT NOT VALID بحارس pg_constraint، ثم DROP CONSTRAINT IF EXISTS wasla_code_tombstones_city_id_fkey.
     * الملف الثاني (…_wr_62_tombstones_city_restrict_validate.sql بوسم -- migration-phase: validate): VALIDATE CONSTRAINT.
   - وثّق في تعليق ترويسة الملف الأول سبب سبق contract لـ validate (إثبات أن تعايش CASCADE مع RESTRICT في PostgreSQL يسمح لـ CASCADE بحذف الصفوف قبل تحقق RESTRICT)، مع ضمان قابلية إعادة التطبيق مرتين وعبارات الاسترجاع واجتياز check-migration-safety.
   - أضف اختبار تكامل PostgreSQL يثبت رفض حذف المدينة بـ 23503 وبقاء صفوف tombstones وعالمية منع إعادة استخدام code_hash عبر المدن بعد الملف الأول، وبعد الملف الثاني، وبعد تطبيق الملفين مرتين.

3) البوابة 2 (تحميل CSS المؤجّل / D-30) — معتمد المضي بالبنية المقيسة:
   - أعتمد إنشاء مجموعة wasla-network في vite.config.ts (قبل rider-home، وإضافة surfaces/rider/network/ إلى isDeferredRiderModule)، واستيراد tokens.css وnetwork.css من وحدات سطح الشبكة المؤجلة وحدها دون لمس main.tsx أو global.css.
   - يجب بقاء index.html عند 31.00 KB مضغوطًا بنفس وسوم <link> وبصمتي <style> المدمجتين وبلا --wn-، مع نجاح assert-asset-references وassert-rider-first-surface.
   - يُوثّق صراحةً أن التحقق الفعلي داخل Telegram WebView (Android WebView وiOS WKWebView) حدٌّ مفتوح وبوابة فحص يدوي إلزامية قبل أي نشر إنتاجي.

====================================================================
القسم 3: القرارات التنفيذية الثابتة لـ PR 2 (WR-62)
====================================================================
1. التنقل بالخيار A:
   - ROOT_TABS.rider = ["home","rides","network","account"]، وROOT_TABS.driver = ["offers","job","network","account"].
   - نصوص تبويب «شبكتي»: «شبكتي» (ar) / «Network» (en) / «نیٹ ورک» (ur)، مع التحقق البصري على 360px و390px باللغات الثلاث من عدم قص أي تبويب، وضمان التفاف عنوان «اربح معنا» الأردي داخل الشاشة.
   - نقل FavoritesScreen وClientsScreen إلى «شبكتي» كوجهة أساسية (مع توجيه الروابط القديمة support / referrals / favorites / clients / direct دون كسرها، ودون ترحيل بيانات WR-55 أو كسر المحادثة المباشرة، ودون إعادة رابط ?startapp=)، وإبقاء صف اختصار بسيط في «حسابي» يوجّه إليهما، وإزالة تمييز earn من TAB_ACCENTS.
2. حدود المعدّل (apps/gateway/src/rate-limit/policy.ts):
   - GET /v1/me/wasla-card: 60 طلبًا/دقيقة لكل مستخدم.
   - POST /v1/me/wasla-card/rotate: 5 طلبات/ساعة لكل مستخدم (فحص السر قبل التدوير الذرّي).
   - POST /v1/network/resolve: 20 طلبًا/دقيقة و200 طلب/يوم لكل مستخدم، و60 طلبًا/دقيقة لكل IP.
   - ممنوع إضافة حد 120/دقيقة لكل IP للبطاقة؛ إن فرض حاجز check-rate-limit-coverage حد IP لأي مسار غير معتمد، توقّف واستأذنني بالرقم.
3. سر WASLA_QR_SIGNING_SECRET وNo Block Oracle:
   - إعلان WASLA_QR_SIGNING_SECRET في render.yaml بـ sync: false فقط (بلا قيمة وبلا لمس أسرار الإنتاج).
   - عند غياب السر: البحث النصي { wasla_code } في resolve يعمل طبيعيًا، بينما GET /v1/me/wasla-card وPOST /v1/me/wasla-card/rotate وresolve بـ { qr_token } تعيد 503 WASLA_QR_UNAVAILABLE دون fallback.
   - No Block Oracle صارم على POST /v1/network/resolve: رد 200 { found: false } متطابق بايتًا ببايت في الحالة والجسم والرؤوس وبعدد استعلامات ثابت لكل من: رمز غير موجود، رمز ممحو (tombstone)، حساب محظور، حساب ممحو، توقيع QR خاطئ، إصدار QR قديم، وأي حساب بدور خارج rider/driver (مثل admin أو support)، مع معالجة آمنة لـ full_name الفارغ.
4. QR الداخلي ومسح QR:
   - مرمّز Pure TS → SVG في packages/shared/qr/ بمتجهات ISO/IEC 18004 وReed-Solomon بلا مكتبة خارجية وبلا أسرار في الواجهة.
   - إضافة زر مسح QR في NetworkRootScreen وDriverNetworkScreen عبر scanQrOnce القائم في tg/index.ts (مع إخفائه/تعطيله بأمان عند عدم دعم العميل).
5. تعديل توقعات الاختبارات القائمة الثلاثة (موافقة صريحة):
   - apps/miniapp/src/surfaces/driver/guide/wr-46-driver-guides.test.tsx (مع بقاء اختبار جولة «اربح معنا» وأهدافها داخل «شبكتي»).
   - driver-canonical-map.test.tsx.
   - apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts (استبدال المنع الكلي بقيد استيراد ضيق لوحدات سطح الشبكة المؤجلة فقط، مع إبقاء منع wn-* و--wn- في global.css).
   - يُمنع حذف أي فحص أو إضعاف assertions.

====================================================================
القسم 4: ضوابط التنفيذ والحوكمة والتسليم والمحظورات
====================================================================
1. أنشئ فرعًا مستقلًا من main الحالي (4b0296271d440ba12b0cdd5d794ff8fed4ad714c).
2. الحوكمة والوثائق:
   - أضف صف WR-62 في docs/roadmap/execution/STATUS.md بحالة «نُفذ في الشيفرة» (لا ترفعه قبل نجاح CI على الالتزام النهائي ومراجعتي).
   - أنشئ work-packet لـ WR-62 وADR 0325 (الخيار A وعكس قرار تبويب WR-46)، وحدّث ملاحق ADR 0234 و0322 و0323 قبل وصف PR 2 بالتوافق معها.
   - حارس Execution roadmap: لا تذكر أي رقم بند WR-xx آخر غير WR-62 في عنوان PR أو جسمه أو رسائل الـ commits.
3. الهجرات: دالة rotate_wasla_qr_token الذرّية + ملفي الخطة B لتحويل wasla_code_tombstones.city_id إلى RESTRICT مع الحفاظ على عالمية code_hash وRLS/REVOKE ALL والتوافق مع erasure-policy وretention-policy وschema-contract وwasla-migration-matrix.
4. الاختبارات والحواجز:
   - اختبارات الوحدة والتكامل (تزامن التدوير، الخطة B على المراحل الثلاث، No Block Oracle بايتًا ببايت وبثبات الاستعلامات، متجهات QR، والروابط القديمة).
   - الفحص البصري في المتصفح على 360px و390px باللغات الثلاث (ar/en/ur) لعدم اقتطاع أي تبويب.
   - ride-soak: صفر قراءات إضافية على المسار العادي وبقاء الميزانية بلا تغيير (مع إضافة wasla_identities للمراقبة كما اقترحت).
   - تشغيل bun run ci كاملًا محليًا، والتأكد من نظافة الشجرة من أي أدوات أو ملفات مؤقتة.
5. التسليم:
   - ادفع الفرع وافتح PR 2 في وضع Draft فقط.
   - راقب نجاح تشغيلات GitHub Actions الأربعة (CI push · CI pull_request · Execution roadmap · Roadmap freshness) على الرأس النهائي نفسه.

المحظورات الصريحة:
- لا دمج لـ PR 2، لا هجرات إنتاجية، لا نشر، لا ضبط أسرار إنتاج، لا لمس لـ wasla-core أو wasla-market، ولا بدء PR 3 أو PR 4 أو 1B، ولا مساس بمسار SOS، ولا معالجة .guide__jump--down (~6px).

توقف فورًا إن ظهر تعارض جوهري جديد في البوابة 1، أو بعد فتح Draft PR 2 ونجاح التشغيلات الأربعة، وارفع تقريرك الموثّق بالأدلة الكاملة بانتظار مراجعتي الصريحة.
```