# ١٧ — الدليلُ الحيّ: MOVE وCORE على خادمٍ يعمل

هذه الوثيقةُ ليستَ شرحاً لِما ينبغي أن يحدث. هيَ **تقريرُ تشغيلٍ** لسكربتٍ واحدٍ
(`scripts/live/core-interop-live.ts`) على خادمِ CORE حقيقيٍّ وقاعدةِ MOVE
حقيقيّةٍ، بتاريخ 2026-12-04، في هذه البيئة.

وقبلَها كانَ الوضعُ: الوصلُ محجوبٌ بـ`DEP-CORE-007` — «لا بيئةَ CORE ولا رمزَ
خدمةٍ لـMOVE» — والاختباراتُ القائمةُ تُثبِتُ مطابقتَنا لعقدٍ **مكتوب**، لا قبولَ
CORE لِما نُرسِل. اليومَ صارَ عندنا الثاني.

## ما شُغِّلَ بالضبط

| المكوّنُ | ما هوَ | كيفَ شُغِّل |
| --- | --- | --- |
| CORE API | `node dist/server.js` على `:8080`، Postgres 18.6 | `npm run build` ثمَّ التشغيل |
| CORE relay | `node dist/relay.js` — صندوقُ صادرٍ + وارد + تسليم + إشعار، كلَّ ثانية | نفسه |
| المستأجرُ | `2e47b85e-48c6-4aa2-b4d2-0142f0e1a89f` | `organization-main.js --key platform` |
| رموزُ الخدمات | `wasla-move` · `wasla-market` (دورُ `service`) · `operator-live` (دورُ `platform_admin`) | `bootstrap:credential` |
| قاعدةُ MOVE | `wasla_move_it` — هجراتُ `W-4`/`W-5` الستُّ مطبَّقة | `psql -f` لكلِّ ملفّ |
| المستمعُ المحلّيُّ | بابُ MOVE الحقيقيُّ (`apps/gateway/src/routes/core-event-intake.ts`) على HTTPS بشهادةٍ ذاتيّةٍ مؤقّتة | `Bun.serve({tls})` |

## الخطواتُ العشرُ ونتائجُها

```
✓ الخادمُ المحلّيُّ يستقبلُ HTTPS
✓ تسجيلُ اشتراكِ التسليمِ عندَ CORE
✓ MARKET يُودِعُ market.order.created في CORE
✓ CORE ← MOVE: تنفيذٌ مُوقَّعٌ صارَ مهمّةً في القاعدة
✓ صندوقُ الواردِ قَيَّدَ الحدثَ المُستهلَك
✓ قبولُ المهمّةِ يُنتِجُ حدثاً صادراً
✓ MOVE → CORE: دورةُ التسليمِ الحقيقيّةُ أودَعَت الحدثَ وقَبِلَ CORE
✓ لا صفَّ صادراً معلَّقاً بعدَ التسليم
✓ إعادةُ إرسالِ الحدثِ نفسِه: CORE يقولُ ليسَ أوّلَ تسليمٍ
✓ ولا مهمّةَ ثانيةً في القاعدة

"failures": 0
```

### التفاصيلُ التي تُهِمّ

| القياسُ | القيمةُ المقيسة |
| --- | --- |
| `market.order.created` → CORE | `202 {accepted: true, first_delivery: true}` |
| `fulfillment.status` في CORE بعدَ قبولِ MOVE | `dispatched` |
| المهمّةُ في MOVE | `state=coordinating` ثمَّ `assigned` بعدَ القبول |
| `core_event_inbox` | صفٌّ واحدٌ بـ`event_id` مُقيَّد |
| `move_event_outbox` بعدَ الشحن | `delivered_at` مملوء، **٠ صفوفٍ معلّقة** |
| `event_delivery` عندَ CORE | `status=delivered`, `attempts=1`, `last_status=200` |
| إعادةُ نفسِ `event_id` | `202 {first_delivery: false}`، وعددُ المهامِّ لم يتغيّر (١ → ١) |

وما يُقرأُ من `outbox` عِنْدَ CORE بعدَ التشغيلين (تشغيلُ التحقُّقِ ثمَّ تشغيلُ
الدليل):

```
core.fulfillment.created      outbox    2
core.fulfillment.dispatched   outbox    1
core.identity.verified        outbox    3
market.order.created          inbound   2
move.job.accepted             inbound   2
```

`core.fulfillment.dispatched` في الصادرِ هوَ الدليلُ الأقوى: **CORE لم يكتفِ
بتسجيلِ حدثِ MOVE، بل ترجمَه إلى تغييرِ حالةٍ في نطاقِه** — أي أنّ الحدثَ عُومِلَ
كمُدخَلٍ حقيقيٍّ لا كسجلٍّ ملقى.

## ما كانَ يمكنُ أن يمرَّ كاذباً — ولم يمرّ

| الفخُّ | كيفَ مُنِعَ |
| --- | --- |
| توقيعٌ على كائنٍ يُعادُ تركيبُه | البابُ يقرأُ البايتاتِ خاماً ويُوقِّعُ عليها قبلَ فكِّ JSON |
| «نجاحٌ» بلا تغييرِ حالة | الشروطُ تُقرأُ من القاعدة (`operational_jobs`, `fulfillment`)، لا من ردِّ HTTP |
| نجاحٌ لأنّ الخادمَ يردُّ على أيِّ شيء | تسجيلُ الاشتراكِ يشترطُ `201`، والإيداعُ يشترطُ `202`، والفرقُ بينهما يُفشِلُ الخطوة |
| «الإسلامُ يعمل» بلا اختبارٍ | إعادةُ نفسِ `event_id` تُقاسُ بجوابِ CORE **وبعددِ الصفوف** معاً |

## كيفَ تُعيدُه بنفسِك

```bash
# ١) CORE
cd core && npm ci && npm run build
sudo pg_ctlcluster 18 main start
createdb wasla_core   # ثمَّ
DATABASE_URL=… npm run db:up

# ٢) قاعدةُ MOVE للاختبار
createdb wasla_move_it
psql -d wasla_move_it -c "create role anon nologin; create role authenticated nologin; create role service_role nologin;"
for f in move-pro/deferred/core-integration/migrations/*.sql; do psql -d wasla_move_it -v ON_ERROR_STOP=1 -f "$f"; done

# ٣) المستأجرُ والرموز
DATABASE_URL=… node dist/platform/bootstrap/organization-main.js --key platform --name "Wasla Platform" --country SA
DATABASE_URL=… npm run bootstrap:credential -- --service-name wasla-move   --organization <id>
DATABASE_URL=… npm run bootstrap:credential -- --service-name wasla-market --organization <id>
DATABASE_URL=… npm run bootstrap:credential -- --service-name operator-live --organization <id> --roles platform_admin

# ٤) التشغيل
DATABASE_URL=… node dist/server.js &              # API
DATABASE_URL=… NODE_TLS_REJECT_UNAUTHORIZED=0 node dist/relay.js &   # relay

# ٥) الدليل
cd move-pro && CORE_BASE_URL=http://localhost:8080 CORE_EVENTS_BASE_URL=http://localhost:8080 \
  CORE_MOVE_TOKEN=… CORE_MARKET_TOKEN=… CORE_OPERATOR_TOKEN=… \
  CORE_INBOUND_SIGNING_SECRET=<٣٢ محرفاً على الأقلّ> CORE_ORGANIZATION_ID=<id> \
  MOVE_DATABASE_URL=postgres://…/wasla_move_it  bun run live:core-interop
```

`NODE_TLS_REJECT_UNAUTHORIZED=0` **محلّيٌّ فقط**، لأنّ شهادةَ المستمعِ ذاتيّة.
وفي الإنتاجِ شهادةٌ حقيقيّةٌ ويُحذَفُ المتغيّرُ ألبتّة.

## ما لا يُثبِتُه هذا الدليل

- **لا يُثبِتُ الصمود:** تسليمٌ واحدٌ ناجحٌ من أوّلِ محاولةٍ لا يقولُ شيئاً عن
  سلوكِ النظامِ تحتَ انقطاعٍ أو حمل. جدولُ الإعادةِ مُختبَرٌ في الحزمة (٤٥ حالةً
  في منطقةِ التأجيل)، ولم يُجرَّبْ حيّاً بإخفاقٍ مزروع.
- **لا يُثبِتُ الإنتاج:** لا شهادةَ حقيقيّةً، ولا نطاقاً، ولا حدودَ معدَّلٍ
  مُعايَرةً لحركةٍ حقيقيّة.
- **لا يُثبِتُ أنّ MARKET تعملُ حيّاً:** دورُها هنا كانَ إيداعَ حدثٍ واحدٍ
  بالعقدِ الصحيح. خادمُ MARKET الكاملُ لم يُشغَّلْ ولا استُدعِيَ من CORE.
- **لا يُثبِتُ أنّ الخطواتِ ٨–١٠** (إتمامٌ، تسويةٌ ماليّةٌ، إشارةُ تقييمٍ) تعملُ
  حيّاً. مقيسٌ: ١–٧.
- **لا يُثبِتُ أنّ الأرقامَ قابلةٌ للتكرارِ أبداً:** التوقيتُ والمنافذُ تتغيّر،
  والناتجُ الذي يُعادُ هو **نفسُ الخطواتِ ونتائجُها**، لا نفسُ المعرّفات.

## زيادةٌ 2026-12-06 — الاتّجاهُ المعاكس: CORE → MOVE لربطِ الهويّة

قيسَ اتّجاهٌ لم يُقَسْ هنا من قبل: CORE يُسلِّمُ حدثاً **من صندوقِ صادرِه** بعاملِ
تسليمِه الحقيقيِّ (`relay`) موقَّعاً إلى بابِ MOVE على HTTPS، فيُطبِّقُه MOVE على قاعدتِه.
الحدثُ `core.identity.linked`، والرحلةُ MOVE → CORE → MOVE كاملةً ٩/٩ في 1735ms،
وتسليمُ CORE `delivered` بردِّ 200 من المحاولةِ الأولى. التفصيلُ وحدودُه في
[١٩](19-identity-link.md). ولا يُثبِتُ الصمودَ تحتَ انقطاع: لم يُزرَعْ إخفاق.
