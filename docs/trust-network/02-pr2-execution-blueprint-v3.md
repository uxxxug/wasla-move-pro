> **المصدر:** `wasla_trust_1a_1b_master_handoff_pr_2_execution_blueprint_v3_0.md` — الإصدار v3.0 (2026-11-30)، المخطط التنفيذي الموحّد لـ PR 2.
> **الموقع في المراجع:** انظر [`README.md`](README.md) لترتيب القراءة وسلّم السلطة.

# حزمة التسليم التنفيذية — Wasla Trust 1A–1B ومخطط تنفيذ PR 2 (`WR-62`) (v3.0)
**المواصفات الفنية الكاملة، نظام التصميم المعزول، عقود API، الهجرات المثبتة، مواصفات الشاشات، وبروتوكول الاستلام للوكيل الجديد**

- **تاريخ التحديث:** 2026-11-30
- **المستودع والقاعدة المعتمدة:** `uxxxug/ceezr` عند `main = 4b0296271d440ba12b0cdd5d794ff8fed4ad714c`
- **المرجعية:** هذه الوثيقة (`v3.0`) تجمع وتُحدّث وتُطابق جميع مكوّنات حزمة التسليم (`README`, `Design-System/tokens.json`, `Specs/API-and-State-Contracts`, `Specs/Implementation-Notes`, `Specs/Screen-Specifications`, و`Screens/01..09`) مع الكود الفعلي على `main` وجميع القرارات المعتمدة ونتائج بوابتي `D-30` و`PostgreSQL 17`.
- **ملاحظة حول الأصول المرئية (`Assets/*.svg` و`Screens/*.html` في الـ zip الأصلي إن أُرفق):** إذا أرفق المالك أيضًا الأرشيف `Wasla-Trust-1A-1B-Handoff.zip` (أو `v2.2`)، فإن ملفات الـ HTML والـ SVG فيه هي **مرجع بصري فقط**؛ أما **العقود، النطاق، الهجرات، حدود المعدّل، وقواعد العزل** فتحكمها هذه الوثيقة `v3.0` والوثيقة الشقيقة `Wasla-Trust-Network-Vision-Architecture.md` (`v3.0`) بصورة مطلقة.

---

## 0. بروتوكول الاستلام والتنفيذ للوكيل الجديد (Zero-Assumption Protocol)

### 0.1 بوابة التحقق السريع قبل كتابة أي سطر (خطوة قراءة إلزامية)
قبل إنشاء فرع جديد أو تعديل أي ملف، نفّذ فحص القراءة التالي في `uxxxug/ceezr`:
1. تأكد أن `main` يشير إلى `4b0296271d440ba12b0cdd5d794ff8fed4ad714c`، وأن `git status` نظيف، ولا يوجد فرع أو PR مفتوح لـ `WR-62`.
2. اقرأ `AGENTS.md` و`docs/adr/0234-ui-2-shell-navigation.md` و`docs/adr/0322-wasla-id-foundation.md` و`docs/adr/0323-isolated-network-design-tokens.md`.
3. طابق `apps/miniapp/src/styles/wasla-network/tokens.json` و`tokens.css` القائمين في `main` مع القسم 2 أدناه (لا تكسر رموز المرحلة 0 القائمة).
4. إذا أرفق المالك ملفًا إضافيًا (`zip` أو `HTML`) ولم يظهر فيه تعارض جوهري يتجاوز جدول فضّ التعارض في القسم 1، فقد أُغلق **الفحص الفني** للمطابقة وحده، وليس إذنًا بالتنفيذ: ارفع تقرير الاستلام إلى المالك ثم **توقّف تمامًا بانتظار موافقته الصريحة** قبل إنشاء فرع التنفيذ لـ PR 2 (`WR-62`) أو تعديل أي ملف، وفق الجزء السابع من الميثاق (`charter/07-handover-report-and-success.md`). أما إذا اكتشفت عائقًا تقنيًا جديدًا أو فرض أحد الحواجز (مثل `check-rate-limit-coverage`) رقمًا غير معتمد، **توقّف فورًا واستأذن المالك قبل التعديل**.

### 0.2 المحظورات الصريحة المطلقة
- **لا دمج** لـ PR 2 (يُفتح في وضع `Draft` فقط).
- **لا تطبيق لأي migration على الإنتاج، لا نشر إنتاجي، لا ضبط أو تغيير لأي سر إنتاجي** (بما فيه `WASLA_QR_SIGNING_SECRET`).
- **لا لمس** لـ `uxxxug/wasla-core` أو `uxxxug/wasla-market`.
- **لا تعديل** لمسار `SOS` (`trigger_sos`، `safety_incidents`، `audit_log`، `ADR 0324`) في PR 2.
- **لا تنفيذ** لأي جزء من `PR 3` (جداول العلاقات والدوائر والتزكيات وبطاقة الثقة التفصيلية وحقوق البيانات) أو `PR 4` («اطلب من دائرتي أولًا» و`QuoteScreen`) أو `1B` (الروتين اليومي والتابع المدار) أو تبديل السطح الصريح (`RoleRouter`).
- **لا تعديل** لـ `apps/miniapp/src/main.tsx` ولا `apps/miniapp/src/styles/global.css`، ولا معالجة تداخل `.guide__jump--down` (~`6px`)، ولا إعادة رابط `?startapp=` للعملاء (`referrals-view.ts:73`).
- **لا تخفيف لأي اختبار أو حاجز**، ولا رفع لسقف `ride-soak` (`11150` / `10500`).
- **تنبيه أمني:** «دليل الوصول الشامل» يبقى خارج Git؛ لا تُنسخ قيمه إلى أي ملف أو سجل، ولا يُستخدم إلا عند حاجة تشغيلية يحددها المالك. ولا حاجة إليه أصلًا لتنفيذ PR 2.

---

## 1. جدول فضّ التعارض المعتمد (المرجعية العليا عند أي اختلاف مع وثائق قديمة)

| البند | ما قد يرد في مسودات/حزم قديمة (`v1.0` / `zip`) | القرار النهائي المعتمد والملزِم في PR 2 (`WR-62`) |
|---|---|---|
| **موضع الجداول و`wasla-core`** | جداول في `wasla-core` وربط جسر حي | جميع الجداول في `ceezr` (`CORE / MOVE_TO_CORE`)، `core_identity_id = NULL`، صفر ربط حي مع `wasla-core` (`O-7`). |
| **صيغة `Wasla ID`** | مثال قديم `WSL-7421-K` | `WSL-XXXX-XXXX-C` (Crockford Base32 + Luhn mod 32 — مُنفَّذ في `ADR 0322`). |
| **اشتقاق `active_surface`** | من سياق البوت أو تبديل المستخدم | من `users.role` فقط (`ADR 0322`)؛ تبديل السطح الصريح مؤجّل لما بعد `1A`. |
| **زر «مساعدة» في رؤوس الشاشات** | ذُكر في v1.0 §10.2 كزر ثابت في الرأس | **مُلغى من PR 2 (قرار 2):** غير موجود في `main` ولا يُضاف؛ يُكتفى ببطاقة «الدعم والمفقودات» أعلى `AccountScreen` وزر «طلب المساعدة» داخل `ActiveRideScreen:731`. |
| **ملف `wasla-network.css` في الحزمة** | يحتوي `@import` لخطوط Google و`:root` و`*` و`body` | **ممنوع نسخه حرفيًا.** تُكتب `network.css` بأصناف `wn-*` فقط فوق `--wn-*` داخل `[data-wasla-network]` (`ADR 0323`). |
| **تسميات تبويب «شبكتي»** | `My network` / `میرا نیٹ ورک` | **معتمدة قصيرة (قرار 4):** `شبكتي` (`ar`) · `Network` (`en`) · `نیٹ ورک` (`ur`). |
| **المفضّلة والعملاء و`TAB_ACCENTS`** | نقل كامل أو ترحيل إلى `SAVED_CONTACT` | تنتقل `FavoritesScreen` و`ClientsScreen` إلى «شبكتي» كوجهة أساسية + **إبقاء صف اختصار بسيط في «حسابي»**، بلا ترحيل بيانات `WR-55` وبلا كسر المحادثة المباشرة، و**إزالة** تمييز `earn` من `TAB_ACCENTS` (قرار 3). |
| **تدقيق `trigger_sos`** | ذكر `audit_entry` في v1.0 §8 | **محسوم (قرار 1):** `safety_incidents` للاستقبال + `audit_log` (`SEC-12`) للموظفين. لا يُمس في PR 2؛ توثيقه بملحق `ADR 0324` في PR وثائقي مستقل لاحقًا. |
| **خطة تحويل `tombstones.city_id`** | 3 هجرات (`expand` ← `validate` ← `contract`) | **مرفوضة بعد فشلها في البوابة 3.** تُطبَّق **الخطة B المثبتة** (ملف `contract` للتبديل الذرّي ثم ملف `validate`). |
| **الشاشات `01` إلى `09`** | 9 شاشات تشمل 1A و1B | **PR 2 ينفّذ فقط:** `01`، شريحة PR 2 من `02` و`03`، و`09`. (`08` أُغلقت في PR 1؛ `04` و`05` مؤجّلتان لـ PR 3؛ `06` لـ PR 4؛ `07` لـ 1B). |

---

## 2. نظام التصميم المعزول وتحميل CSS المؤجّل (`Design-System` + البوابة 2 / `D-30`)

### 2.1 الرموز المرجعية (`tokens.json`)
تُحترم جميع الرموز الموجودة بالفعل في `apps/miniapp/src/styles/wasla-network/tokens.json` و`tokens.css` على `main` (لا تُحذف أو تُكسر قيم المرحلة 0، مثل `#0B6E53` للون الأساسي و`#C9821E` للون التمييز كما ثُبِّت في قياس Chromium بالبوابة 2). البنية الدلالية المعتمدة تحت `[data-wasla-network]` وبادئة `--wn-*`:

```json
{
  "$schema": "wasla-network-design-tokens/v3.0",
  "scope": "[data-wasla-network]",
  "prefix": "--wn-",
  "classPrefix": "wn-",
  "colors": {
    "brand": {
      "primary": "#0B6E53",
      "primaryHover": "#085741",
      "primarySoft": "#E7F4F0",
      "accent": "#C9821E",
      "accentSoft": "#FDF4E7"
    },
    "surface": {
      "canvas": "#F7F9F8",
      "card": "#FFFFFF",
      "elevated": "#F0F4F2",
      "qrPlate": "#FFFFFF"
    },
    "ink": {
      "primary": "#10211B",
      "secondary": "#4A6158",
      "muted": "#6D827A",
      "onPrimary": "#FFFFFF",
      "qrModule": "#10211B"
    },
    "border": {
      "subtle": "#DCE5E1",
      "strong": "#B8C9C2",
      "focus": "#0B6E53"
    },
    "status": {
      "verifiedBg": "#E6F4EE",
      "verifiedInk": "#0B6E53",
      "warningBg": "#FEF3E2",
      "warningInk": "#9A5E0B",
      "dangerBg": "#FDECEC",
      "dangerInk": "#B42318",
      "neutralBg": "#EEF2F0",
      "neutralInk": "#4A6158"
    }
  },
  "typography": {
    "fontFamily": "inherit",
    "codeFontFamily": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    "sizes": {
      "title": "1.125rem",
      "section": "0.9375rem",
      "body": "0.875rem",
      "caption": "0.75rem",
      "code": "1rem"
    }
  },
  "radii": { "sm": "8px", "md": "12px", "lg": "16px", "pill": "9999px" },
  "spacing": { "xs": "4px", "sm": "8px", "md": "12px", "lg": "16px", "xl": "24px" },
  "layout": {
    "qrSize": "184px",
    "qrQuietZoneModules": 4,
    "touchTargetMin": "44px"
  }
}
```

### 2.2 قواعد `apps/miniapp/src/styles/wasla-network/network.css`
1. كل قاعدة محصورة داخل `[data-wasla-network]` وتستخدم أصناف `wn-*` فقط ومتغيرات `--wn-*`.
2. صفر `@import` خارجي (يحترم CSP `style-src 'self'`), صفر `:root`, صفر `*`, صفر `body`/`html`, صفر `@layer`, صفر `!important`.
3. دعم `RTL` (`ar`, `ur`) و`LTR` (`en`) بالخصائص المنطقية (`margin-inline`, `padding-inline`, `inset-inline`).
4. عزل اتجاه الرمز النصي `WSL-XXXX-XXXX-C` بـ `direction: ltr; unicode-bidi: isolate;`.
5. تسجيل `network.css` في مصفوفة `STYLESHEETS` داخل `scripts/lib/css-class-coverage.ts` (البادئة `wn` معلنة مسبقًا).

### 2.3 هندسة التحميل المؤجّل المعتمدة (Gate 2 — `D-30` Proven)
* **`apps/miniapp/vite.config.ts`:**
  - إضافة مجموعة `wasla-network` في تقسيم الحزم **قبل** `rider-home` (لمنع `rider-home` من سحب الورقة إلى المسار الحرج) تشمل `/src/surfaces/(rider|driver)/network/` و`/src/styles/wasla-network/*.css`.
  - إضافة `surfaces/rider/network/` إلى `isDeferredRiderModule` لحماية حاجز `assert-rider-first-surface`.
* **نقطة الاستيراد:** تُستورد `tokens.css` و`network.css` داخل وحدات سطح الشبكة المؤجلة وحدها، وتُحمّل الشاشات عبر `import()` مؤجل من `RiderRoot.tsx` و`DriverRoot.tsx`.
* **ممنوع لمس `main.tsx` و`global.css`:** (أثبتت البوابة 2 أن `import()` داخل `main.tsx` يرمي `ReferenceError: __VITE_PRELOAD__ is not defined` في البناء الإنتاجي).
* **ثوابت التحقق الإلزامية بعد `bun run build:miniapp`:**
  - بقاء `index.html` عند `31.00 KB` مضغوطًا بنفس وسوم `<link>` الأربعة وبصمتي كتلتي `<style>` (`faa17a5a7410` و`2313b5436607`) وخلوه من `--wn-`.
  - توليد ملف `wasla-network-*.css` مستقل يُحمَّل فقط عند فتح تبويب الشبكة بلا أي مخالفة CSP.
  - نجاح `assert-asset-references` و`assert-rider-first-surface` و`check-performance-budget` (الحمل الأول $\le 180\text{ KB}$ مضغوطًا، وكل حزمة مؤجلة $\le 120\text{ KB}$) و`measure-first-paint`.
  - **حدّ مفتوح مُوثّق:** التحقق داخل Telegram WebView الحقيقي (Android WebView وiOS WKWebView) لم يُجرَ بعد ويظل بوابة يدوية إلزامية قبل أي نشر إنتاجي.

---

## 3. مواصفة التنقل — الخيار A (`Specs/01-Navigation-Option-A`)

### 3.1 التبويبات الجذرية (`apps/miniapp/src/shell/root-tabs.ts` و`ScreenFrame.tsx`)
- `ROOT_TABS.rider = ["home", "rides", "network", "account"]`
- `ROOT_TABS.driver = ["offers", "job", "network", "account"]`
- في `ScreenFrame.tsx`: إضافة أيقونة `network` في `TAB_GLYPHS`، و**إزالة** إدخال `earn` من `TAB_ACCENTS` دون نقله إلى `network`.

### 3.2 التسميات المعتمدة في `packages/shared/i18n/miniapp/{ar,en,ur}.json`

| المفتاح | العربية (`ar`) | الإنجليزية (`en`) | الأردية (`ur`) |
|---|---|---|---|
| `rider.tabs.network` | `شبكتي` | `Network` | `نیٹ ورک` |
| `driver.tabs.network` | `شبكتي` | `Network` | `نیٹ ورک` |

- إضافة جميع مفاتيح نصوص بطاقة الهوية، والبحث/المسح، والتأكيد، والأخطاء، واختصارات حسابي في اللغات الثلاث (`ar`, `en`, `ur`) مع اجتياز حاجز تطابق المفاتيح.
- إزالة `driver.tabs.earn` من الشريط السفلي تحلّ اقتطاع «ہمارے ساتھ…»؛ أما عنوان قسم «اربح معنا» داخل `DriverNetworkScreen` فيسمح بالالتفاف (`white-space: normal`) بلا قص.

### 3.3 خريطة تحويل الأهداف والروابط القديمة (عدم كسر أي رابط بوت أو إشعار)

| الهدف (`miniapp-link` / `entry-view.ts` / `driver-flow.ts`) | الدور | السلوك الجديد المطلوب |
|---|---|---|
| `support` | راكب | `push(at("account"), support)` — يفتح «حسابي» وفوقه `SupportScreen` مباشرةً |
| `favorites` | راكب | يفتح تبويب `network` عند قسم المفضّلين (`FavoritesScreen`) |
| `direct` | راكب | يفتح تبويب `network` ثم غرفة المحادثة المباشرة دون كسر عقدها القائم |
| `referrals` | سائق | `at("network")` عند قسم «اربح معنا» (`ReferralsScreen`)، مع الحفاظ على `earnTourSteps` وأهداف `earn-link-*` وعدم إعادة `?startapp=` |
| `clients` | سائق | يفتح تبويب `network` عند قسم عملائي (`ClientsScreen`) |
| `direct` | سائق | يفتح تبويب `network` ثم غرفة المحادثة المباشرة |

---

## 4. عقود API، حدود المعدّل، `No Block Oracle`، ومُرمِّز QR (`Specs/02`)

### 4.1 جدول حدود المعدّل المعتمدة (`apps/gateway/src/rate-limit/policy.ts`)

| المسار | حد المستخدم | حد IP | قاعدة التوقف الإلزامية |
|---|---|---|---|
| `GET /v1/me/wasla-card` | **`60` / دقيقة** | **غير معتمد (لا يُضاف `120/دقيقة`)** | إن فرض حاجز `check-rate-limit-coverage` حد IP لهذا المسار، **توقّف واستأذن المالك بالرقم** بدل إضافته تلقائيًا. |
| `POST /v1/me/wasla-card/rotate` | **`5` / ساعة** | **غير معتمد** | نفس قاعدة التوقف أعلاه إن فرض الحاجز حد IP. |
| `POST /v1/network/resolve` | **`20` / دقيقة** و**`200` / يوم** | **`60` / دقيقة** | معتمد بالكامل. |

### 4.2 عقد `GET /v1/me/wasla-card`
- **المصادقة:** جلسة صالحة (المستخدم المحظور يستمر بتلقي `403`).
- **فحص السر (`fail-closed`):** استدعاء `readWaslaQrSigningSecret()`. عند غيابه أو فشله: إعادة `503 Service Unavailable` بجسم `{ "code": "WASLA_QR_UNAVAILABLE" }` دون ذكر السبب ودون توليد QR غير موقّع.
- **القاعدة:** قراءة واحدة بالمفتاح الأساسي `user_id` من `wasla_identities`.
- **الاستجابة (`200 OK`):**
  ```json
  {
    "wasla_code": "WSL-XXXX-XXXX-C",
    "qr_token": "WQ1.WSL-XXXX-XXXX-C.1.<sig>",
    "qr_token_version": 1,
    "qr_rotated_at": null
  }
  ```
- **ممنوع إرجاعه:** `users.id`, `telegram_id`, رقم الهاتف.

### 4.3 عقد `POST /v1/me/wasla-card/rotate`
- **المصادقة:** جلسة صالحة.
- **ترتيب التنفيذ الإلزامي:**
  1. فحص `readWaslaQrSigningSecret()` **قبل** استدعاء قاعدة البيانات — عند الغياب/الفشل يُعاد `503 WASLA_QR_UNAVAILABLE` دون تنفيذ تدوير لا يمكن توقيعه.
  2. نداء ذرّي واحد للدالة `rotate_wasla_qr_token(p_user_id)` (عبارة `UPDATE ... SET qr_token_version = qr_token_version + 1, qr_rotated_at = now() ... RETURNING`).
  3. توقيع النسخة الجديدة وإعادة نفس بنية `200 OK` الخاصة بـ `wasla-card`.
- **شرط التزامن:** نداءان متزامنان ينتجان إصدارين متتاليين بلا فقد لأي زيادة، والإصدار القديم يُرفض فورًا في `resolve`.

### 4.4 عقد `POST /v1/network/resolve` (`No Block Oracle`)
- **المصادقة:** جلسة صالحة.
- **التحقق من جسم الطلب (XOR صارم):** يقبل إما `{ "wasla_code": "..." }` وإما `{ "qr_token": "..." }`، وليس كليهما ولا فارغًا (`400` لطلب JSON غير صالح شكليًا).
- **سلوك غياب `WASLA_QR_SIGNING_SECRET` (قرار 6):**
  - الإدخال `{ wasla_code }`: **يستمر بالعمل طبيعيًا** (لا يحتاج السر).
  - الإدخال `{ qr_token }`: يعيد **`503 WASLA_QR_UNAVAILABLE`** (`fail-closed`).
- **الاستجابة عند العثور (`200 OK` — الحد الأقصى للحقول المسموحة):**
  ```json
  {
    "found": true,
    "contact": {
      "first_name": "أحمد",
      "role_badge": "driver",
      "verification": "verified",
      "city": "جدة"
    }
  }
  ```
  - `first_name`: الكلمة الأولى من `users.full_name` مع معالجة آمنة إن كان فارغًا أو مسافات (بلا استثناء).
  - `role_badge`: `"rider"` أو `"driver"` فقط من `users.role`.
  - `verification`: حالة توثيق السائق (`drivers.verification_status`)، و`null` للراكب.
  - `city`: اسم المدينة.
  - **ممنوع تمامًا:** رقم الهاتف، `users.id`، `telegram_id`، سجل الرحلات، العلاقات، أو تفاصيل الثقة.
- **قاعدة `No Block Oracle` الصارمة (تُختبَر بايتًا ببايت وبثبات عدد الاستعلامات):**
  تُعاد استجابة متطابقة تمامًا (`200 OK` بجسم `{ "found": false }` وبنفس الرؤوس وبعدد استعلامات ثابت لمسارات القاعدة) في جميع الحالات السبع التالية:
  1. رمز `wasla_code` غير موجود.
  2. رمز ممحو مسجّل في `wasla_code_tombstones`.
  3. حساب محظور (`users.is_blocked = true`).
  4. حساب ممحو/مجهّل.
  5. `qr_token` بتوقيع خاطئ أو صيغة غير صالحة.
  6. `qr_token` بإصدار أقدم من `qr_token_version` الحالي.
  7. حساب يحمل دورًا خارج `rider` و`driver` (مثل `admin` أو `support`) منعًا لكشف حسابات الطاقم.
- **معاينة فقط:** لا يكتب أي علاقة ولا يتطلب migration (الفهرس الفريد على `wasla_code` قائم).

### 4.5 إعلان السر في `render.yaml`
- إضافة `WASLA_QR_SIGNING_SECRET` مع `sync: false` فقط (دون قيمة افتراضية ودون لمس أسرار الإنتاج)، وتوثيقه بملحق في `ADR 0322`.

### 4.6 مُرمِّز QR الداخلي الخالص (`packages/shared/qr/`)
- **الملفات:** `encoder.ts`, `reed-solomon.ts`, `svg.ts`, `vectors.json`.
- **المواصفة (ISO/IEC 18004):**
  - وضع البايت (`Byte mode`), مستوى تصحيح الخطأ `M`, الإصدارات `1` إلى `10` (طول `WQ1` ≈ 65 بايتًا يقع في الإصدار `5-M` بحجم `37x37`), تقييم الأقنعة الثمانية بقواعد العقوبة N1–N4 حتميًا، ورفض أي نص يتجاوز سعة الإصدار 10.
  - إخراج `<svg>` حتمي بمنطقة هادئة `4` وحدات (`quiet zone`)، دون أي مكتبة خارجية ودون أي أسرار.
- **متجهات الاختبار الإلزامية (`vectors.json`):**
  1. مثال الترميز القياسي في ملحق ISO/IEC 18004.
  2. كلمات تصحيح Reed-Solomon القياسية لـ `"HELLO WORLD"` (1-Q).
  3. جدول بتات معلومات الصيغة (`Format Info BCH 15,5`) ومعلومات الإصدار (`Version Info BCH 18,6`).
  4. اختبارات الحتمية والسعة الحدية ورفض ما فوق الإصدار 10.
- **التكامل مع الماسح:** استخدام `scanQrOnce` القائم في `apps/miniapp/src/tg/index.ts` داخل شاشتي الشبكة مع إخفائه أو تعطيله بأمان إذا لم يدعم العميل المسح.

---

## 5. الهجرات الثلاث المعتمدة في PR 2 (`Specs/03` — الخطة B المثبتة)

1. **`…_wr_62_rotate_wasla_qr_token.sql` (`-- migration-phase: expand`):**
   - دالة `rotate_wasla_qr_token(p_user_id uuid)` بـ `security definer` و`set search_path` و`revoke all from public, anon, authenticated` و`grant execute to service_role` مع عبارة استرجاع.
   - تحديث ذرّي واحد يرفع `qr_token_version` ويسجّل `qr_rotated_at = now()` ويعيد الصف المحدّث.
2. **`…_wr_62_tombstones_city_restrict_swap.sql` (`-- migration-phase: contract`):**
   - **ترويسة توثيقية إلزامية:** تشرح لماذا يسبق طور `contract` طور `validate` (أثبتت تجربة PostgreSQL 17 أن تعايش `CASCADE` مع `RESTRICT` يسمح لـ `CASCADE` بحذف صفوف `wasla_code_tombstones` قبل تحقق `RESTRICT`).
   - داخل معاملة واحدة (`transactional: true`) وقابلة للتطبيق مرتين (`idempotent`):
     - إضافة القيد `wasla_code_tombstones_city_id_restrict_fkey FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT NOT VALID` بحارس `pg_constraint`.
     - `ALTER TABLE wasla_code_tombstones DROP CONSTRAINT IF EXISTS wasla_code_tombstones_city_id_fkey`.
   - مع عبارة استرجاع متوافقة مع `check-migration-safety`.
3. **`…_wr_62_tombstones_city_restrict_validate.sql` (`-- migration-phase: validate`):**
   - `ALTER TABLE wasla_code_tombstones VALIDATE CONSTRAINT wasla_code_tombstones_city_id_restrict_fkey`.

**التحقق الإلزامي على PostgreSQL:**
- اختبار تكامل يثبت رفض حذف مدينة لها سجل tombstone بالرمز `23503`، وبقاء الصف، وعالمية منع إعادة استخدام `code_hash` بين مدينة A ومدينة B: **(أ) بعد ملف التبديل الذرّي**، **(ب) بعد ملف `validate`**، **(ج) بعد تطبيق الملفين مرتين**.
- التحقق من استمرار RLS و`REVOKE ALL`، وتوافق `erasure-policy.ts` (`reference`), `retention-policy.ts` (`lifecycleBound`), `wasla-migration-matrix.ts`, و`check-schema-contract` (تحديث اللقطة إن التقط فعل المفتاح الأجنبي).

---

## 6. خريطة الملفات والاختبارات المعتمدة في PR 2 (`WR-62`)

### 6.1 الملفات حسب الطبقة

| الطبقة | ملفات تُنشأ | ملفات تُعدَّل |
|---|---|---|
| **قاعدة البيانات** | 3 migrations (القسم 5) | لقطة `schema-contract` إن تغيّرت |
| **shared** | `packages/shared/qr/{encoder,reed-solomon,svg}.ts` و`vectors.json` | `packages/shared/i18n/miniapp/{ar,en,ur}.json` |
| **application** | `packages/application/identity/wasla-card.ts` و`resolve-network-contact.ts` | `packages/application/identity/ports.ts` |
| **infrastructure** | `packages/infrastructure/identity/wasla-card-adapters.ts` | — |
| **gateway** | `apps/gateway/src/routes/wasla-card.ts` و`network-resolve.ts` | `apps/gateway/src/index.ts`، `apps/gateway/src/rate-limit/policy.ts`، `render.yaml` |
| **miniapp** | `surfaces/shared/network/MyWaslaCard.tsx`، `surfaces/rider/network/NetworkRootScreen.tsx`، `surfaces/driver/network/DriverNetworkScreen.tsx`، `styles/wasla-network/network.css` (ومساعدات API/contract الخاصة بالشبكة) | `vite.config.ts`، `shell/root-tabs.ts`، `shell/ScreenFrame.tsx`، `surfaces/rider/{RiderRoot.tsx,entry-view.ts,account/AccountScreen.tsx}`، `surfaces/driver/{DriverRoot.tsx,driver-flow.ts}` (+ اختصار `account` للسائق)، `styles/wasla-network/wasla-network-css.test.ts` |
| **الحواجز والاختبارات** | اختبارات وحدة وتكامل (`qr`, `wasla-card`, `resolve` + `No Block Oracle`, `tombstones restrict` الخطة B, `entry-view/driver-flow`, فحص بصري 360/390) | `scripts/lib/css-class-coverage.ts`، والاختبارات الثلاثة المعتمدة في 6.2، واختياريًا مراقبة `wasla_identities` في `ride-soak.test.ts` |
| **الحوكمة والوثائق** | `docs/adr/0325-*.md`، `docs/work-packets/wr-62-*.json`، وثيقة الدليل البصري في `docs/evidence/ui/` | ملاحق `ADR 0234` و`ADR 0322` و`ADR 0323`، إضافة صف `WR-62` في `STATUS.md` («نُفذ في الشيفرة»)، تحديث `ROADMAP.md` و`docs/SYSTEM_STATE.md` |

### 6.2 الاختبارات القائمة الثلاثة المُصرَّح بتحديث توقعاتها (قرار 7)
1. `apps/miniapp/src/surfaces/driver/guide/wr-46-driver-guides.test.tsx`: تحديث توقعات `ROOT_TABS.driver` و`app-frame__tab--earn` و`initialDriverFlow({ kind: "referrals" })` لتعكس الخيار A، مع **إبقاء** اختبار جولة «اربح معنا» (`earnTourSteps` و`earn-link-*`) داخل «شبكتي».
2. `driver-canonical-map.test.tsx`: تحديث موضع `<ReferralsScreen` من `earn` إلى `network`.
3. `apps/miniapp/src/styles/wasla-network/wasla-network-css.test.ts`: استبدال المنع الكلي للاستيراد بقيد ضيق يسمح بالاستيراد من وحدات سطح الشبكة المؤجلة فقط، مع إبقاء منع أي `wn-*` أو `--wn-` في `global.css` و`main.tsx`.

*(يُمنع حذف أي فحص أو إضعاف assertions في هذه الملفات أو غيرها).*

---

## 7. مواصفات الشاشات (`Screens/01, 02, 03, 09` في PR 2 — وما هو مغلق أو مؤجّل)

تُغلَّف كل شاشة شبكة داخل `<section data-wasla-network className="wn-shell">` مع أهداف لمس لا تقل عن `44px` ودعم كامل لـ `RTL/LTR`.

### 7.1 `Screen 01` — بطاقة هويتي (`MyWaslaCard.tsx` — مشترك للراكب والسائق)
- **العناصر:** عنوان البطاقة + رقم الإصدار/تاريخ آخر تدوير عند وجوده، لوح QR (`wn-qr-plate` يعرض `<svg>` الناتج من `packages/shared/qr/svg.ts`)، صندوق الرمز النصي (`wn-code-box` بخط أحادي العرض واتجاه `dir="ltr"` معزول)، زر **نسخ الرمز** مع تأكيد واضح، وزر **تدوير رمز QR** بتأكيد صريح («التدوير يُبطل رمز QR القديم فورًا؛ رمزك النصي لا يتغير») قبل استدعاء `POST /v1/me/wasla-card/rotate`.
- **الحالات الحدية:**
  - `503 WASLA_QR_UNAVAILABLE`: إخفاء لوح QR وعرض رسالة واضحة بتعذر توفر بطاقة QR حاليًا دون عرض QR فارغ أو وهمي.
  - `429`: رسالة مهذبة بتجاوز حد التدوير الساعي.
  - التحميل (حالة انتظار خفيفة) + خطأ الشبكة مع زر إعادة المحاولة.

### 7.2 `Screen 02` — شبكتي للراكب (`NetworkRootScreen.tsx` — نسخة PR 2)
- **المكونات الرأسية فقط:**
  1. `<MyWaslaCard />`.
  2. **التحقق من هوية (`Resolve`):** حقل إدخال نصي لـ `Wasla ID` + زر «بحث» + زر **«مسح QR»** مرتبط بـ `scanQrOnce` (مخفي/معطّل بأمان عند عدم دعم العميل).
     - نتيجة `found: true`: بطاقة معاينة مقروءة فقط تعرض **(الاسم الأول · شارة الدور · حالة التوثيق · المدينة)** بلا أزرار إضافة دائرة أو تزكية.
     - نتيجة `found: false`: رسالة محايدة موحدة («لم يُعثر على حساب بهذا الرمز») التزامًا بـ `No Block Oracle`.
     - نتيجة `503` عند مسح QR: رسالة توضّح عدم توفر تحقق QR حاليًا وإمكانية البحث بالرمز النصي.
  3. **المفضّلون (`FavoritesScreen`):** عرض القائمة القائمة من `WR-55` كما هي مع فتح المحادثة المباشرة دون ترحيل بيانات.
- **ممنوع في PR 2:** الدوائر، الطلبات المعلقة، مستويات العلاقات الـ6، وأزرار التزكية.

### 7.3 `Screen 03` — شبكتي للسائق (`DriverNetworkScreen.tsx` — نسخة PR 2)
- **المكونات الرأسية فقط:**
  1. `<MyWaslaCard />`.
  2. **التحقق من هوية (`Resolve`):** نفس حقل البحث النصي + زر «مسح QR» (`scanQrOnce`) + بطاقة المعاينة المقروءة فقط.
  3. **قسم «اربح معنا» (`ReferralsScreen`):** يحتضن شاشة الإحالات القائمة كاملةً مع أهداف جولة الإرشاد `earn-link-*` والتفاف النص الأردي وعدم إعادة `?startapp=`.
  4. **عملائي (`ClientsScreen`):** عرض قائمة عملاء السائق القائمة كما هي مع المحادثة المباشرة ودون ترحيل بيانات.
- **التوجيه العميق:** `referrals` يفتح القسم 3؛ `clients` و`direct` يفتحان القسم 4 / الغرفة المباشرة.

### 7.4 `Screen 09` — تحديثات «حسابي» (`AccountScreen.tsx` للراكب والسائق)
- **للراكب (`rider/account/AccountScreen.tsx`):**
  1. بطاقة **«الدعم والمفقودات»** كأول بطاقة في أعلى الشاشة تفتح `SupportScreen` فوق «حسابي».
  2. صف اختصار بسيط يوجّه إلى «المفضّلون» داخل تبويب «شبكتي» (تنقل فقط بلا تكرار).
- **للسائق (`driver/account`):**
  1. إبقاء «حصيلتي»/الأرباح في «حسابي» كما هي.
  2. صف اختصار بسيط يوجّه إلى «عملائي» داخل تبويب «شبكتي» (تنقل فقط بلا تكرار).

### 7.5 الشاشات خارج نطاق PR 2 (للمرجعية فقط — لا تُنفَّذ هنا)
- **`Screen 08` (`08-driver-mission-fixes`):** **`[مُغلقة ومُدمجة في PR 1]`** — لا تُعاد مراجعتها أو تعديلها.
- **`Screen 04` (`04-person-trust-profile`) و`Screen 05` (`05-circle-detail`):** مؤجّلتان لـ **PR 3**.
- **`Screen 06` (`06-quote-circle-first`):** مؤجّلة لـ **PR 4**.
- **`Screen 07` (`07-routine-circle-daily`):** مؤجّلة للمرحلة **1B**.

---

## 8. معايير القبول، حواجز CI، وشكل تقرير تسليم Draft PR 2

### 8.1 قائمة الحواجز والاختبارات الإلزامية قبل رفع التقرير
1. **`bun run ci` محليًا (EXIT=0)** شاملاً: `check-css-class-coverage`, `check-performance-budget`, `measure-first-paint`, `check-rate-limit-coverage`, `check-env-drift`, `check-migration-safety`, `check-migrations`, `check-schema-contract`, `check-secret-logging`, `check-sos-intake-isolation`, `check-execution-roadmap`, `check-state-sync`.
2. **اختبارات الوحدة والتكامل الجديدة:**
   - متجهات QR (ISO/IEC 18004 + Reed-Solomon + BCH + الحتمية + الرفض فوق الإصدار 10).
   - تزامن `rotate_wasla_qr_token` ورفض الإصدار القديم بعد التدوير.
   - الخطة B على PostgreSQL (`23503` وبقاء `tombstones` وعالمية `code_hash` بعد `swap`، بعد `validate`، وبعد التكرار).
   - `No Block Oracle`: تطابق بايت-لبايت للحالات الـ7 وثبات عدد استعلامات القاعدة.
   - سلوك `503` لعمليات QR وبقاء البحث بـ `wasla_code` عاملًا عند غياب السر.
   - تحويل الروابط القديمة (`support`, `referrals`, `favorites`, `clients`, `direct`).
3. **الفحص البصري في المتصفح الآلي (`360px` و`390px` × `ar / en / ur`):** إثبات عدم اقتطاع أي تبويب من التبويبات الـ4، وحفظ الدليل في `docs/evidence/ui/WR-62-*.md` مع تصريح صريح بأنها نتائج متصفح آلي وليست Telegram WebView حقيقيًا، وتنظيف أي أداة فحص خارج شجرة المستودع.
4. **أداء وبناء أول رسم + `ride-soak`:** إثبات بقاء `index.html = 31.00 KB` مضغوطًا وبلا `--wn-`، وبقاء `BLOCKS_TOUCHED_BUDGET = 11150` و`ROWS_SCANNED_BUDGET = 10500` بلا تغيير وبصفر قراءات إضافية على المسار العادي.
5. **فحوص GitHub Actions الأربعة خضراء على الرأس النهائي نفسه:**
   - `CI (push)`
   - `CI (pull_request)`
   - `Execution roadmap (pull_request)` — *(تذكير: لا يُذكر في العنوان أو الوصف أو الـ commits أي رقم بند غير `WR-62`)*
   - `Roadmap freshness (push)`

### 8.2 التقرير النهائي المطلوب بعد فتح Draft PR 2
بعد نجاح التشغيلات الأربعة، توقّف وارفع تقريرًا موثّقًا يتضمن:
1. اسم الفرع، رابط `Draft PR 2`، والـ `Head SHA` النهائي، وتأكيد بقاءه `Draft` وغير مدموج ونظافة `git status`.
2. قائمة الملفات الجديدة والمعدّلة مصنّفة حسب الطبقة مع سبب كل تعديل.
3. نتائج اختبارات: الخطة B على PostgreSQL (المراحل الثلاث)، تزامن التدوير، `No Block Oracle` (الحالات السبع)، متجهات QR، والروابط القديمة.
4. نتائج قياس بناء أول رسم (`index.html` و`wasla-network-*.css` وCSP)، ونتيجة `ride-soak`، وملخص الدليل البصري على `360px/390px` باللغات الثلاث.
5. نتيجة `bun run ci` محليًا، وروابط ونتائج تشغيلات GitHub Actions الأربعة على الـ SHA النهائي نفسه.
6. الحدود المفتوحة المعلنة (بما فيها غياب اختبار Telegram WebView الحقيقي، وتأجيل `.guide__jump--down`، وتأجيل ملحق `ADR 0324` لـ PR وثائقي مستقل، والتحقق اليدوي بكاميرا QR)، وتأكيد عدم حدوث دمج أو هجرة إنتاجية أو نشر أو تغيير أسرار أو لمس لـ `wasla-core` أو `wasla-market`.