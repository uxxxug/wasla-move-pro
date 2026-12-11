# لقطاتُ ردودِ مزوّدي الدفع (WR-84)

لقطاتٌ **بشكلِ الردِّ المنشورِ في التوثيقِ الرسميّ** لا ردودٌ حقيقيّة: لا حسابَ ولا مفتاحَ
ولا بطاقةَ وراءها، والمعرّفاتُ والمبالغُ مُختلَقةٌ للاختبار. كلُّ ملفٍّ يذكرُ مصدرَه في
`_source`، ويُقرأُ في `tests/integration/provider-refunds-http.test.ts` فيُقدِّمُه خادمٌ
محلّيٌّ (`Bun.serve`) للمحوّلِ الحقيقيّ.

| الملف | المصدر |
|---|---|
| `tap-refund-pending.json` · `tap-refund-refunded.json` · `tap-refund-list.json` | https://developers.tap.company/docs/refunds · https://developers.tap.company/reference/list-all-refunds |
| `moyasar-payment-paid.json` · `moyasar-payment-refunded.json` | https://docs.moyasar.com/api/payments/05-refund-payment |
| `moyasar-webhook-payment-refunded.json` | https://docs.moyasar.com/api/other/webhooks/webhook-reference |

حينَ تُتاحُ بيئةُ sandbox بمفاتيحِ المالك تُستبدَلُ هذه اللقطاتُ بردودٍ مسجَّلةٍ منها (بعدَ
حذفِ أيِّ معرّفِ عميلٍ أو بطاقة) — وهذا بندٌ ميدانيٌّ لا يُدَّعى منجَزاً هنا.
