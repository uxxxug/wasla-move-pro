# واجهات النظام (API)

> **الحالة: مُطابِق للواقع.** حُرِّر بعد استخراج المسارات من الكود ودوال القاعدة
> من قاعدة حيّة، لا من نيّة تصميم. النسخة السابقة كانت «هيكلاً مخطَّطاً» وذكرت
> ثلاث دوال لا وجود لها (`claim_delivery`, `renew_subscription`, `top_up_wallet`).
>
> عند تعديل أي مسار أو دالّة، حدِّث هذا الملفّ في **نفس** الدفعة.


> **ملاحظة (2026-10-02):** هذا الملف يوثّق مسارات لوحة الإدارة والفحوص الأساسية فقط.
> مسارات الراكب والسائق (v1/me/*, v1/driver/*, v1/support/*) — 126 مساراً —
> غير موثّقة هنا بعد. لاستخراج القائمة الكاملة راجع
> `apps/gateway/src/rate-limit/policy.ts` (ROUTE_POLICY_COUNT = 126).


---

## 1) البوّابة العامّة (Gateway)

تُركَّب في `apps/gateway/src/server.ts`. **مكشوفة على الإنترنت.**

### الصحّة والجاهزية

| المسار | الطريقة | المصادقة | الغرض |
|---|---|---|---|
| `/health` | GET | لا | حيويّة العملية فقط. يجيب 200 ما دامت تستجيب |
| `/ready` | GET | لا | جاهزية للخدمة. `healthCheckPath` في `render.yaml` |

`/ready` يعيد `{ status, missingEnv, failedChecks, degradedChecks }` بثلاث حالات:

| `status` | الرمز | المعنى |
|---|---|---|
| `ready` | 200 | كل شيء سليم |
| `degraded` | **200** | تبعية **غير حرجة** ساقطة (مثل Redis). الخدمة تعمل بقدرة أقلّ |
| `not_ready` | 503 | متغيّر بيئة ناقص، أو تبعية **حرجة** ساقطة |

> ⚠️ `degraded` يجيب **200**. فمراقبةٌ تقيس رمز HTTP وحده **لن ترى تعطّل Redis**.
> مطابقة نصّ الجسم على `"status":"ready"` **إلزامية** لا اختيارية.
> التفصيل في [`render-deployment-vars.md`](./render-deployment-vars.md).

### ويبهوك تلغرام

| المسار | الطريقة |
|---|---|
| `/webhook/telegram/:bot` | POST |

`:bot` من `driver` أو `rider` حصراً؛ غيرهما **404** `UNKNOWN_BOT`.

**بوتُ الدعم (ADR 0312):** `POST /webhook/telegram/support/hook` مسارٌ مستقلٌّ بسرٍّ مستقلٍّ
(`SUPPORT_WEBHOOK_SECRET`) — سرٌّ غيرُه **401**، و**429** فوقَ الحدّ، و`{ ok: true }` فوراً ثمّ
المعالجةُ (كونسولُ الموظّفين: `/start <t|s|o|u|c>_<uuid>` · `/chats` · `/find` · `/drivers` ·
`/riders` · `/end` ونصٌّ حرٌّ يُرسَلُ إلى المستخدمِ ببوتِه). والصلاحيةُ في القاعدةِ
(`is_support_actor`: دورُ admin أو support). والمسارُ غائبٌ (404) إن لم يُضبطْ.

**بوتُ الشركاء (WR-46 · ADR 0309):** `POST /webhook/telegram/partners/hook` مسارٌ مستقلٌّ
بسرٍّ مستقلٍّ (`PARTNERS_WEBHOOK_SECRET`)، فسرُّ البوتَينِ عليه **401**. والردُّ نداءُ
`sendMessage` في جسمِ الإقرار (`/start` · `/help` · `/partner`) بزرِّ `web_app` إلى `/partner`،
أو `{ ok: true }` لما سواها، و`{ ok: true, duplicate: true }` لتكرارِ `update_id`، و**429** فوقَ الحدّ.
والمسارُ غائبٌ (404) إن لم يُضبطِ الرمزُ والسرّ.
ومنذُ WR-47 (ADR 0310): `/start partner-<ig|fb|tt|tg|wa|xx>[-<حملة>]` يفتحُ اللوحةَ بـ`?src=&cmp=`
ويُعَدُّ `bot_start`. و`POST /v1/partner/campaign-event` `{stage, src, cmp}` عامٌّ محدودٌ (30/دقيقة):
`landing_visit` · `telegram_click` · `panel_open` · `register_start` ⇒ **201**، وغيرُها **400**، و**202** بلا مخزن.
ومنذُ WR-48 (ADR 0311): `/start partner_<CODE>` دعوةُ مسوّقٍ لمسوّق — يُسجِّلُ الويبهوكُ زيارةً بـ`from.id`
(`referral_visits.target = 'marketer'`) ويفتحُ اللوحةَ بـ`?inv=<CODE>`. و`POST /v1/partner/register` يقبلُ
`inviteCode` اختياريّاً (يُسجَّلُ بهويّةِ الجلسةِ لا الجسم) ويُعيدُ `recruited`. و`GET /v1/referral/panel/recruits`
(جلسةٌ · 401 بلا جلسة · 403 `NOT_A_MARKETER`) ⇒ `{ ok, link, code, required, reward, opened, stats, rewards, items[] }`،
وكلُّ صفٍّ: `displayName` · `partnerCode` · `qualifiedDrivers` · `qualifiedCustomers` · `qualifiedTotal` · `required` ·
`progress` · `recruitActive` · `rewardStatus` · `joinedAt` — بلا هاتفٍ ولا تيليجرامَ ولا مبالغ. والإدارة:
`POST /admin/referrals/recruitment/reassign` و`POST /admin/referrals/marketers/:id/status` (CSRF · سببٌ إلزاميّ).

**المصادقة:** ترويسة `x-telegram-bot-api-secret-token` تُطابَق بمقارنة زمن ثابت
مع `TELEGRAM_WEBHOOK_SECRET`.

**الردود:**

| الحالة | الرمز | الجسم |
|---|---|---|
| عولج | 200 | `{ ok: true }` |
| لم يُعرَف نوع التحديث | 200 | `{ ok: false, error: "NOT_HANDLED" }` |
| سرّ خاطئ أو غائب | 401 | `{ ok: false, error: "INVALID_SECRET" }` |
| جسم ليس JSON | 400 | `{ ok: false, error: "INVALID_JSON" }` |
| التحديث ليس كائناً | 400 | `{ ok: false, error: "INVALID_UPDATE" }` |
| الجسم > 256 كِبّي | 413 | `{ ok: false, error: "PAYLOAD_TOO_LARGE" }` |
| تجاوز حدّ المعدّل | 429 | مع `Retry-After` |

**لماذا 200 لما لم يُعالَج:** تلغرام يعيد إرسال أي ردّ غير 2xx. فالردّ بخطأ على
تحديث لن نعالجه أبداً يصنع حلقة إعادة لا تنتهي.

**الحدود** (نافذة ثابتة):

| الحدّ | القيمة | يُحتسب على |
|---|---|---|
| فحص السرّ | 20 / دقيقة | عنوان المُرسِل، **بعد** فشل السرّ فقط |
| المستخدم | 30 / 10 ثوانٍ | معرّف صاحب التحديث، بعد التحقّق |

حدّ الفحص يُحتسب بعد فشل السرّ لا قبله عمداً: تحديثات تلغرام تأتي من حزمة عناوين
ضيّقة، فحدُّ العنوان قبل التحقّق كان سيخنق المنصّة نفسها لا المهاجم.

**حدّ الحجم 256 كِبّي:** يُقاس بقراءة التدفّق مقطعاً مقطعاً مع الإلغاء فور
التجاوز (`readBounded`)، لا بقراءة الجسم كاملاً ثم قياسه — وإلا لكانت الحماية
وهمية. القياس بالبايت لا بالمحارف.

### `POST /v1/session/telegram-login` — «تسجيل الدخول بتيليجرام» خارجَ تيليجرام (WR-92)

مسارٌ قبلَ المصادقةِ لعملاءَ لا يعملونَ داخلَ تيليجرام (متصفّح، تطبيقٌ أصليّ) ويستعملونَ أداةَ
[Telegram Login Widget](https://core.telegram.org/widgets/login). الجسمُ هوَ حمولةُ الأداةِ كما هيَ، كائنُ
JSON مسطَّحٌ: `id` · `first_name` · `last_name?` · `username?` · `photo_url?` · `auth_date` · `hash`.

| الفحص | الحكم |
|---|---|
| التوقيع | `hash = HMAC_SHA256(data_check_string, SHA256(bot_token))` بسلسلةِ `key=value` مرتّبةٍ أبجديًّا بفاصلِ سطرٍ وبلا `hash`؛ بوتا السائقِ والراكبِ موقِّعانِ، وبوتُ الشركاءِ خارجَه. توقيعُ `initData` (مفتاحُ `WebAppData`) **مرفوضٌ** هنا |
| الطزاجة | `auth_date` لا أقدمَ من 300 ثانية ولا أبعدَ من 60 ثانيةً في المستقبل، ويُفحَصُ بعدَ التوقيع |
| منعُ الإعادة | الحمولةُ القانونيّةُ (مفاتيحُ مرتّبة) تُستهلَكُ مرّةً واحدةً بحارسِ `SEC-17` نفسِه (`SET NX EX` على Redis)؛ فإعادةُ الحمولةِ أو إعادةُ ترتيبِ مفاتيحِها ⇒ `401` |
| الشكل | كائنٌ مسطَّحٌ بقيمٍ نصّيّةٍ أو أعدادٍ صحيحةٍ، مفاتيحُ `[a-z_]`، حتّى 16 حقلًا و4KB |

الردُّ `201` بالشكلِ نفسِه لـ`POST /v1/session/telegram` (`accessToken` · `tokenType` · `expiresAtMs` ·
`expiresInSeconds` · `telegramUserId`، ورمزُ التجديدِ إن وُصِلَت سلسلتُه، و`viewer`/`consents` المضمَّنتان)؛
والتجديدُ عبرَ `POST /v1/session/refresh`. الرفض: `400 INVALID_JSON | INVALID_BODY | INIT_DATA_MALFORMED`،
`401 INIT_DATA_REJECTED | INIT_DATA_EXPIRED`، `413 PAYLOAD_TOO_LARGE`، `503 SESSION_NOT_AVAILABLE | SESSION_NOT_CONFIGURED`،
و`429` بحدِّ 30 في الدقيقةِ لكلِّ عنوان. لا يُنشئُ حسابًا ولا يربطُ هويّةً بـCore ولا يمنحُ صلاحيّة؛ وربطُ نطاقِ
الأداةِ بالبوتِ (`/setdomain` في BotFather) إجراءُ مالكٍ خارجَ المستودع.

### `GET /v1/me` — هويّةُ الناظر (WR-60 · ADR 0322)

الحقولُ القائمةُ باقيةٌ بأسمائها ومعانيها: `role` · `status` · `languageCode`، والمحظورُ `403` كما كان.
وتُضافُ أربعةٌ بأسماءِ `snake_case` (إضافةٌ لا تبديل؛ العميلُ القديمُ يتجاهلُها):

| الحقل | النوع | المعنى |
|---|---|---|
| `identity_id` | `string \| null` | **`users.id` خلالَ المرحلة 0 وحدَها** — معرّفٌ داخليٌّ لا مرجعٌ خارجيّ، يُستبدَلُ بـ`core_identity_id` عندَ الربطِ بـwasla-core. `null` لغيرِ المسجَّل |
| `wasla_code` | `string \| null` | معرّفُ وصلةَ العامُّ `WSL-XXXX-XXXX-C` — **المرجعُ الخارجيُّ الثابت** (لا يتغيّرُ بالدورِ ولا بالربط) |
| `active_surface` | `"rider" \| "driver" \| "admin" \| null` | من `users.role` وحدَه؛ **لا من البوتِ الذي فُتحَ منه التطبيق**. `null` للدعمِ ولغيرِ المسجَّل |
| `capabilities` | `("rider" \| "driver")[]` | `rider` إن وُجدَ صفُّ `riders`، و`driver` إن كانَ صفُّ `drivers` موثَّقاً (`verified`)؛ بالترتيبِ نفسِه |

والشكلُ نفسُه في `user` من `POST /v1/session/telegram`.

### `/v1/move/*` — سوقُ Move: الاستكشافُ والعروضُ والحجزُ والتقييمُ والموارد (WR-89 · WR-90 · WR-96)

سبعةُ مساراتٍ بجلسةِ Mini App موقَّعةٍ (`Authorization: Bearer`) وحدٍّ لكلِّ مستخدم، **مُطفأةٌ افتراضيًّا**:
تُجيبُ `503 MOVE_MARKET_NOT_AVAILABLE` بعدَ المصادقةِ ما لم يكن `MOVE_MARKET_API=enabled`، ولا تُفعَّلُ
لمزوّدينَ حقيقيّينَ قبلَ إثباتِ ربطِ الهويّة. لا سعرَ ولا دفعَ فيها.

| الطريقة | المسار | الغرض |
|---|---|---|
| `GET` | `/v1/move/catalog` | مجالاتُ الخدمةِ وأنواعُها المفعَّلةُ في مدينةِ الحساب |
| `GET` | `/v1/move/explore` | العروضُ المنشورةُ في المدينةِ بمؤشّر (`domain`/`kind`/`after`/`limit` ≤ 50) |
| `GET` | `/v1/move/offerings/:offeringId` | تفصيلُ عرضٍ ونوافذُ توفّرِه وفتراتُه المشغولة (وقتٌ فقط) |
| `GET` | `/v1/move/me` | عروضُ الحسابِ وحجوزُه عميلًا والحجوزُ الواردةُ إليه مزوّدًا |
| `GET` | `/v1/move/bookings/:bookingId` | تفصيلُ حجزٍ الحسابُ طرفٌ فيه، وتقييمُه |
| `GET` | `/v1/move/resources` | مواردُ الحسابِ التشغيليّة (مركبة/سائق/معدّة/فريق) والعروضُ المربوطةُ بكلٍّ منها (WR-96) |
| `POST` | `/v1/move/commands` | أحدَ عشرَ أمرًا: إنشاءُ عرضٍ ونشرُه وتوفّرُه، والحجزُ وإعادتُه وانتقالُه وتقييمُه، وتسجيلُ موردٍ وربطُه بعرضٍ وفكُّه وتقاعدُه |

غيرُ الطرفِ يرى `404` لا `403`، والحجزانِ المتداخلانِ لا يُقبَلانِ تحتَ التزامن (`409 BOOKING_OVERLAP`)، ولا حجزانِ متداخلانِ
لموردٍ حقيقيٍّ واحدٍ عبرَ عروضٍ مختلفةٍ معَ مهلةِ تجهيزه (`409 RESOURCE_CONFLICT`، WR-96)، والطلبُ المعلَّقُ الذي بلغَ
بدايةَ وقتِه يُختَمُ `expired` فلا يُؤكَّدُ ولا يحجبُ موردَه (`409 HOLD_EXPIRED`، WR-97).
**العقدُ الكاملُ** — الأشكالُ والمفاتيحُ ورموزُ الخطأِ وحالاتُها — في
[`docs/wasla-pro/21-move-api.md`](wasla-pro/21-move-api.md)، ويُقارَنُ آليًّا بالشيفرةِ في
`tests/unit/move-api-contract.test.ts`.

### `/v1/move/identity/core-link` — ربطُ الحسابِ بهويّةِ CORE (WR-87)

جلسةُ Mini App موقَّعةٌ وحدٌّ لكلِّ مستخدم، **مُطفأةٌ افتراضيًّا** (`503 CORE_LINK_NOT_CONFIGURED` ما لم يكن
`MOVE_CORE_ACCOUNT_LINKS=enabled` ومعه `CORE_API_BASE_URL` و`CORE_API_BEARER_TOKEN`).

| الطريقة | المسار | الغرض |
|---|---|---|
| `GET` | `/v1/move/identity/core-link` | المرآةُ وحالةُ مراجعةِ CORE حيّةً إن كانَ تعارض |
| `POST` | `/v1/move/identity/core-link` | ربطٌ صريحٌ بجسمِ `{initData}` لصاحبِ الجلسة؛ `409 CORE_LINK_CONFLICT` بحالةِ المراجعة |
| `POST` | `/v1/move/identity/core-link/unlink` | فكٌّ بفعلِ صاحبِه `{reason: "account_request"}` |

رموزُ الرفضِ وحالاتُها في `CORE_LINK_STATUS` (`apps/gateway/src/routes/move-core-link.ts`)، والشرحُ في
[`docs/wasla-pro/19-identity-link.md`](wasla-pro/19-identity-link.md) §«WR-87».

---

## 2) لوحة الإدارة

تُركَّب في `apps/gateway/src/index.ts` (لا في `server.ts` — ADR 0007)، بموجّهين
منفصلين: `/admin/api` **قبل** `/admin`، وإلا التقط حارس الصفحات نداءات JSON.

**المصادقة:** كعكة `waslah_admin` (HttpOnly · SameSite=Strict · Path=/admin).
كل طلب يعيد فحص الدور والحظر. عمر الجلسة 8 ساعات.
**CSRF:** رمز = `sha256(sessionTokenHash + ":csrf")`، مطلوب في كل POST.

**الدخول:** رمز لمرّة واحدة يُرسَل عبر بوت تلغرام. صلاحيته 600 ثانية، وبحدّ
**5 رموز/ساعة** لكل مستخدم و**5 محاولات** لكل رمز.

### `/admin/api/*` — JSON

| المسار | الطريقة | الغرض |
|---|---|---|
| `/overview` | GET | ملخّص المؤشّرات |
| `/live-orders` | GET | الطلبات الجارية (`stallSeconds` لكشف العالق) |
| `/heatmap` | GET | كثافة الطلب. يتطلّب `city` وإلا 400 `CITY_REQUIRED` |
| `/cities` | GET | المدن وحالة تفعيلها |
| `/search` | GET | بحث المجموعات (فارغ ⇒ `{ groups: [] }`) |
| `/drivers` · `/ratings` · `/attendance` · `/disputes` | GET | جداول تشغيلية |
| `/settings` | GET | إعدادات المدينة |
| `/drivers/:id/verification` | POST | تغيير حالة التحقّق |
| `/users/:id/blocked` | POST | حظر/رفع حظر |
| `/settings/:cityId/:key` | POST | تعديل إعداد واحد |
| `/settings/:cityId/group-ids` | POST | معرّفات قروبات المدينة الثلاثة |

كل الردود بالشكل `{ ok: true, ... }` أو `{ ok: false, error: "<رمز>" }`.

### `/admin/*` — صفحات HTML

`/login` · `/login/code` · `/login/verify` · `/logout` · `/` (اللوحة).

ومنذُ WR-49: `GET /customers` (فلاتر `city` · `status=active|blocked` · `rating=low` · `q`) و`GET /customers/:id`
(UUID وإلّا 422، وغائبٌ 404) — قراءةٌ محضة، والحظرُ منها بـ`POST /users/:id/blocked` القائمِ مع `back`.

ومنذُ WR-50 (ADR 0312): زرُّ «فتح محادثة» في قائمتَي السائقينَ والعملاءِ وصفحتَيهما يفتحُ بوتَ الدعمِ
(`?start=u_<users.id>`)، و`POST /users/:id/message` (`csrf` · `back` داخلَ `/admin/drivers|customers/<uuid>` · `text` ≤ 4000)
يرسلُ من المتصفّحِ عبرَ بوتِ المستخدمِ ويعودُ بـ`?chat=sent|saved|<رمز>`؛ الصلاحيّةُ والتدقيقُ في دوالِّ `support_chat_*`.
كل نصّ يمرّ بـ `escapeHtml` في `apps/admin-dashboard/src/layout.ts`.

---

## 3) دوال القاعدة الذرّية

كلّها `SECURITY DEFINER` بـ `search_path` مثبَّت، وتعيد `jsonb` بالشكل
`{ ok: true, ... }` أو `{ ok: false, error: "<رمز>" }` — لا تُلقي استثناءات
للحالات المتوقَّعة. القائمة مستخرَجة من قاعدة حيّة.

### دورة الرحلة

| الدالّة | الغرض |
|---|---|
| `claim_ride(order_id, driver_id)` | أوّل قبول يفوز. `for update` على الطلب. ويرفضُ سائقاً `verification_status <> 'verified'` لحظةَ القبول بـ`OFFER_NOT_VALID` (WR-83) |
| `rider_decide_candidate(...)` | قرارُ الراكبِ في المرشَّح. مرشَّحٌ غيرُ موثَّقٍ لحظةَ القبولِ يُحرَّرُ بـ`CANDIDATE_EXPIRED` (WR-83) |
| `start_ride(order_id, driver_telegram_id)` | يرفض ما ليس `matched` أو ليس للسائق |
| `complete_ride(order_id, driver_telegram_id)` | يرفض ما ليس `in_progress`. يعيد السائق متاحاً |
| `expire_stale_offers()` | إنهاء العروض المنتهية (مهمّة دورية) |
| `escalate_order(...)` | تصعيد طلب متعثّر إلى قروب التصعيد |

### الاشتراك والتوافر

| الدالّة | الغرض |
|---|---|
| `start_trial(...)` | تجربة مجانية عند التسجيل |
| `activate_subscription(...)` | تفعيل بعد تأكيد الدفع. `for update` |
| `expire_due_subscriptions()` · `record_subscription_warning(...)` · `subscriptions_expiring_soon()` | دورة الانتهاء والتحذير (مهامّ دورية) |
| `record_attendance(...)` (`on conflict`) · `deactivate_stale_availability()` | التوافر |
| `request_provider_refund(...)` | WR-84: يفتحُ محاولةَ استردادٍ عندَ المزوّد (Tap · Moyasar) تحتَ قفلِ صفِّ الدفعة: مديرٌ في مدينتِها، دفعةٌ `active` بمرجعِ مزوّد، ولا محاولةَ حيّةً أخرى؛ مفتاحُ لا-تكرارٍ فريد، ومدقَّقٌ `provider_refund.requested`. يُستدعى من `POST /admin/payments/:id/provider-refund` (جلسةُ مسؤولٍ + CSRF) |
| `record_provider_refund_outcome(...)` | WR-84: يُسجِّلُ لقطةَ المزوّدِ المُعادَ جلبُها (لا حمولةَ الويبهوك)؛ النهائيُّ لا يتغيّر، والمبلغُ والعملةُ يُطابَقان، و`succeeded` يُطبِّقُ `refund_subscription_payment(..., 'provider_refund')` في المعاملةِ نفسِها |
| `find_provider_refunds_by_transaction(...)` · `list_open_provider_refunds(...)` | WR-84: قراءتا الويبهوكِ (`POST /webhook/payment`، فرعُ `kind = refund`: `200` بعدَ الحسم · `422 UNMATCHED_PROVIDER_REFUND` · `503`) والمُطابِقِ الدوريّ. الدليل: [`ops/payment-providers.md`](ops/payment-providers.md) |

### الدعم والنزاعات

| الدالّة | الغرض |
|---|---|
| `open_support_ticket(telegram_id, type, message, file_id, order_id)` | فتح تذكرة. **`for update`** — انظر التحذير أدناه |
| `claim_support_ticket(...)` · `resolve_support_ticket(...)` | استلام وحسم |
| `attach_support_ticket_card(...)` · `get_support_ticket_context(...)` · `is_support_actor(...)` | مساندة |

> **`support_ticket_type` = `subscription` \| `ride_dispute` فقط.**
> **التهدئة 300 ثانية** لكل مستخدم (`support_ticket_cooldown_seconds`).
> القفل `for update` أُضيف في هجرة `20260810170000` لسدّ سباق TOCTOU مُثبَت.
> **لا تُزِله**: بلا القفل تفتح الطلبات المتوازية تذاكر متعدّدة (رُصد 4 حيث الحدّ 1).

### التقييم والسمعة

`submit_rating(order_id, rater_telegram_id, stars, comment)` (قيد فريد +
`unique_violation`) · `flag_rating(...)` · `recompute_rating_averages()` ·
`get_reputation_summary(...)`.

### غير المشتركين

`open_unsubscribed_cycle` · `register_unsubscribed_claim` ·
`advance_unsubscribed_negotiation` · `settle_unsubscribed_negotiation` ·
`close_unsubscribed_negotiation`.

### الإدارة والهوية

| الدالّة | ملاحظة |
|---|---|
| `issue_admin_login_code(...)` | **`for update`** — أُضيف في هجرة `20260810160000` لسدّ سباق مُثبَت. لا تُزِله |
| `consume_admin_login_code(...)` · `open_admin_session` · `touch_admin_session` · `close_admin_session` | الجلسات |
| `admin_set_driver_verification` · `admin_set_user_blocked` · `admin_update_setting` · `admin_update_city_group_ids` | إجراءات اللوحة |
| `grant_bootstrap_admin(...)` | يرقّي `BOOTSTRAP_ADMIN_TELEGRAM_ID` عند أوّل تسجيل |
| `assign_wasla_identity(user_id)` | WR-60: يُسنِدُ معرّفَ وصلةَ (متساوي القوى)، يُعيدُ عندَ تصادمِ `UNIQUE` حتّى 8 محاولاتٍ ثمَّ `WASLA_CODE_EXHAUSTED`. يُشغِّلُه `users_assign_wasla_identity` بعدَ كلِّ إدراج |
| `generate_wasla_code()` · `wasla_code_from_bytes(bytea)` · `wasla_code_check_char(text)` · `wasla_code_alphabet()` | WR-60: توليدٌ من `gen_random_bytes(5)` وترميزُ Crockford Base32 وحرفُ تحقّقِ Luhn mod 32 — مطابقةٌ لـ`packages/domain/identity/wasla-code.ts` بمتّجهاتٍ مشتركة |

### الإعدادات واللغة والقياس

`get_setting_number` · `get_user_language` · `set_user_language` ·
`get_order_languages` · `record_agent_outcome` (`on conflict`) · `set_updated_at`.

---

## 4) ما ليس موجوداً

لا `claim_delivery` ولا `renew_subscription` ولا `top_up_wallet` — كانت في
النسخة السابقة من هذا الملفّ ولم تُنفَّذ قطّ. لا محفظة ولا دفع داخل المنصّة:
الدفع خارجها، والتفعيل يدوي عبر لوحة الإدارة أو زرّ قروب الدعم.

**PostgREST مُغلَق:** لا وصول مباشر إلى الجداول من الخارج
(هجرتا `20260809000000` و`20260809001000`). كل تعامل عبر البوّابة أو الدوال أعلاه.
