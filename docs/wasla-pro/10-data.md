# ١٠ — القاعدةُ ومصدرُ الحقيقة

## CORE: ٣٨ جدولاً، مقروءةً من قاعدةٍ حقيقيّة

| العنقودُ | الجداولُ | الحقيقةُ التي يحملُها |
| --- | --- | --- |
| الهويّةُ والوصول | `identity` · `identity_link` · `identity_public_handle` · `principal` · `session` · `membership` · `organization` | مَن يوجدُ، ومَن يدخُلُ، وبأيِّ دور |
| المالُ | `wallet` · `ledger_transaction` · `ledger_entry` · `payment_authorization` | الرصيدُ كأثرٍ محاسبيٍّ لا كعمودٍ يُكتَبُ فوقه |
| الاشتراكُ | `plan` · `plan_grant` · `subscription` · `subscription_period` · `usage_record` | ما اشتُرِيَ من قدرةٍ، ومتى تُحصَّل |
| التنفيذُ | `fulfillment` | الحكمُ على الطلب: `coordinating|dispatched|completed|failed|cancelled` |
| الجغرافيا | `country` · `region` · `city` · `service_area` | ما هيَ منطقةُ خدمةٍ قانوناً |
| الثقةُ | `reputation_signal` · `trust_circle` · `trust_circle_member` · `trust_relationship` · `trust_endorsement` · `trust_consent_log` | مَن يعرفُ مَن، بموافقةٍ مسجَّلة |
| الأحداثُ | `inbound_event` · `inbox` · `outbox` · `event_subscription` · `event_delivery` | ما وصلَ، وما استُهلِكَ، وما يجبُ أن يُسلَّم |
| التشغيلُ | `audit_entry` · `idempotency_key` · `notification` · `notification_recipient` · `rate_limit_counter` · `schema_migrations` | مَن فعلَ ماذا، ومتى، وكم مرّة |

ملاحظتانِ تُقرأانِ من الأسماءِ نفسِها:

1. **المالُ ليسَ عموداً.** لا يوجدُ `balance` في `wallet`؛ الرصيدُ يُشتَقُّ من
   `ledger_entry`. وهذا يمنعُ «تصحيحَ رصيدٍ بلا أثر».
2. **الأحداثُ ليستْ سجلاً واحداً.** `inbound_event` (ما وصلَ) ≠ `inbox` (ما
   استُهلِكَ) ≠ `outbox` (ما يجبُ أن يُسلَّم) ≠ `event_delivery` (ما جرى لكلِّ
   مشترك). الفصلُ هوَ ما يجعلُ «ضاعَ حدث» سؤالاً له جواب.

## MOVE: مصدرُ حقيقةِ الحركة

جداولُ الحدِّ (تأجيلٌ مُوثَّق، ستُّ هجراتٍ لا توأمَ لها في مسارِ التطبيق):

| الجدولُ | الحقيقةُ | القيدُ الحاسم |
| --- | --- | --- |
| `operational_jobs` | تمثيلُ MOVE لتنفيذٍ طلبَه CORE | مفتاحٌ خارجيٌّ وحيدٌ `fulfillment_id` (معرِّفٌ مُعتِم)، **ولا مرجعَ إلى `orders`** |
| `core_event_inbox` | ما استُهلِكَ من CORE | مفتاحٌ فريدٌ على `event_id` — الإسلامُ في القاعدةِ لا في الذاكرة |
| `move_event_outbox` | ما يجبُ أن يُشحَنَ إلى CORE | يُكتَبُ **داخلَ المعاملةِ** التي غيّرَت الحالة، ومفتاحُ منعِ تكرارٍ (نوعٌ لكلِّ تنفيذ) |

والقيدُ الأهمُّ: `operational_jobs` **لا يحملُ بياناتٍ تجاريّة**: لا سعرَ ولا
أجرةً ولا هويّةَ عميلٍ ولا عنواناً. `order_reference` نصٌّ مُعتِمٌ كما وصل.

## MARKET: مصدرُ حقيقةِ الطلب

كلُّ خدمةٍ تملكُ مخزونَها. لا تُشارِكُ قاعدةً مع CORE ولا MOVE؛ تُصالِحُ أحداثاً
وتُصالِحُ CORE عبرَ `@wasla/core-client`.

## مصفوفةُ التعارضِ المحتمل — وأينَ يُحسَم

| السؤالُ | مصدرانِ محتملان | الحاسمُ |
| --- | --- | --- |
| «هل هذا التنفيذُ منتهٍ؟» | `fulfillment.status` في CORE · حالةُ المهمّةِ في MOVE | **CORE**: هوَ مَن يُغلقُ الحكمَ؛ MOVE تُنتِجُ الحدثَ الذي يُغلقُه |
| «مَن نفَّذ؟» | `move_job_reference` في CORE · `operational_jobs` في MOVE | **MOVE** تُنتِجُ، وCORE يحفظُ المرجعَ المُعتِمَ فقط |
| «كم اشتُرِي؟» | طلبُ MARKET · `market_order_reference` في CORE | **MARKET**: CORE يحفظُ مرجعاً لا مبلغاً |
| «كم دُفِع؟» | `payment_authorization` في CORE · أيُّ نسخةٍ في منتجٍ آخر | **CORE** وحدَه؛ ولا نسخةَ ثانيةً مسموحة |
| «مَن يعرفُ مَن؟» | رسمُ الثقةِ في CORE · علاقاتُ MOVE القديمة | **لم يُحسَم** — خَطرٌ مسجَّلٌ في [١٢](12-risks.md) |

## الحجوزاتُ والاصطلاحات

- `claimed_at` + `claim_token` في `event_delivery` (CORE) وفي `move_event_outbox`
  (MOVE): لا عمليّتانِ تُسلِّمانِ الصفَّ نفسَه، والحجزُ المتروكُ يُستَرجَعُ بعدَ
  مهلتِه (مُختبَر).
- `idempotency_key` في CORE: مسجَّلٌ مع بصمةِ الطلبِ؛ إعادةُ المفتاحِ بجسمٍ
  مختلفٍ تُرفَضُ `409`.
- `correlation_id` يعبرُ الأنظمةَ الثلاثةَ؛ فمسارُ طلبٍ واحدٍ يُقرأُ في سجلّاتِ
  ثلاثِ خدماتٍ بمعرِّفٍ واحدٍ (حرّاسُ `check-request-correlation`).

## الهجرةُ والرجوع

CORE: ٢٣ هجرةً صاعدةً + توائمُ `.down`، وحاجزٌ يتحقّقُ من الترتيبِ والتطبيقِ
والمصفوفةِ والتشغيلِ التجريبيّ (`check-migrations`, `check-migration-safety`,
`check-migration-order`, `check-migration-applier`, `check-migration-matrix`,
`check-migration-dry-run`).

MOVE: هجراتُ التأجيل تصعدُ على قاعدةٍ فارغةٍ بـ ٦/٦ **مقيساً**، ولا توأمَ `.down`
لها في مسارِ التطبيقِ عمداً (منطقةُ تأجيلٍ مغلقةٌ بحاجزِ `check-deferred-area`).

## ما لا تُثبِتُه هذه الوثيقة

- لا تُثبِتُ أنّ القاعدتينِ متناغمتانِ تحتَ حملٍ متزامن: لم يُشغَّلْ اختبارُ
  تنافسٍ عبرَ النظامَينِ (اختبارُ التنافسِ الموجودُ داخلَ MOVE يخصُّ صفوفَه).
- لا تُثبِتُ أنّ ترحيلَ بياناتٍ حقيقيّةٍ جرى: **لم يجرِ أيُّ ترحيلٍ**. كلُّ قاعدةٍ
  هنا أُنشِئَت من الصفرِ في هذه الجلسة.
- لا تُثبِتُ النسخُ الاحتياطيّةُ شيئاً: لا نسخةَ احتياطيّةً أُخِذَت ولا استُرجِعَت
  في هذه البيئة (وهذا بندٌ مفتوحٌ في [الأخطار](12-risks.md)).

## زيادةٌ 2026-12-06 — `wasla_identities.core_identity_id` يُملأُ (`P-1.7`)

العمودُ القائمُ `core_identity_id` صارَ له كاتبٌ واحد: `apply_core_identity_linked` عندَ
وصولِ `core.identity.linked` من CORE (هجرةُ
`deferred/core-integration/migrations/20261214120000_p17_core_identity_linked.sql`).
- **يُكتَبُ مرّةً واحدة**: لا يُستبدَلُ ما امتلأ؛ والمخالفُ يُتجاهَلُ بملحوظةٍ في صندوقِ الوارد.
- **فهرسٌ فريدٌ جزئيٌّ** `wasla_identities_core_identity_id_key` (`where core_identity_id is not null`):
  معرّفُ CORE الواحدُ لا يُربَطُ بمستخدمَين. ويُبنى `concurrently` في ملفٍّ وحدَه
  (`20261214122500_p17_core_identity_id_unique_index.sql`, طورُ `index`) فلا يُقفَلُ الجدولُ.
- قيدا الأنواعِ يُضافانِ `not valid` (طورُ `contract`) ثمَّ يُصادَقانِ بقفلٍ أخفَّ
  (`20261213122000` للطابورِ، `20261214122000` للوارد)، فتُحكَمُ الكتاباتُ الجديدةُ فوراً
  ولا تُمسَحِ الصفوفُ القائمةُ تحتَ قفلٍ حاجزٍ.
- قيدُ أنواعِ صندوقِ الواردِ يقبلُ `core.identity.linked`.
- **لا ترحيلَ ولا ملءَ رجعيّ**: الهجرةُ في منطقةِ التأجيلِ لا في قاعدةِ المنتج (`O-7`)، والتراجعُ
  عنها حذفُ الدالّتَينِ والفهرسِ وإعادةُ القيدِ السابق — لا بياناتَ تُمحى.

## زيادةٌ 2026-12-11 — `provider_refunds` (`WR-84` · ADR 0340)

محاولاتُ الاستردادِ عندَ مزوّدِ الدفعِ لدفعةِ اشتراكِ السائق: محاولةٌ حيّةٌ واحدةٌ لكلِّ دفعةٍ (فهرسٌ فريدٌ جزئيّ)، وستُّ حالات،
ومفتاحُ لا-تكرارٍ فريد، و`(provider, provider_refund_id)` فريد. **حالةٌ تشغيليّةٌ لا دفتر**: الجدولُ مُصنَّفٌ `MOVE_TO_CORE`
ويُسلَّمُ بمرجعٍ معتِمٍ في الموجةِ ٣ معَ `payment_transactions`، والقيدُ الماليُّ يُنشَرُ إلى Core حدثًا
(`move.payment.provider_refunded.v1`) حينَ يُدمَجُ عقدُه هناك. استبقاءٌ ستُّ سنين، ولا محوَ عندَ «احذفْ حسابي» (أثرٌ ماليّ).


## زيادةٌ 2026-12-12 — `bookings` و`booking_availability_windows` (`WR-90` · ADR 0342)

جدولانِ للحجزِ على موردٍ في فترةٍ زمنيّةٍ: `booking_availability_windows` نافذةُ توفّرٍ مُعلَنةٌ
لموردٍ في مدينة، و`bookings` حجزٌ بحالاتٍ أربعٍ (`requested` · `confirmed` · `cancelled` ·
`completed`) ومفتاحِ لا-تكرارٍ فريد. **منعُ الحجزِ المزدوجِ قيدُ قاعدةٍ لا فحصُ تطبيق**:
`exclude using gist (city_id with =, resource_ref with =, tstzrange(starts_at, ends_at, '[)') with &&)`
على الحالاتِ النشطةِ وحدَها، ويفسّرهُ [`ADR 0342`](../adr/0342-booking-overlap-exclusion-constraint.md).
و`city_id` عمودُ العزلِ الإلزاميُّ في المستودعِ (القاعدة 0.4) لا حقلُ جغرافيا جديد، ولا منطقةَ
خدمةٍ ولا إحداثيّةَ في الجدولَين؛ وتكاملُ الجغرافيا معَ السوقِ خارجَ نطاقِ هذه الدفعة.
الجدولانِ `KEEP` لـMOVE، واستبقاؤهما `lifecycleBound` (عمرُ الموردِ الذي يصفانِه)، ولا بيانةَ
شخصٍ في صفَّيهما فلا يدخلانِ في التصديرِ ولا في المحوِ.

## زيادةٌ 2026-12-13 — تقييمُ الحجزِ و`rejected` و`completed_at` (`WR-90` الشريحة 2)

- `bookings.status` صارَ خمسَ حالاتٍ بإضافةِ `rejected` (من `requested` وحدَه، نهائيّة، خارجَ قيدِ التداخل)، و`bookings.completed_at` يُختَمُ عندَ الإكمالِ وقيدُ `bookings_completed_at_coherent` يشترطُ وجودَه للمكتملِ وحدَه. توسيعُ القيدِ وإضافةُ قيدِ الاتّساقِ في طورِ العقد (`20261215130100`) بـ`not valid`، والمصادقةُ في `20261215130200`.
- `booking_ratings` — تقييمٌ واحدٌ لكلِّ حجزٍ مكتمل: `rater_ref` مرجعٌ معتمٌ، و`score` 1..5، و`hidden`، و`edit_count`. **لا نصَّ حرَّ** حتّى يُربَطَ المقيِّمُ بحسابِه (`WR-89`).
- `booking_rating_audit` — سجلُّ إلحاقٍ فقط (`created` · `edited` · `admin_hidden` · `admin_restored`)، والإجراءُ الإداريُّ يشترطُ `reason_code` من `booking_rating_admin_reasons` لمدينةِ الحجزِ نفسِها. الجدولانِ يحملانِ `city_id` (القاعدة 0.4): الأسبابُ مفتاحُها `(city_id, code)` وتُزرَعُ لكلِّ مدينةٍ كـ`platform_settings`، والتدقيقُ يحملُ مدينةَ الحجزِ بمفتاحٍ أجنبيٍّ مركَّبٍ `(city_id, reason_code)`.
- `platform_settings.booking_rating_edit_window_hours` — 72 لكلِّ مدينة (قرارُ المالك في `DEC-26`)، تُقرأُ في `rate_booking` بـ`get_setting_number`.

## زيادةٌ 2026-12-13 — كتالوجُ القدرة (`WR-89`) وربطُ الحجزِ به (`WR-90`)

- `service_domains` و`service_kinds` — لكلِّ مدينةٍ بمفتاحِ `(city_id, code)`، مبذورةٌ لكلِّ مدينةٍ قائمةٍ ولكلِّ مدينةٍ تُنشأُ لاحقًا (`seed_service_catalog` بمُنبِّهِ `cities_seed_service_catalog`). نوعٌ جديدٌ صفٌّ يُدرَجُ بـ`upsert_service_kind` بلا هجرة، وسماتُه `attribute_spec` بلغةٍ مغلقة (`integer`/`number`/`boolean`/`enum_set`).
- `service_offerings` — عرضُ مزوّدٍ (`provider_ref` معتمٌ غيرُ مربوطٍ بحسابٍ بعد) لنوعٍ بسماتٍ صالحة، وحالتُه `draft/published/paused/archived`، و`resource_ref = 'offering:<id>'` هوَ موردُ الحجز. لا سعرَ ولا نصَّ حرّ.
- `bookings.offering_id` و`bookings.rebooked_from` — مفتاحانِ أجنبيّانِ `not valid` في التوسيعِ ثمّ المصادقةُ في `20261215140100`.
- الدوالُّ كلُّها `security definer` ومسحوبةٌ من `public/anon/authenticated`: `service_attributes_error` · `upsert_service_kind` · `create_service_offering` · `set_service_offering_status` · `add_offering_availability` · `book_offering` · `reschedule_booking` · `search_service_offerings`.

## زيادةٌ 2026-12-13 — ربطُ أطرافِ سوقِ Move بحساباتِهم (`WR-89`/`WR-90`)

- `move_offering_providers(offering_id pk → service_offerings, city_id, user_id → users, unique(user_id, offering_id))` و`move_booking_customers(booking_id pk → bookings, city_id, user_id → users, unique(user_id, booking_id))` — **النسبةُ الوحيدةُ إلى إنسانٍ** في السوق؛ `service_offerings` و`bookings` و`booking_ratings` تبقى بلا معرّفِ حساب (`provider_ref = 'linked'` و`rater_ref = 'customer'` ثابتان). RLS مفعَّلٌ وكلُّ الصلاحيّاتِ مسحوبة.
- الدوالُّ (`security definer`، مسحوبةٌ من `public/anon/authenticated`): `move_catalog` · `move_explore` · `move_find_offering` · `move_find_booking` · `move_overview` · `move_create_offering` · `move_set_offering_status` · `move_add_offering_availability` · `move_book_offering` · `move_reschedule_booking` · `move_transition_booking` · `move_rate_booking`، ومساعداتُها `move_actor` (يستبعدُ المحذوفَ والمحظور) و`move_*_view` (لا `provider_ref` ولا `resource_ref` ولا مفتاحَ لا-تكرار).
- `export_my_data` يُضيفُ `moveOfferings` و`moveBookings`؛ و`erase_my_account` يُلغي الحجوزَ النشطةَ التي الحسابُ طرفٌ فيها ويؤرشفُ عروضَه ثمّ يحذفُ صفوفَ الربط، ويسجّلُ العددَ في الإيصال (`erased.moveBookings/moveOfferings` و`anonymized.moveBookingsCancelled/moveOfferingsArchived`).
- `20261215150000`: `rate_booking`/`moderate_booking_rating`/`find_booking_rating` تحسبُ النافذةَ بـ`make_interval(secs => ساعات * 3600)` — كانَ `::integer` يُقرِّبُ 0.5 ساعةٍ إلى ساعةٍ و0.4 إلى صفر.

## زيادةٌ 2026-12-14 — مهلةُ الحجزِ المعلَّق (`WR-97`)

- `bookings.status` صارَ ستَّ حالاتٍ بإضافةِ `expired`: نهائيّةٌ، من `requested` وحدَه، يختمُها النظامُ لا المستخدم، وخارجَ قيدِ التداخلِ وإشغالِ الموارد. توسيعُ `bookings_status_valid` في طورِ العقد (`20261221120000`) بـ`not valid`، والمصادقةُ في `20261221120100`.
- `bookings.hold_expires_at timestamptz` (`20261221120200`، توسيع) — مهلةُ الطلبِ المعلَّق، يضبطُها مُشغِّلُ `bookings_set_hold_and_expire_lapsed` بـ`starts_at` عندَ الإنشاءِ وإعادةِ الجدولة؛ والتعبئةُ للصفوفِ القائمةِ في `20261221120300`، وفهرسُ `bookings_requested_hold_idx` الجزئيُّ (`concurrently`) في `20261221120400`. `null` يُقرأُ `starts_at` (`move_booking_hold_lapsed`).
- الدوالُّ (`security definer`، مسحوبةٌ من `public/anon/authenticated`): `move_booking_hold_lapsed` · `move_bookings_hold_before` · `expire_booking_holds(p_limit)` (`for update skip locked`)، وإعادةُ تعريفِ `transition_booking` و`reschedule_booking` (`HOLD_EXPIRED`) و`move_sync_resource_claims` (يختمُ المنقضيَ المتداخلَ على الموردِ بعدَ قفلِه).
- لا جدولَ جديدًا ولا عمودَ إنسان؛ والتصديرُ والمحوُ بلا تغيير (المحوُ يُلغي النشطَ، و`expired` نهائيٌّ لا يُلغى).
- تتمّة (`20261221120500`): `move_find_offering` يستبعدُ من `busy` الطلبَ الذي انقضت مهلتُه وإشغالَ الموردِ التابعَ له (`not move_booking_hold_lapsed(...)`)، فتتّفقُ القراءةُ مع الكتابة قبلَ مرورِ الكانس. لا تغييرَ في المخطّط.
## زيادةٌ 2026-12-13 — ربطُ `cities` بمرجعِ جغرافيا CORE (`WR-88`)

- `cities.core_country_code` (ISO 3166-1 alpha-2) و`cities.core_region_code` (ISO 3166-2، `Region.code` في `core-v1`) و`cities.core_city_code` (رمزُ المدينةِ المستقرُّ في CORE، فارغٌ اليوم) — كلُّها قابلةٌ للفراغ؛ `cities_core_geography_link_check`: المنطقةُ تتطلّبُ الدولةَ وتبدأُ بها، ورمزُ المدينةِ يتطلّبُ المنطقة.
- البذرُ للمدنِ الخمسِ القائمةِ وحدَها (JED/MKK/TIF ⇒ `SA-02`، RUH ⇒ `SA-01`، MED ⇒ `SA-03`)، حيثُ العمودُ فارغ. `id` و`city_id` و`code` لم تتغيّر، فكلُّ مفتاحٍ أجنبيٍّ إلى `cities(id)` باقٍ.
- CORE مصدرُ الحقيقة؛ لا قائمةَ مناطقَ أو مدنٍ مكتوبةٌ في Move Pro. الربطُ برموزٍ لا بمعرّفاتِ CORE لأنّها تختلفُ بينَ البيئات.

## زيادةٌ 2026-12-13 — اشتراكاتُ مقدّمي الخدمة (`WR-91`)

- `provider_types(city_id, code)` — ستُّ فئاتٍ مبذورةٌ لكلِّ مدينةٍ (`seed_provider_types` بمُنبِّهِ `cities_seed_provider_types`)؛ فئةٌ جديدةٌ صفٌّ بلا هجرة.
- `provider_subscription_plans` — `draft/approved/retired` و`is_active`؛ `price_minor`/`currency`/`trial_days`/`grace_hours`/`max_payment_retries`/`retry_interval_hours` **فارغةٌ** حتّى `approve_provider_plan` بمرجعِ موافقة؛ و`entitlements` (`{"key": true}`) و`usage_limits` (`{"metric": n | null}`: `null` بلا عدّاد، `0` لا شيء)؛ و`core_plan_id` فارغٌ حتّى النقلِ إلى CORE.
- `provider_subscriptions` — لقطةُ شروطٍ في `terms`، والحالاتُ السبع، وقيدُ `provider_subscriptions_one_live` (`EXCLUDE` جزئيّ)، و`legacy_subscription_id` (بلا مفتاحٍ أجنبيٍّ عمدًا: مفتاحٌ إلى `subscriptions` كانَ يمدُّ `truncate users … cascade` إلى سجلِّ الإلحاقِ فيرفضُه)، و`core_subscription_id`، و`idempotency_key` فريد.
- `provider_subscription_usage(subscription_id, metric, period_start)`، و`provider_subscription_payment_results(subscription_id, payment_ref)`، و`provider_subscription_events` (إلحاقٌ فقط بمشغِّلٍ يرفضُ `update/delete/truncate`)، و`provider_subscription_ledger_intents` (`book = 'move_pro'`، مفتاحُ لا-تكرارٍ فريد، `pending/posted/failed`).
- الدوالُّ (`security definer`، مسحوبةٌ من `public/anon/authenticated`): `define_provider_plan` · `approve_provider_plan` · `set_provider_plan_active` · `start_provider_subscription` · `record_provider_subscription_payment` · `change_provider_subscription` · `run_provider_subscription_cycle` · `consume_provider_usage` · `provider_subscription_entitled`؛ والعرضُ `provider_subscriptions_legacy_driver` (قراءةُ `subscriptions` القائمِ بلا مساس).

## زيادةٌ 2026-12-16 — بدءُ الاشتراكِ بلا جمود (`WR-91` تتمّة)

- `provider_subscription_live_lock_key(city_id, provider_ref, provider_type) → bigint` — مفتاحُ قفلٍ استشاريٍّ ثابت (`hashtextextended`) من المفتاحِ الطبيعيِّ للقيدِ `provider_subscriptions_one_live`؛ مسحوبةٌ من `public/anon/authenticated`.
- `start_provider_subscription` (الهجرة `20261224110000_wr_91_start_subscription_live_lock.sql`) تأخذُ `pg_advisory_xact_lock` على هذا المفتاحِ قبلَ الإدراج، وتُعيدُ قراءةَ مفتاحِ الإدمبوتنسيّةِ بعدَ القفل. التوقيعُ والجوابُ لم يتغيّرا؛ لا جدولَ ولا عمودَ ولا صلاحيّة.
- السبب: الفحصُ الاستبعاديُّ يقعُ بعدَ الإدراج، فمُدرِجانِ متزامنانِ ينتظرُ كلٌّ منهما الآخرَ فيقعُ `40P01` بدلَ `ALREADY_SUBSCRIBED` (CI على main، التشغيل 49749142961). التراجع: إعادةُ تعريفِ الدالّةِ من `20261224100000` ثمّ حذفُ دالّةِ المفتاح، بلا فقدِ بيانات.


## زيادةٌ 2026-12-19 — Discover يغطّي الفئاتِ كلَّها (`WR-89` تتمّة)

- `20261229100000_wr_89_discover_catalog_full_range.sql` (توسيع، بياناتٌ فقط): `seed_service_catalog` صارَ يبذرُ ثمانيةَ عشرَ نوعًا لكلِّ مدينة — الأحدَ عشرَ القائمةَ بلا تغيير وسبعةً جديدة: `bus` (حافلة، ≤80 مقعدًا) · `bicycle` (درّاجة هوائيّة، ≤50 كغ) · `delivery_van` (مركبة توصيل، ≤3500 كغ و≤20 م³) · `heavy_equipment` (معدّات ثقيلة؛ نوعُ الآلةِ سمةٌ `enum_set` مطلوبة: حفّارة، لودر، رافعةٌ شوكيّة، رافعة، `skid_steer`) · `tire_service` · `mobile_car_wash` · `staff_shuttle` (أوّلُ نوعٍ في مجالِ `fleet`).
- تُشغَّلُ على كلِّ مدينةٍ قائمةٍ بـ`on conflict do nothing`: ما عدّلَه المشغِّلُ أو عطّلَه بـ`upsert_service_kind` لا يُمَسّ. لا جدولَ ولا عمودَ ولا صلاحيّةَ جديدة، ولا سعر.
- مقيسٌ في `tests/integration/service-catalog-db.test.ts`: كلُّ فئةٍ سمّاها المالكُ نوعٌ مفعَّلٌ قابلٌ للحجزِ في مجالِه لكلِّ مدينة، ولا مجالَ مبذورًا بلا نوع.
