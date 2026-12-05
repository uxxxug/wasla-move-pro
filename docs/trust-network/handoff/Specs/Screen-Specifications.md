# مواصفات الشاشات التنفيذية والتنقل — المرحلة 1A + 1B (v2.3.0 · متزامنة مع `main @ 4b029627`)

## 1. قرار التنقل المعتمد — الخيار A (`ADR 0234` + `ADR 0325`)
- **الراكب (`ROOT_TABS.rider`):** `["home", "rides", "network", "account"]`
  - **تسميات تبويب الشبكة المعتمدة (`Decision #4`):** **`شبكتي`** (`ar`) · **`Network`** (`en`) · **`نیٹ ورک`** (`ur`).
  - **الدعم والمفقودات:** يُنقل كبطاقة أولى بارزة في أعلى `rider/account/AccountScreen.tsx` تفتح `SupportScreen` فوق «حسابي».
  - **روابط البوت والإشعارات القديمة:** يبقى الهدف `support` في قاموس الأهداف (`packages/shared/miniapp-link` و`rider/entry-view.ts`) ويُحوّل إلى `push(at("account"), support)` حتى لا ينكسر أي رابط قائم.
  - **زر «مساعدة» في الرؤوس (`Decision #2`):** غير موجود في `main`، **ولا يُضاف** في `PR 2`؛ يُكتفى ببطاقة الدعم أعلى «حسابي» وبزر «طلب المساعدة» القائم داخل `ActiveRideScreen.tsx`.
  - **المفضّلون (`Decision #3`):** تنتقل `FavoritesScreen` لتُعرض داخل تبويب «شبكتي» كوجهة أساسية (مع توجيه الهدفين القديمين `favorites` و`direct` إلى «شبكتي» دون ترحيل بيانات `WR-55` ودون كسر المحادثة المباشرة)، مع إبقاء صف اختصار بسيط في «حسابي» يوجّه إلى موضعها في «شبكتي» دون تكرار الشاشات أو البيانات.
- **السائق (`ROOT_TABS.driver`):** `["offers", "job", "network", "account"]`
  - **تسميات تبويب الشبكة المعتمدة:** **`شبكتي`** (`ar`) · **`Network`** (`en`) · **`نیٹ ورک`** (`ur`) — ما يُغلق تلقائيًا اقتطاع تبويب الأردية السابق («ہمارے ساتھ…») من الشريط السفلي، مع فرض الالتفاف (`wrap`) لا القص لعنوان «اربح معنا» الأردي داخل الشاشة.
  - **«اربح معنا» والأرباح:** يُدمج `ReferralsScreen` («اربح معنا») داخل تبويب «شبكتي» (مع توجيه الهدف القديم `referrals` إليه، ودون إعادة رابط `?startapp=` للعملاء)، وتبقى «حصيلتي»/الأرباح في «حسابي».
  - **العملاء (`Decision #3`):** تنتقل `ClientsScreen` لتُعرض داخل تبويب «شبكتي» كوجهة أساسية (مع توجيه `clients` و`direct` إليها) مع إبقاء صف اختصار بسيط في «حسابي» يوجّه إليها.
  - **`TAB_ACCENTS` (`ScreenFrame.tsx:189`):** يُزال التمييز اللوني الخاص بـ `earn` **ولا يُنقل** إلى `network`.
- **التحقق البصري الإلزامي في `PR 2`:** قياس الشريط السفلي بأربعة تبويبات على عرضي `360px` و`390px` باللغات الثلاث (`ar` / `en` / `ur`) في متصفح حقيقي (مع التمييز الصريح أنه متصفح آلي لا `Telegram WebView` حقيقيًا).

---

## 2. خريطة الشاشات التسع حسب المراحل وطلبات الدمج

| الكود | الملف في الحزمة | المرحلة / PR | الحالة الفعلية | الموطن المستهدف في `apps/miniapp/src/` | ما يُنفّذ فعليًا في `PR 2` مقابل المؤجّل |
|---|---|---|---|---|---|
| `N-01` | `01-my-wasla-card.html` | `1A` — **PR 2 (`WR-62`)** | **معتمد للتنفيذ الآن** | `surfaces/shared/network/MyWaslaCard.tsx` | بطاقة الهوية (`WSL-7421-K9M3-E` / `WSL-3089-M4V2-8`)، توليد QR عبر `packages/shared/qr/` (SVG)، النسخ، التدوير بتأكيد (`POST /v1/me/wasla-card/rotate`)، وحالة `503 WASLA_QR_UNAVAILABLE` عند غياب السر. |
| `N-02R` | `02-network-root-rider.html` | `1A` — **PR 2** (+ `PR 3`) | **معتمد لـ `PR 2`** | `surfaces/rider/network/NetworkRootScreen.tsx` | **في `PR 2`:** البطاقة المصغّرة + حقل البحث بـ `Wasla ID` + زر مسح QR (`scanQrOnce`) + معاينة نتيجة `POST /v1/network/resolve` (`No Block Oracle`) + `FavoritesScreen` القائمة بلا ترحيل. **مؤجّل لـ `PR 3`:** طلبات التواصل المعلّقة، الدوائر، وإضافة/حفظ الجهات. |
| `N-02D` | `03-network-root-driver.html` | `1A` — **PR 2** (+ `PR 3`) | **معتمد لـ `PR 2`** | `surfaces/driver/network/DriverNetworkScreen.tsx` | **في `PR 2`:** بطاقة الكابتن + حقل البحث وزر مسح QR (`scanQrOnce`) + `ClientsScreen` القائمة + قسم «اربح معنا» (`ReferralsScreen`). **مؤجّل لـ `PR 3`:** الدوائر ودعواتها. |
| `N-03` | `04-person-trust-profile.html` | `1A` — **PR 3** | مؤجّل لما بعد `PR 2` | `surfaces/shared/network/PersonTrustProfileSheet.tsx` | طبقات الثقة الـ3 المنفصلة، مستويات العلاقة الـ6، التزكية بموافقة مزدوجة (`Opt-in`)، التقييد والحظر، والفشل المغلق. |
| `N-04` | `05-circle-detail.html` | `1A` — **PR 3** | مؤجّل لما بعد `PR 2` | `surfaces/shared/network/CircleDetailScreen.tsx` | إدارة أعضاء الدائرة، سياسة الإشعارات المستقلة، وسجل الموافقات الإلحاقي (`circle_consent_log`). |
| `M-01` | `06-quote-circle-first.html` | `1A` — **PR 4** | مؤجّل لما بعد `PR 3` | تعديل في `surfaces/rider/quote/QuoteScreen.tsx` | صف اختياري «اطلب من دائرتي أولًا» بمهلة ثابتة `20` ثانية (جولة `0`) وصفر قراءات إضافية على المسار العادي في `ride-soak`. |
| `R-01` | `07-routine-circle-daily.html` | **`1B`** | خارج `1A` بالكامل | `surfaces/shared/network/routine/RoutineCircleScreen.tsx` | الروتين اليومي (`حاضر/معتذر`)، التابع المُدار (`managed_dependent`)، تأكيد السائق، و`trip_status_viewer`. |
| `FX-01` | `08-driver-mission-fixes.html` | `1A` — **PR 1 (`WR-61`)** | **مُدمَج في `main` (`4b029627`)** | `surfaces/driver/job/JobScreen.tsx` + `single-flight.ts` + `LocationBroadcast.tsx` | أُنجز وأُغلق: `single-flight`، تزامن البث، توست المحادثة الثابت (4ث)، تأكيد `SOS` بخطوتين (`ADR 0324`)، وحاشية `ScreenFrame`. لا يُعاد تعديله في `PR 2`. |
| `FX-02` | `09-rider-account-option-a.html` | `1A` — **PR 2** (+ `PR 3`) | **معتمد لـ `PR 2`** | تعديل `surfaces/rider/account/AccountScreen.tsx` | **في `PR 2`:** بطاقة «الدعم والمفقودات» أولًا (بلا زر «مساعدة» في الرأس) + صف اختصار المفضّلة نحو «شبكتي» + مدخل بطاقتي. **في `PR 3`:** توسعة التصدير والحذف للعلاقات والدوائر والتزكيات. |
