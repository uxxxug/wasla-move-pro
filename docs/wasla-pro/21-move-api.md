# 21 — عقدُ واجهةِ سوقِ Move عبرَ HTTP (WR-89 · WR-90 · WR-96)

> **الحالة:** مبنيٌّ ومختبَرٌ على PostgreSQL حقيقيٍّ، **ومُطفأٌ افتراضيًّا**. لا يُفتَحُ لمزوّدينَ
> حقيقيّينَ قبلَ إثباتِ ربطِ الهويّةِ (`P-1.7`، وثيقةُ السوقِ §8). لا سعرَ ولا رسومَ ولا دفعَ في
> هذا العقد (التوجيهُ §2.1).

هذه الوثيقةُ مصدرُ العقدِ للعميل. وجدولُ المسارات وجدولُ رموزِ الخطأِ أدناه **يُقارَنانِ آليًّا**
بالشيفرةِ في `tests/unit/move-api-contract.test.ts`: مسارٌ أو رمزٌ في أحدِهما دونَ الآخرِ يُسقِطُ CI.

## التشغيل

| المتغيّر | القيمة | الأثر |
| --- | --- | --- |
| `MOVE_MARKET_API` | `enabled` | يُحقَنُ مخزنُ PostgreSQL فتعملُ المسارات. |
| `MOVE_MARKET_API` | أيُّ قيمةٍ أخرى أو غائب | تبقى المساراتُ مركَّبةً وتُجيبُ `503 MOVE_MARKET_NOT_AVAILABLE` **بعدَ** المصادقةِ والحدّ. |

ترتيبُ كلِّ طلب: المصادقةُ (`401`/`403`/`404`/`503`) ← حدُّ المستخدم (`429` معَ `Retry-After`) ←
وجودُ المخزن (`503`) ← الجسمُ أو الاستعلام (`413`/`400`) ← القاعدة. فلا يُقرأُ جسمٌ قبلَ الجلسة.

المصادقة: `Authorization: Bearer <جلسة Mini App موقَّعة منّا>`. والحسابُ المحذوفُ أو المحظورُ
لا يُعامَلُ طرفًا (`move_actor`).

## المسارات

| الطريقة | المسار | الحدُّ في الساعة | الجواب (`ok: true` +) |
| --- | --- | --- | --- |
| `GET` | `/v1/move/catalog` | 120 | `domains[]` و`kinds[]` لمدينةِ الحساب |
| `GET` | `/v1/move/explore` | 240 | `items[]` — عروضٌ منشورةٌ في مدينةِ الحساب |
| `GET` | `/v1/move/offerings/:offeringId` | 240 | `offering` و`availability[]` و`busy[]` |
| `GET` | `/v1/move/me` | 120 | `offerings[]` و`bookings[]` و`incoming[]` |
| `GET` | `/v1/move/bookings/:bookingId` | 240 | `booking` و`offering` و`rating` |
| `GET` | `/v1/move/resources` | 120 | `resources[]` — مواردُ الحسابِ ومعَ كلٍّ `offering_ids[]` |
| `POST` | `/v1/move/commands` | 60 | بحسبِ الأمر (أدناه) |

### الاستكشاف

`GET /v1/move/explore?domain=<code>&kind=<code>&after=<offeringId>&limit=<1..50>` — كلُّها اختياريّة؛
`limit` افتراضُه 20 وأقصاه 50، و`after` مؤشّرُ الصفحةِ التالية (معرّفُ آخرِ عنصر). قيمةٌ غيرُ
قانونيّةٍ ⇒ `400 INVALID_QUERY`. والاستكشافُ مفتوحٌ لكلِّ حسابٍ في المدينة (§5.4).

### الأشكال

- **العرض** (`offering`): `id` و`kind_code` و`domain_code` و`label_ar` و`attributes` و`status`
  (`draft`/`published`/`paused`/`archived`) و`bookable` و`created_at` و`updated_at`، ومعه في التفصيلِ
  `mine`. **لا يُعادُ** `provider_ref` ولا `resource_ref` ولا هويّةُ المزوّد.
- **الحجز** (`booking`): `id` و`offering_id` و`rebooked_from` و`starts_at` و`ends_at` و`status`
  و`created_at` و`updated_at` و`completed_at` و`role` (`customer`/`provider`). **لا يُعادُ**
  مفتاحُ اللا-تكرار ولا `resource_ref`.
- **التقييم** (`rating`): الدرجةُ ونافذةُ التعديل، بلا `rater_ref` ولا `city_id`؛ أو `null`.
- `availability[]` و`busy[]`: `{ starts_at, ends_at }` فقط — الفترةُ المشغولةُ وقتٌ لا مَن حجزَها.
- **المورد** (`resource`، WR-96): `id` و`kind` (`vehicle`/`driver`/`equipment`/`team`) و`subject_ref`
  (المرجعُ الثابت: لوحةٌ أو رقمٌ تسلسليٌّ أو معرّفُ سائق) و`turnaround_minutes` (0..1440) و`status`
  (`active`/`retired`) و`created_at`. لا يراه إلّا مالكُه.
- القوائمُ في `/v1/move/me` وفي التفصيلِ محدودةٌ بمئةِ عنصر.

### الأوامر — `POST /v1/move/commands`

جسمٌ JSON واحد، أقصاه 4096 بايت (`413 PAYLOAD_TOO_LARGE`)، **بمفاتيحَ مطابقةٍ تمامًا** (مفتاحٌ زائدٌ أو
ناقصٌ ⇒ `400 INVALID_BODY`). الأوقاتُ ISO-8601 بمنطقةٍ زمنيّةٍ صريحة؛ و`idempotencyKey` من
`[A-Za-z0-9_-]` بطولِ 16..128 يولّدُه العميلُ عشوائيًّا.

| `type` | المفاتيح | مَن يملكُه | الجواب |
| --- | --- | --- | --- |
| `create_offering` | `kindCode`, `attributes` (≤ 20 سمة) | أيُّ حساب (يصيرُ مزوّدَ العرض) | `offering` |
| `set_offering_status` | `offeringId`, `to` ∈ `published`/`paused`/`archived` | المزوّد | `offering` |
| `add_availability` | `offeringId`, `startsAt`, `endsAt` | المزوّد | `window` |
| `book_offering` | `offeringId`, `startsAt`, `endsAt`, `idempotencyKey` | غيرُ المزوّد، في المدينةِ نفسِها | `created`, `booking` |
| `reschedule_booking` | `bookingId`, `startsAt`, `endsAt`, `idempotencyKey` | العميل | `created`, `booking`, `previous` |
| `transition_booking` | `bookingId`, `to` ∈ `confirmed`/`rejected`/`cancelled`/`completed` | المزوّد؛ والعميلُ `cancelled` وحدَه | `changed`, `booking` |
| `rate_booking` | `bookingId`, `score` (عددٌ صحيحٌ 1..5) | العميل، بعدَ الإكمالِ وداخلَ النافذة | `created`, `changed`, `rating` |
| `register_resource` | `kind`, `subjectRef` (`[A-Za-z0-9:_-]` ≤ 120، لا يبدأُ بـ`erased:`), `turnaroundMinutes` | أيُّ حساب (يصيرُ مالكَ المورد) | `created`, `resource` |
| `link_resource` | `offeringId`, `resourceId` | مزوّدُ العرضِ ومالكُ المورد | `changed`, `resource`, `offering_id` |
| `unlink_resource` | `offeringId`, `resourceId` | مزوّدُ العرضِ ومالكُ المورد | `changed`, `resource`, `offering_id` |
| `retire_resource` | `resourceId` | مالكُ المورد | `changed`, `resource` |

- **عزلُ الأطراف**: غيرُ الطرفِ يرى `OFFERING_NOT_FOUND`/`BOOKING_NOT_FOUND` لا `NOT_ALLOWED`، فلا
  يُستدَلُّ بالجوابِ على وجودِ كائنٍ لغيره. والعرضُ غيرُ المنشورِ لا يراه إلّا مزوّدُه.
- **التداخل**: حجزانِ متداخلانِ على عرضٍ واحدٍ لا يُقبَلانِ تحتَ التزامن (`409 BOOKING_OVERLAP`، قيدُ
  `bookings_no_overlap`) — مُثبَتٌ بثماني طلباتٍ متوازيةٍ عبرَ HTTP.
- **الموردُ الحقيقيّ** (WR-96، الهجرة `20261220120000`): العرضُ يُربَطُ بمواردِه الحصريّة، وكلُّ حجزٍ
  نشطٍ (`requested`/`confirmed`) يُشغِلُ كلَّ موردٍ مربوطٍ بعرضِه في `move_resource_claims` على الفترةِ
  `[starts_at, ends_at + turnaround_minutes)`، وقيدُ `move_resource_claims_no_overlap` (`EXCLUDE`) يمنعُ
  إشغالينِ متداخلينِ للموردِ نفسِه **عبرَ العروضِ كلِّها** (`409 RESOURCE_CONFLICT`). الإشغالُ يُبنى
  بمُشغِّلٍ على `bookings` تحتَ أقفالٍ استشاريّةٍ بترتيبِ المعرّف، فيزولُ بالإلغاءِ والرفضِ والإكمال،
  وإعادةُ الجدولةِ الفاشلةُ تتراجعُ ذرّيّاً. ربطُ موردٍ بعرضٍ له حجوزٌ مستقبليّةٌ تتعارضُ معَ إشغالاتِه
  مرفوضٌ (`RESOURCE_CONFLICT`)، وفكُّ الربطِ أو التقاعدُ ما دامَ للموردِ إشغالٌ نشطٌ مرفوضٌ
  (`RESOURCE_IN_USE`)، والمرجعُ الثابتُ نفسُه في المدينةِ والنوعِ لمالكٍ آخرَ `RESOURCE_TAKEN`. و`busy[]`
  في التفصيلِ يضمُّ إشغالاتِ مواردِ العرضِ وقتاً بلا هويّة. **العرضُ بلا موردٍ مربوطٍ** يبقى محميّاً
  بقيدِ `bookings_no_overlap` على مرجعِه وحدَه كما كان — اشتراطُ موردٍ للنشرِ قرارُ مالك.
- **مهلةُ الحجزِ المعلَّق** (WR-97، الهجرات `20261221120000`–`20261221120400`): للطلبِ `requested` مهلةٌ
  `hold_expires_at` تُضبَطُ **بدايةَ وقتِه** (مهلةٌ أقصرُ قرارُ مالكٍ يحملُه العمودُ لاحقًا). طلبٌ بلغها
  يُختَمُ `expired` — حالةٌ نهائيّةٌ يختمُها النظامُ لا المستخدم — ويزولُ إشغالُه: كسولًا تحتَ قفلِ الصفِّ عندَ
  التأكيدِ أو الرفضِ أو الإلغاءِ أو إعادةِ الجدولة (`409 HOLD_EXPIRED`)، وعندَ حجزٍ جديدٍ يتداخلُ معه على
  المرجعِ نفسِه أو الموردِ نفسِه، ودوريًّا بعاملِ `expire-booking-holds` كلَّ دقيقة (`expire_booking_holds`
  بـ`for update skip locked`). فلا يُؤكَّدُ طلبٌ بدأَ وقتُه ولا يحجبُ طلبٌ ميّتٌ موردًا، ولو تعطّلَ العامل.
- **اللا-تكرار**: إعادةُ الأمرِ بالمفتاحِ نفسِه من الحسابِ نفسِه تُعيدُ الحجزَ نفسَه بـ`created: false`؛
  ومن حسابٍ آخرَ `409 IDEMPOTENCY_CONFLICT`.
- **الإكمالُ بعدَ بدءِ الوقت** (مراجعةُ PR #61، قرارُ المالكِ §4.2): المزوّدُ لا يختمُ `completed` لحجزٍ
  لم يبدأْ وقتُه (`409 BOOKING_NOT_STARTED`)، فلا تُفتَحُ نافذةُ التقييمِ لخدمةٍ لم تقع.
- **عرضٌ بلا مزوّدٍ مربوط** (أُنشئَ بالدالّةِ الداخليّةِ بمرجعٍ معتم) لا يُستكشَفُ ولا يُفصَّلُ ولا يُحجَزُ
  عبرَ الشبكة (`OFFERING_NOT_FOUND`): لا أحدَ يقبلُ حجزَه أو يرفضُه.
- **نافذةُ التقييم** (§5.2) تُقرأُ من `platform_settings` مركزيًّا وبدقّةِ الثانية (الإعدادُ الكسريُّ
  لا يُقرَّب).

## رموزُ الخطأ

كلُّ رفضٍ `{ ok: false, error: <رمز> }`. ورمزٌ من القاعدةِ خارجَ القائمةِ يُعامَلُ عطلًا
(`503 MOVE_STORE_NOT_AVAILABLE`) لا يُمرَّرُ للعميل.

| الرمز | HTTP |
| --- | --- |
| `SESSION_REQUIRED` | 401 |
| `SESSION_INVALID` | 401 |
| `SESSION_EXPIRED` | 401 |
| `SESSION_NOT_AVAILABLE` | 503 |
| `ACCOUNT_BLOCKED` | 403 |
| `PROFILE_NOT_AVAILABLE` | 503 |
| `ACCOUNT_NOT_FOUND` | 404 |
| `MOVE_STORE_NOT_AVAILABLE` | 503 |
| `MOVE_MARKET_NOT_AVAILABLE` | 503 |
| `INVALID_BODY` | 400 |
| `INVALID_QUERY` | 400 |
| `INVALID_REQUEST` | 400 |
| `INVALID_IDEMPOTENCY_KEY` | 400 |
| `OFFERING_NOT_FOUND` | 404 |
| `BOOKING_NOT_FOUND` | 404 |
| `NOT_ALLOWED` | 403 |
| `UNKNOWN_KIND` | 422 |
| `KIND_INACTIVE` | 422 |
| `INVALID_ATTRIBUTES` | 422 |
| `INVALID_WINDOW` | 422 |
| `INVALID_RATING` | 422 |
| `SELF_BOOKING` | 409 |
| `OFFERING_NOT_BOOKABLE` | 409 |
| `OUTSIDE_AVAILABILITY` | 409 |
| `BOOKING_OVERLAP` | 409 |
| `IDEMPOTENCY_CONFLICT` | 409 |
| `ILLEGAL_TRANSITION` | 409 |
| `ILLEGAL_OFFERING_TRANSITION` | 409 |
| `BOOKING_NOT_COMPLETED` | 409 |
| `BOOKING_NOT_STARTED` | 409 |
| `RATING_WINDOW_CLOSED` | 409 |
| `RATING_RATER_MISMATCH` | 409 |
| `RESOURCE_NOT_FOUND` | 404 |
| `RESOURCE_TAKEN` | 409 |
| `RESOURCE_RETIRED` | 409 |
| `RESOURCE_IN_USE` | 409 |
| `RESOURCE_CONFLICT` | 409 |
| `HOLD_EXPIRED` | 409 |

وخارجَ الخريطة: `400 INVALID_JSON` و`413 PAYLOAD_TOO_LARGE` من قارئِ الجسم، و`429` من الحدّ.

## البياناتُ الشخصيّة

النسبةُ إلى إنسانٍ في صفَّي الربطِ وحدَهما (`move_offering_providers` و`move_booking_customers`،
الهجرة `20261215150100`). التصديرُ (`export_my_data`) يحملُ القسمَين `moveOfferings` و`moveBookings`؛
والمحوُ (`erase_my_account`) يُلغي الحجوزَ النشطةَ التي الحسابُ طرفٌ فيها، ويؤرشفُ عروضَه، ثمّ يحذفُ
صفوفَ الربط، فيبقى الحجزُ والتقييمُ شهادةً بلا إنسان. ومنذُ WR-96: قسمُ `moveResources` في التصدير
(من `move_resource_owners`)، والمحوُ يتقاعدُ مواردَ الحسابِ ويستبدلُ مرجعَها الثابتَ بـ`erased:<id>`
(قد تدلُّ اللوحةُ على صاحبِها) ثمّ يحذفُ صفَّ الملكيّة، وإيصالُه `erased.moveResources`.

## خارجَ هذا العقد

سحبُ التقييمِ (§5.2)، وتقييمُ المزوّدِ للعميل، وقناةُ تواصلٍ بينَ الطرفَين، وكلُّ سعرٍ أو دفع. ومن
WR-96: مجمّعاتُ السعةِ غيرُ الحصريّة (مقاعدُ أو وحداتٌ متعدّدة)، والتحقّقُ من ملكيّةِ المرجعِ الثابتِ
(لوحةٌ مسجّلةٌ باسمِ غيرِه). ومن WR-97: مهلةُ حجزٍ أقصرُ من بدايةِ الوقت (قرارُ مالك)، وإشعارُ الطرفَينِ بالانتهاء.
