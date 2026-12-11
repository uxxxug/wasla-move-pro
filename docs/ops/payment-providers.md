# مزوّدو الدفع — الطبقةُ القائمة، والاستردادُ عندَ المزوّد، وإضافةُ مزوّد، وما لا يُدَّعى

> **الحالة (2026-12-11، `WR-84` · [ADR 0340](../adr/0340-provider-refunds-through-provider-api.md)):** طبقةٌ مجرَّدةٌ منفَّذةٌ ومختبَرةٌ
> آليًّا بمزوّدَين (Tap · Moyasar) ومسارٍ يدويّ، **والاستردادُ صارَ نداءً حقيقيًّا لواجهةِ المزوّد** بحالاتٍ ستٍّ ومُطابِقٍ دوريّ.
> **لا دفعَ ولا استردادَ إنتاجيٌّ مُثبَت:** لم يجرِ تعاقدٌ ولا تشغيلٌ على sandbox أيِّ مزوّدٍ بعد (قرارٌ ومفاتيحُ برسمِ المالك).
> لا بياناتِ بطاقاتٍ في النظام: الدفعُ عبرَ صفحةِ المزوّد (`checkoutUrl`) ولا يمرُّ رقمُ بطاقةٍ ولا CVV بخوادمنا، والاستردادُ
> يُشيرُ إلى معرّفِ الشحنةِ وحدَه.

## ١. الطبقةُ كما هي في الشيفرة

| المكوّن | الموضع | ما يضمنه |
| --- | --- | --- |
| المنفذ `PaymentProvider` | `packages/application/financial/ports.ts` | `chargeSubscription` (يعيدُ `providerTransactionId` و`checkoutUrl`)، `verifyWebhook(rawBody, headers)` (أصالةُ الجسمِ الخام، ويُعيدُ `kind`: `charge` أو `refund`)، `fetchTransaction` (إعادةُ قراءةٍ إلزاميّةٌ قبلَ أيِّ تغييرِ حالة) |
| `RefundCapablePaymentProvider` | الملفُّ نفسُه | `requestRefund` و`fetchRefund`؛ **يطبّقُه Tap وMoyasar**، ويُكشَفُ بـ`isRefundCapable`. `manual` لا يطبّقُه عمدًا |
| المصنع | `packages/infrastructure/financial/payment-provider-factory.ts` | `PAYMENT_PROVIDER` = `tap` · `moyasar` · `manual`؛ نقصُ أيِّ سرٍّ أو رابطٍ يُسقِطُ التركيبَ عندَ الإقلاع؛ اسمٌ مجهولٌ ⇒ `UNKNOWN_PAYMENT_PROVIDER` |
| الحاجز | `packages/infrastructure/financial/payment-guard.ts` | قاطعُ دائرةٍ وحدُّ تزامنٍ ومهلةٌ في موضعٍ واحد، **ويلفُّ `requestRefund`/`fetchRefund` أيضًا**؛ المهلةُ `PAYMENT_TIMEOUT_INDETERMINATE_*` لا «فشل» (ADR 0200) |
| Tap | `packages/infrastructure/financial/tap-provider.ts` | ويبهوك: ترويسةُ `hashstring` = HMAC-SHA256 بالمفتاحِ السرّيِّ على حقولِ الكائن، مقارنةٌ بزمنٍ ثابت (للشحنةِ وللاسترداد) |
| Moyasar | `packages/infrastructure/financial/moyasar-provider.ts` | `secret_token` في جسمِ الويبهوك يُقارَنُ بزمنٍ ثابتٍ مع `MOYASAR_WEBHOOK_SECRET`؛ `payment_refunded` يُوجَّهُ إلى مسارِ الاسترداد |
| `manual` | المصنع | لا شبكةَ ولا ويبهوك؛ التفعيلُ والاستردادُ قرارُ دعمٍ عبرَ RPC مع سجلِّ تدقيق |
| لا-تكرارِ الشحن | `supabase/migrations/20260811150000_payment_core.sql` + Tap | `payment_transactions.idempotency_key` بفهرسٍ فريد، ويُرسَلُ إلى Tap في `reference.idempotent` (منعُ الخصمِ المزدوجِ عندَ إعادةِ المحاولة) |
| مسارُ الويبهوك | `apps/gateway/src/routes/payment-webhook.ts` (`POST /webhook/payment`) | حدٌّ لكلِّ عنوان، ثمّ `verifyWebhook`؛ حدثُ الشحنةِ ⇒ `fetchTransaction` ثمّ التأكيد، وحدثُ الاستردادِ ⇒ `fetchRefund` ثمّ `record_provider_refund_outcome` |
| تسويةُ الدفعات | `packages/application/financial/reconcile-pending-payments.ts` | الدفعاتُ المعلّقةُ تُعادُ قراءتُها من المزوّد حينَ يضيعُ الويبهوك |
| الاستردادُ عندَ المزوّد | `packages/application/financial/provider-refunds.ts` + `supabase/migrations/20261214130000_wr_84_provider_refunds.sql` | انظر §٢ |
| الاستردادُ المحلّيّ | `packages/application/financial/refund-payment.ts` + `refund_subscription_payment` | استردادٌ واحدٌ لكلِّ دفعة، لا يتجاوزُ المدفوع، والجزئيُّ مرفوض (F8-06)؛ الوجهةُ `wallet_credit` أو `provider_refund`، **ويُرفَضُ بـ`PROVIDER_REFUND_IN_PROGRESS` ما دامت محاولةُ مزوّدٍ حيّة** |
| مخرجُ الشبكة | `packages/shared/wasla/egress-registry.ts` | `api.tap.company` و`api.moyasar.com` وحدَهما، بصنفِ `COMMERCIAL_PENDING_HANDOVER` (يُنقَلانِ إلى CORE في `W-7`) |
| المتغيّرات | `render.yaml` · `docs/render-deployment-vars.md` | `PAYMENT_PROVIDER` · `TAP_SECRET_KEY` · `TAP_REDIRECT_URL` · `TAP_POST_URL` · `MOYASAR_SECRET_KEY` · `MOYASAR_WEBHOOK_SECRET` · `MOYASAR_CALLBACK_URL` · `MOYASAR_SUCCESS_URL` · `MOYASAR_BACK_URL` (أسماءٌ بلا قيم؛ لا متغيّرَ جديدَ للاسترداد) |

## ٢. الاستردادُ عندَ المزوّد (`WR-84`)

**الجدول** `provider_refunds`: محاولةٌ لكلِّ صفّ، ومحاولةٌ حيّةٌ (`requested`/`pending`) واحدةٌ لكلِّ دفعة بفهرسٍ فريدٍ جزئيّ،
و`idempotency_key` فريد، و`(provider, provider_refund_id)` فريد. الحالاتُ:

| الحالة | المعنى | ما بعدَها |
| --- | --- | --- |
| `requested` | فُتحَت المحاولةُ (أو النداءُ غيرُ محسوم: مهلة · 5xx · 408/409/425/429 · قاطعٌ مفتوح) | المُطابِقُ يسألُ المزوّدَ أوّلًا ثمّ يُعيدُ الطلبَ بالمفتاحِ نفسِه |
| `pending` | قبِلَه المزوّدُ ولم يُنفِّذْه | الويبهوكُ أو المُطابِق |
| `succeeded` | نفّذه المزوّد (مبلغٌ وعملةٌ مطابقان) | نهائيّ؛ في المعاملةِ نفسِها `refund_subscription_payment(..., 'provider_refund')` فتصيرُ الدفعةُ `refunded` |
| `failed` | رفضٌ قاطع (4xx غيرُ المذكورِ أعلاه، أو `*_NOT_REFUNDABLE`، أو حالةُ المزوّد FAILED/DECLINED/RESTRICTED) | نهائيّ؛ يجوزُ للمديرِ محاولةٌ جديدة |
| `canceled` | ألغاه المزوّد | نهائيّ؛ محاولةٌ جديدةٌ جائزة |
| `expired` | انتهت مهلتُه عندَ المزوّد (TIMEDOUT/EXPIRED) | نهائيّ؛ محاولةٌ جديدةٌ جائزة |

**الثوابت:**

1. **القاعدةُ أوّلًا ثمّ المزوّد.** `request_provider_refund` يقفلُ صفَّ الدفعة (`for update`) ويشترطُ مديرًا في مدينتِها، ودفعةً
   `active` بمرجعٍ عندَ مزوّدٍ حقيقيّ، ولا استردادَ سابقًا، ولا محاولةً حيّة. نقرتانِ متزامنتانِ ⇒ نداءٌ واحدٌ للمزوّد.
2. **المفتاحُ من النموذج.** `admin-refund:<uuid>` يولَّدُ عندَ عرضِ النموذج؛ إعادةُ الإرسالِ بالمفتاحِ نفسِه تُعيدُ المحاولةَ نفسَها
   (`alreadyExists`)، وبمفتاحٍ مُعادٍ على دفعةٍ أخرى ⇒ `IDEMPOTENCY_KEY_REUSED`.
3. **لا يُصدَّقُ إلّا خادمُ المزوّد.** الويبهوكُ تنبيهٌ يُتحقَّقُ توقيعُه ثمّ يُعادُ الجلب؛ ما يُسجَّلُ هوَ لقطةُ `fetchRefund`،
   والمبلغُ والعملةُ يُطابَقانِ بالصفّ (`PROVIDER_REFUND_AMOUNT_MISMATCH`)، والنهائيُّ لا يتغيّر (`PROVIDER_REFUND_ALREADY_FINAL`).
4. **غيرُ المحسومِ لا يُسمّى فشلًا** (ADR 0200): يبقى `requested` بخطئه، والمُطابِقُ يسألُ قبلَ أن يُعيدَ — فلا استردادَ مزدوج.
5. **المُطابِق** `apps/workers/src/jobs/reconcile-provider-refunds.ts`: لكلِّ مدينةٍ كلَّ 300 ث، المحاولاتُ الحيّةُ الأقدمُ من 120 ث،
   50 في الدورة (`list_open_provider_refunds`).
6. **التدقيق.** `request_provider_refund` يكتبُ `provider_refund.requested` في `audit_logs` (سجلُّ `scripts/lib/audit-actions-registry.ts`)،
   والنجاحُ يمرُّ بـ`refund_subscription_payment` المدقَّقِ أصلًا؛ وكلُّ تحويلِ حالةٍ يحفظُ `provider_status` الخامَ و`last_error`.
7. **لا دفترَ هنا.** القيدُ الماليُّ والتسويةُ ملكُ Core (`W-7` · `DEP-CORE-002`): Move ينشرُ حدثَي
   `move.payment.provider_captured.v1` و`move.payment.provider_refunded.v1` عبرَ صندوقِ الصادرِ إلى Core حينَ يُدمَجُ عقدُهما هناك
   (قيدُ الانتظارِ في §٥)، ولا يحسبُ رصيدًا.

### نداءاتُ المزوّدَين (من الوثائقِ الرسميّة، 2026-12-11)

| | Tap | Moyasar |
| --- | --- | --- |
| الطلب | `POST /v2/refunds` بـ`charge_id` و`amount` (عشريّ) و`currency` و`reason` و`reference.merchant` (= معرّفُ المحاولة) و`reference.idempotent` (= المفتاح) و`metadata` و`post.url` — [Create a Refund](https://developers.tap.company/reference/create-a-refund) | `POST /v1/payments/{id}/refund` بـ`amount` (هللات) — [Refund Payment](https://docs.moyasar.com/api/payments/05-refund-payment) |
| المصادقة | `Authorization: Bearer <TAP_SECRET_KEY>` | Basic بالمفتاحِ السرّيّ |
| لا-تكرار | `reference.idempotent` — [Idempotency](https://developers.tap.company/docs/idempotency)؛ ويُعادُ الطلبُ بالمفتاحِ نفسِه | **لا مفتاحَ للاسترداد** (`given_id` لإنشاءِ الدفعاتِ وحدَها — [Idempotency](https://docs.moyasar.com/api/idempotency)): قراءةُ الدفعةِ قبلَ النداء، ونداءٌ واحدٌ بلا إعادة، وقراءةٌ بعدَ الخطأ؛ والمحاولةُ الحيّةُ الواحدةُ في القاعدةِ هيَ الضمان |
| القراءة | `GET /v2/refunds/{id}` أو `POST /v2/refunds/list` بالشحنةِ ومطابقةِ `reference.merchant` — [Retrieve](https://developers.tap.company/reference/retrieve-a-refund) · [List](https://developers.tap.company/reference/list-all-refunds) | `GET /v1/payments/{id}`: `status = refunded` و`refunded`/`refunded_at` |
| الويبهوك | `post.url` بترويسةِ `hashstring` (HMAC-SHA256) — [Webhook](https://developers.tap.company/docs/webhook) · [Refunds](https://developers.tap.company/docs/refunds) | حدثُ `payment_refunded` بـ`secret_token` — [Webhook Reference](https://docs.moyasar.com/api/other/webhooks/webhook-reference) |
| الحالات | REFUNDED/SUCCEEDED · PENDING/INITIATED/IN_PROGRESS/UNKNOWN · CANCELLED · FAILED/DECLINED/RESTRICTED (وكذا `RESTRICRTED` كما في الوثيقة) · TIMEDOUT/EXPIRED | `refunded` ⇒ نجاح؛ غيرُه بعدَ النداء ⇒ يبقى غيرَ محسومٍ للمُطابِق |

**الباب الإداريّ:** `POST /admin/payments/:id/provider-refund` (جلسةُ مسؤولٍ + CSRF، `reason_code` من قائمةٍ مغلقة، وسببٌ ومرجع) من صفحة
«المدفوعات» — يظهرُ النموذجُ لدفعةٍ `active` عندَ Tap/Moyasar بمرجعِ مزوّدٍ ولا محاولةَ حيّةً لها. الويبهوكُ يردُّ: `200 {kind:"refund"}`
بعدَ الحسم، `422 UNMATCHED_PROVIDER_REFUND` لاستردادٍ لم يبدأ من وصلة (مثلًا من لوحةِ المزوّدِ يدويًّا)، `503` حينَ لا مسارَ مُركَّبًا أو
فشلت القراءةُ فيُعيدُه المزوّد.

**الاختباراتُ الحاكمة:** `tests/integration/provider-refunds-http.test.ts` (عقدُ النداءاتِ والتوقيعِ والإخفاق على خادمٍ محاكًى)،
`tests/integration/provider-refunds-db.test.ts` (القيودُ والتزامنُ على PostgreSQL حقيقيّ)، `tests/unit/payment-webhook-refund.test.ts`،
`tests/unit/payment-admin-page.test.ts`، والتجهيزاتُ في `tests/fixtures/payment-providers/` (بشكلِ الوثائقِ، بلا بياناتِ بطاقات).
ومعها اختباراتُ الدفعِ القائمة: `tap-provider` · `moyasar-provider` · `payment-real-flow` · `payment-reconciliation` · `payment-lifecycle-matrix`
· `payment-provider-outage`. «حقيقيّ» هنا = PostgreSQL حقيقيّ وخادمُ مزوّدٍ محاكًى بعقدِه الموثَّق، لا حسابَ مزوّد.

## ٣. إضافةُ مزوّدٍ جديد (خطواتٌ مُلزِمة)

1. **الوثيقةُ قبلَ الشيفرة:** روابطُ API الرسميّة (الشحن، الويبهوك وتوقيعُه، الاسترداد وقراءتُه، لا-التكرار، الحالات، sandbox)
   بتاريخِها في حزمةِ العمل. لا يُفترَضُ سلوكٌ غيرُ موثَّق، وما لم توضّحْه الوثيقةُ يُسجَّلُ بندَ تحقّقٍ على sandbox.
2. **المحوّل** `packages/infrastructure/financial/<name>-provider.ts` يطبّقُ `PaymentProvider`: المبالغُ بوحداتٍ صغرى
   (`decimalToMinorUnits`)؛ `verifyWebhook` يرفضُ قبلَ أيِّ قراءةٍ إن غابَ التوقيعُ أو اختلف، بمقارنةٍ بزمنٍ ثابت، ويضعُ `kind`؛
   لا حالةَ من جسمِ الويبهوكِ وحدَه؛ `transactionId` في بياناتِ المزوّد؛ `idempotencyKey` يُمرَّرُ إن دعمَه المزوّد.
3. **الاسترداد** بـ`RefundCapablePaymentProvider`: `requestRefund` يُرسِلُ المفتاحَ إن دعمَه المزوّد، وإلّا نداءٌ واحدٌ بلا إعادةٍ مع
   قراءةٍ قبلَه وبعدَه (نمطُ Moyasar)؛ `fetchRefund` يعيدُ `ProviderRefundSnapshot` أو `null`؛ أخطاءُ HTTP بصيغةِ `<NAME>_HTTP_<code>`
   ليصنّفَها `isDefinitiveProviderRejection`؛ وخريطةُ حالاتِ المزوّدِ إلى الستِّ كاملةً (المجهولُ ⇒ `null` لا نجاح).
4. **المصنع:** اسمٌ في `PaymentProviderName`، وتحقّقُ الأسرارِ عندَ التركيب، و`withPaymentGuard`؛ وقيدُ `provider` في
   `request_provider_refund` يُوسَّعُ بهجرةٍ جديدةٍ (لا تعديلَ لهجرةٍ مطبّقة).
5. **مخرجُ الشبكة:** مُدخَلٌ في `egress-registry.ts` بالمضيفِ الحرفيِّ وموضعِ النداء (وإلّا يُسقِطُ `check-egress-boundary`).
6. **المتغيّرات:** في `render.yaml` بـ`sync: false` وفي `docs/render-deployment-vars.md` أسماءً بلا قيم.
7. **الاختبارات:** `tests/integration/<name>-provider.test.ts` بخادمٍ محاكًى (توقيعٌ صحيحٌ وخاطئٌ وغائب، شحن، قراءة، مهلة) وحالاتُ
   الاستردادِ كلُّها وإخفاقاتُه (4xx قاطع، 5xx/مهلةٌ غيرُ محسومة، مبلغٌ مختلف)، وتجهيزاتٌ في `tests/fixtures/payment-providers/`
   منسوخةٌ من شكلِ الوثيقةِ بلا بياناتِ بطاقات، وإدراجٌ في مصفوفةِ دورةِ الحياة.
8. **قبلَ الإنتاج:** تشغيلٌ على sandbox المزوّدِ بمفاتيحِ المالك (دفعٌ ناجحٌ وفاشل، ويبهوكٌ ضائعٌ تحسمُه التسوية، استردادٌ ناجحٌ ومرفوض)
   ودليلٌ مؤرَّخٌ تحتَ `docs/evidence/`، وتُستبدَلُ التجهيزاتُ بتسجيلاتٍ منه. بلا هذا الدليلِ لا يُكتَبُ «الدفعُ يعمل».

## ٤. مزوّدو السوقِ السعوديّ

المنفَّذُ في الشيفرة: **Tap** و**Moyasar** فقط. غيرُهما (مثلًا HyperPay وPayTabs وGeidea وSTC Pay) لم يُقيَّمْ ولم يُنفَّذ؛
اختيارُ المزوّدِ والتعاقدُ قرارُ المالك، ثمّ تُتبَعُ §٣.

## ٥. ما لا يُدَّعى (فجواتٌ مقيسةٌ في 2026-12-11)

- **لا sandbox ولا مزوّدَ حقيقيّ:** التجهيزاتُ بشكلِ الوثائقِ لا تسجيلات؛ مفتاحُ قائمةِ Tap في ردِّ `POST /v2/refunds/list`
  (`refunds`) لم يظهرْ في الوثيقة فيُتحقَّقُ منه على sandbox. **برسمِ المالك** (حسابٌ ومفاتيح).
- **فاتورةُ Moyasar المستضافة:** الدفعةُ بلا `provider_transaction_id` حتّى تأكيدِها، فلا يظهرُ نموذجُ الاستردادِ قبلَ ذلك.
- **لوحةُ الإدارةِ المستقلّة** (`apps/admin` حين تُشغَّلُ منفصلةً عن البوّابة) لا تُركِّبُ مسارَ الاسترداد فتُخفي النموذج؛ المسارُ في البوّابة.
- **استردادٌ من لوحةِ المزوّدِ يدويًّا** لا يُطابَقُ آليًّا (`422`)؛ يُسجَّلُ بالاستردادِ المحلّيِّ `provider_refund` بعدَ التحقّق.
- **الدفترُ ورسومُ المزوّدِ والتسويةُ البنكيّة** في Core (`src/modules/money`؛ `W-7` · `DEP-CORE-002`)؛ وحدثا Move إلى Core
  ينتظرانِ دمجَ عقدِهما في Core، والرسومُ والتسويةُ فجوةٌ مُعلَنةٌ هناك حتّى تُعرَفَ صيغةُ تقاريرِ المزوّدِ المتعاقَدِ معه.
