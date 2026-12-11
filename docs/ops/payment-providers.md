# مزوّدو الدفع — الطبقةُ القائمة، وإضافةُ مزوّد، وما لا يُدَّعى

> **الحالة (2026-12-11):** طبقةٌ مجرَّدةٌ منفَّذةٌ ومختبَرةٌ آليًّا بمزوّدَين (Tap · Moyasar) ومسارٍ يدويّ.
> **لا دفعَ إنتاجيٌّ مُثبَت:** لم يجرِ تعاقدٌ ولا اختبارٌ حقيقيٌّ مع أيِّ مزوّدٍ بعد (قرارٌ ومفاتيحُ برسمِ المالك).
> لا بياناتِ بطاقاتٍ في النظام: الدفعُ عبرَ صفحةِ المزوّد (`checkoutUrl`) ولا يمرُّ رقمُ بطاقةٍ ولا CVV بخوادمنا.

## ١. الطبقةُ كما هي في الشيفرة

| المكوّن | الموضع | ما يضمنه |
| --- | --- | --- |
| المنفذ `PaymentProvider` | `packages/application/financial/ports.ts` | ثلاثُ قدراتٍ فقط: `chargeSubscription` (يعيدُ `providerTransactionId` و`checkoutUrl`)، `verifyWebhook(rawBody, headers)` (أصالةُ الجسمِ الخام)، `fetchTransaction` (إعادةُ قراءةٍ إلزاميّةٌ من خادمِ المزوّدِ قبلَ أيِّ تغييرِ حالة) |
| `RefundCapablePaymentProvider` | الملفُّ نفسُه | قدرةٌ مستقلّةٌ لا يعلنُها المنفذُ الأساسيُّ عمدًا — **لا مزوّدَ يطبّقُها اليوم** (انظر §٤) |
| المصنع | `packages/infrastructure/financial/payment-provider-factory.ts` | `PAYMENT_PROVIDER` = `tap` · `moyasar` · `manual`؛ نقصُ أيِّ سرٍّ أو رابطٍ يُسقِطُ التركيبَ عندَ الإقلاع لا عندَ أوّلِ دفعة؛ اسمٌ مجهولٌ ⇒ `UNKNOWN_PAYMENT_PROVIDER` |
| الحاجز | `packages/infrastructure/financial/payment-guard.ts` | قاطعُ دائرةٍ وحدُّ تزامنٍ ومهلةٌ في موضعٍ واحد؛ المهلةُ `PAYMENT_TIMEOUT_INDETERMINATE_*` لا «فشل» (ADR 0200) |
| Tap | `packages/infrastructure/financial/tap-provider.ts` | توقيعُ الويبهوك: ترويسةُ `hashstring` = HMAC-SHA256 بالمفتاحِ السرّيِّ على حقولِ الشحنة، مقارنةٌ بزمنٍ ثابت |
| Moyasar | `packages/infrastructure/financial/moyasar-provider.ts` | `secret_token` في جسمِ الويبهوك يُقارَنُ بزمنٍ ثابتٍ مع `MOYASAR_WEBHOOK_SECRET` |
| `manual` | المصنع | لا شبكةَ ولا ويبهوك؛ التفعيلُ قرارُ دعمٍ عبرَ RPC مع سجلِّ تدقيق |
| لا-تكرار | `supabase/migrations/20260811150000_payment_core.sql` | `payment_transactions.idempotency_key` بفهرسٍ فريد، ويُمرَّرُ إلى المزوّد |
| مسارُ الويبهوك | `apps/gateway/src/routes/payment-webhook.ts` (`POST /webhook/payment`، حدُّه في `apps/gateway/src/index.ts`) | حدٌّ لكلِّ عنوانٍ (`limiterFor`)، ثمّ `verifyWebhook` ثمّ `fetchTransaction` قبلَ التأكيد |
| التسوية | `packages/application/financial/reconcile-pending-payments.ts` | الدفعاتُ المعلّقةُ تُعادُ قراءتُها من المزوّد وتُحسَم حينَ يضيعُ الويبهوك |
| الاسترداد | `packages/application/financial/refund-payment.ts` + `refund_subscription_payment` | استردادٌ واحدٌ لكلِّ دفعة، لا يتجاوزُ المدفوع، والجزئيُّ مرفوضٌ صراحةً (F8-06)؛ الوجهةُ `wallet_credit` أو `provider_refund` |
| مخرجُ الشبكة | `packages/shared/wasla/egress-registry.ts` | `api.tap.company` و`api.moyasar.com` وحدَهما، بصنفِ `COMMERCIAL_PENDING_HANDOVER` (يُنقَلانِ إلى CORE في `W-7`) |
| المتغيّرات | `render.yaml` · `docs/render-deployment-vars.md` | `PAYMENT_PROVIDER` · `TAP_SECRET_KEY` · `TAP_REDIRECT_URL` · `TAP_POST_URL` · `MOYASAR_SECRET_KEY` · `MOYASAR_WEBHOOK_SECRET` · `MOYASAR_CALLBACK_URL` · `MOYASAR_SUCCESS_URL` · `MOYASAR_BACK_URL` (أسماءٌ بلا قيم) |

الاختباراتُ الحاكمة: `tests/integration/tap-provider.test.ts` · `moyasar-provider.test.ts` · `payment-real-flow.test.ts`
· `payment-reconciliation.test.ts` · `payment-lifecycle-matrix.test.ts` · `payment-provider-outage.test.ts`،
و`scripts/check-payment-lifecycle-matrix.ts`. «real-flow» يعني PostgreSQL حقيقيًّا وخادمَ مزوّدٍ محاكًى بعقدِه
الموثَّق، لا حسابَ مزوّدٍ حقيقيًّا.

## ٢. إضافةُ مزوّدٍ جديد (خطواتٌ مُلزِمة)

1. **التحقّقُ من المزوّدِ قبلَ الشيفرة:** وثيقةُ API الرسميّة (الشحن، الويبهوك وتوقيعُه، الاسترداد، إعادةُ القراءة،
   بيئةُ sandbox) مقتبسةٌ برابطٍ وتاريخٍ في حزمةِ العمل. لا يُفترَضُ سلوكٌ غيرُ موثَّق.
2. **المحوّل** `packages/infrastructure/financial/<name>-provider.ts` يطبّقُ `PaymentProvider` بالقواعد:
   المبالغُ بوحداتٍ صغرى (`decimalToMinorUnits`)؛ `verifyWebhook` يرفضُ قبلَ أيِّ قراءةٍ إن غابَ التوقيعُ أو اختلف،
   بمقارنةٍ بزمنٍ ثابت؛ لا تُغيَّرُ حالةٌ من جسمِ الويبهوكِ وحدَه بل بعدَ `fetchTransaction`؛ `transactionId` يُرسَلُ في
   بياناتِ المزوّدِ ليثبتَ الملكيّة؛ `idempotencyKey` يُمرَّرُ إن دعمَه المزوّد.
3. **الاسترداد:** لا يُضافُ `refund` شكليّ. إن وثّقَ المزوّدُ واجهةَ استرداد ⇒ `RefundCapablePaymentProvider` باختبارِ
   عقدٍ وsandbox؛ وإلّا يبقى `provider_refund` إجراءً يدويًّا موثَّقًا.
4. **المصنع:** اسمٌ جديدٌ في `PaymentProviderName`، وتحقّقُ اكتمالِ الأسرارِ عندَ التركيب، والتغليفُ بـ`withPaymentGuard`.
5. **مخرجُ الشبكة:** مُدخَلٌ في `egress-registry.ts` بالمضيفِ الحرفيِّ وموضعِ النداء (وإلّا يُسقِطُ `check-egress-boundary`).
6. **المتغيّرات:** في `render.yaml` بـ`sync: false` وفي `docs/render-deployment-vars.md` أسماءً بلا قيم.
7. **الاختبارات:** ملفُّ `tests/integration/<name>-provider.test.ts` بخادمٍ محاكًى بعقدِ المزوّد (توقيعٌ صحيحٌ وخاطئٌ
   وغائب، شحنٌ، إعادةُ قراءة، مهلة)، وإدراجُه في مصفوفةِ دورةِ الحياة.
8. **قبلَ الإنتاج:** تشغيلٌ على sandbox المزوّدِ بمفاتيحِ المالك (رحلةُ دفعٍ ناجحةٌ وفاشلةٌ وويبهوكٌ ضائعٌ تحسمُه التسوية)
   ودليلٌ مؤرَّخٌ تحتَ `docs/evidence/`. بلا هذا الدليلِ لا يُكتَبُ «الدفعُ يعمل».

## ٣. مزوّدو السوقِ السعوديّ

المنفَّذُ في الشيفرة: **Tap** و**Moyasar** فقط. غيرُهما (مثلًا HyperPay وPayTabs وGeidea وSTC Pay) لم يُقيَّمْ ولم
يُنفَّذ، ولا يُفترَضُ عنه شيء؛ اختيارُ المزوّدِ والتعاقدُ (ومتطلّباتُ مدى وApple Pay لديه) قرارُ المالك، ثمّ تُتبَعُ §٢.

## ٤. ما لا يُدَّعى (فجواتٌ مقيسةٌ في 2026-12-11)

- **لا استردادَ عبرَ واجهةِ المزوّد:** `RefundCapablePaymentProvider` بلا تطبيق؛ `provider_refund` يُسجِّلُ الاستردادَ
  ويُقفلُ الدفعةَ في القاعدة، والتحويلُ الفعليُّ عندَ المزوّدِ إجراءٌ يدويٌّ من لوحتِه. يُغلَقُ بعدَ التعاقدِ وsandbox (§٢-3).
- **لا اختبارَ مع مزوّدٍ حقيقيّ** ولا مفاتيحَ في أيِّ بيئة؛ الإنتاجُ بلا `PAYMENT_PROVIDER` ⇒ لا دفعَ إلكترونيّ.
- **دفترُ الأستاذِ ورسومُ المزوّدِ والتسويةُ البنكيّة:** دفترُ القيودِ المزدوجةِ في CORE (`src/modules/money`: محافظ،
  تفويضاتٌ capture/void/refund، `core.payment.*`)؛ والنقلُ إليه مسجَّلٌ (`W-7` · `DEP-CORE-002`). مطابقةُ كشفِ
  التسويةِ البنكيِّ ورسومِ المزوّدِ لا تُنفَّذُ قبلَ معرفةِ صيغةِ تقاريرِ المزوّدِ المتعاقَدِ معه.
