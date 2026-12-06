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
  معرّفُ CORE الواحدُ لا يُربَطُ بمستخدمَين.
- قيدُ أنواعِ صندوقِ الواردِ يقبلُ `core.identity.linked`.
- **لا ترحيلَ ولا ملءَ رجعيّ**: الهجرةُ في منطقةِ التأجيلِ لا في قاعدةِ المنتج (`O-7`)، والتراجعُ
  عنها حذفُ الدالّتَينِ والفهرسِ وإعادةُ القيدِ السابق — لا بياناتَ تُمحى.
