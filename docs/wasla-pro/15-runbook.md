# ١٥ — التشغيلُ والتطويرُ والاختبار: أوامرُ تعملُ من الصفر

كلُّ ما هنا شُغِّلَ فعلاً في هذه البيئةِ على الأقلِّ مرّةً واحدةً بتاريخ
2026-12-04، ما لم يُكتَبْ بجانبِه «لم يُشغَّل». والأمرُ الذي لم يُشغَّلْ مكتوبٌ
بصدقٍ لأنّ أمراً لا يعملُ في دليلِ تشغيلٍ أسوأُ من غيابِ الدليل.

## المتطلّباتُ المشتركة

| الأداةُ | النسخةُ المقيسة | لماذا |
| --- | --- | --- |
| Node | ٢٠.٢٠.٢ | CORE (وMARKET يشترطُ ≥ ٢٠) |
| npm | ١٠.٨.٢ | CORE |
| bun | ١.٤.٥ | MOVE وMOVE Pro |
| pnpm | ٩.١٥.٩ | MARKET (مُثبَّتةٌ في `packageManager`) |
| PostgreSQL | ١٨.٦ | CORE وقاعدةُ اختبارِ MOVE |

---

## CORE — `uxxxug/wasla-core`

```bash
sudo pg_ctlcluster 18 main start
createdb wasla_core
export DATABASE_URL="postgres://postgres:postgres@localhost:5432/wasla_core"

npm ci
npm run db:up          # ٢٣ هجرةً — مقيس: ٢٣/٢٣
npm run typecheck      # نظيف
npm test               # مقيس: ١٥٩٨ ناجحاً، ٠ فاشل
npm run build          # يُنتِج dist/

node dist/server.js    # API على 8080 (شغِّلْه في الخلفيّةِ أو في طرفيّةٍ ثانية)
node dist/relay.js     # صندوقُ الصادرِ + الوارد + التسليم + الإشعار
```

التحقّق:

```bash
curl -s localhost:8080/health   # {"status":"ok"}
curl -s localhost:8080/ready    # {"status":"ready","persistence":"postgres","outbox_pending":0}
```

أوّلُ مستأجرٍ وأوّلُ رمزِ خدمةٍ (لا طريقَ عبرَ HTTPِ لهذا، بقرارٍ أمنيّ):

```bash
node dist/platform/bootstrap/organization-main.js --key platform --name "Wasla Platform" --country SA
npm run bootstrap:credential -- --service-name wasla-move --organization <id>
npm run bootstrap:credential -- --service-name wasla-market --organization <id>
npm run bootstrap:credential -- --service-name operator-live --organization <id> --roles platform_admin
```

ملاحظةٌ مقيسة: `npm run bootstrap:credential` يعملُ عبرَ `vite-node` على المصدر،
فلا يحتاجُ `build` قبلَه؛ أمّا `organization-main.js` فيحتاجُ `build`.

---

## MOVE Pro — `uxxxug/wasla-move-pro`

```bash
bun install
bun run typecheck      # مقيس: نظيف (٩.٥ ثانية)
bun test               # مقيس: ٩٤٦٢ ناجحاً · ٢٣٤٥ متخطّى · ٠ فاشل بعدَ إصلاحِ batch31
bun run lint           # مقيس: ٢٦٢٠ ملفّاً، نظيف
```

حزمةُ الحرّاسِ كاملةً:

```bash
bun run ci             # لم يُشغَّلْ كاملاً في هذه البيئة (١٣٢ أمراً) — البندُ R-07
```

الاختباراتُ التي تحتاجُ قاعدةً (منطقةُ التأجيل) — **قاعدةُ اختبارٍ منفصلة، لا
قاعدةُ المنتج**:

```bash
createdb wasla_move_it
psql -d wasla_move_it -c "create role anon nologin; create role authenticated nologin; create role service_role nologin;"
for f in deferred/core-integration/migrations/*.sql; do
  psql -d wasla_move_it -v ON_ERROR_STOP=1 -q -f "$f"
done

TEST_DATABASE_URL="postgres://postgres:postgres@localhost:5432/wasla_move_it" \
  bun test deferred/core-integration/tests   # مقيس: ٥٦ ناجحاً، ٠ فاشل (٦٠ متخطّى بلا قاعدة)
```

الدليلُ الحيّ مع CORE:

```bash
CORE_BASE_URL=http://localhost:8080 \
CORE_EVENTS_BASE_URL=http://localhost:8080 \
CORE_MOVE_TOKEN=… CORE_MARKET_TOKEN=… CORE_OPERATOR_TOKEN=… \
CORE_INBOUND_SIGNING_SECRET=<≥٣٢ محرفاً> CORE_ORGANIZATION_ID=<id> \
MOVE_DATABASE_URL=postgres://…/wasla_move_it \
bun run live:core-interop     # مقيس: ١٠ خطواتٍ، failures: 0
```

---

## MARKET — `uxxxug/wasla-market`

```bash
sudo npm i -g pnpm@9   # إن لم تكن موجودة
pnpm install --frozen-lockfile

pnpm typecheck         # مقيس: نظيف (كلُّ الحزمِ والخدمات)
pnpm test              # يُقاسُ في [سجلِّ الاختبار](14-test-log.md)
pnpm build             # لم يُشغَّلْ في هذه الجلسة
pnpm verify            # لم يُشغَّلْ في هذه الجلسة
```

`pnpm test` يشغّلُ `scripts/run-tests.sh` على كلِّ مساحةِ العمل. الأرقامُ في
سجلِّ الاختبارِ منقولةٌ من تشغيلٍ حقيقيٍّ انتهى بنجاح.

---

## MOVE الأصليُّ — `uxxxug/waslah-move` (قراءةٌ فقط)

```bash
git clone https://github.com/uxxxug/waslah-move
cd waslah-move && bun install && bun run typecheck && bun test
```

يجوزُ استنساخُه وبناؤه واختبارُه **للقراءةِ والمقارنة**. ولا يجوزُ — بنصِّ الأمرِ
— فتحُ فرعٍ فيه، ولا دفعُ التزام، ولا فتحُ طلبِ دمج، ولا نشرٌ منه.

---

## ترتيبُ التشغيلِ الصحيحُ للوصل

1. CORE: قاعدةٌ → هجراتٌ → `build` → `server` + `relay`.
2. المستأجرُ ثمَّ الرموزُ الثلاثة.
3. MOVE: قاعدةُ اختبارٍ → هجراتُ التأجيل → اختباراتُ التأجيل (٤٥).
4. الدليلُ الحيّ (١٠ خطوات).
5. إن فشلَ الدليلُ: اقرأْ `failures` في JSON؛ كلُّ خطوةٍ تحملُ `detail` كاملاً من
   الطرفِ الذي فشل.

## أعطالٌ محتملةٌ وحلُّها المقيس

| العَرَضُ | السببُ | الحلُّ |
| --- | --- | --- |
| `role "anon" does not exist` عندَ هجرةِ التأجيل | أدوارُ Supabase غيرُ موجودةٍ في Postgres عاديّ | أنشِئْها فارغةً كما في الأمرِ أعلاه (مقيس) |
| الدليلُ يتوقّفُ عندَ «مهمّةٌ واردة» | `relay` غيرُ مشغَّلٍ، أو `NODE_TLS_REJECT_UNAUTHORIZED` غيرُ مضبوط | شغِّلِ الـrelay بالمتغيّرِ في البيئةِ المحلّيّةِ فقط |
| `403` عندَ تسجيلِ الاشتراك | الرمزُ ليسَ `platform_admin` | أعِدْ توليدَ الرمزِ بـ`--roles platform_admin` |
| `400` عندَ إيداعِ `market.order.created` | حقلٌ زائدٌ أو `requested_service` فارغٌ | العقدُ `additionalProperties: false`؛ احذفِ الزائد |
| `first_delivery` يبقى `true` في الإعادة | تُرسِلُ `event_id` جديداً كلَّ مرّة | أعِدْ إرسالَ **نفسِ** `event_id` |

## ما لا يُثبِتُه هذا الدليل

لا يُثبِتُ أنّ الأوامرَ تعملُ على نظامٍ آخرَ (macOS، Windows، إصدارُ Postgres
آخر). ولا يُثبِتُ أنّ `pnpm build`/`verify` و`bun run ci` تعملُ: **لم تُشغَّل**،
وهذا مكتوبٌ صريحاً لا مُخفى.

## استعادةُ نسخةٍ احتياطيّةٍ: الترميزُ أوّلاً (مقيس 2026-12-07)

عَرَضٌ مقيسٌ في تمرينِ `P-1.3`: استعادةُ أرشيفٍ UTF-8 في عنقودٍ افتراضيه `SQL_ASCII` تفشلُ بـ
`COPY failed for table "city_service_areas": invalid byte sequence for encoding "UTF8"` —
أي أنّ النصَّ العربيَّ أوّلُ ما ينكسر، والسببُ ليس الأرشيفَ بل **قاعدةَ الاستعادة**.

| السبب | الحلُّ |
| --- | --- |
| الهدفُ أُنشئ بترميزِ العنقودِ الافتراضيِّ لا بترميزِ المصدر | البصمةُ تقرأُ `pg_encoding_to_char(encoding), datcollate, datctype`، والهدفُ يُنشَأُ بـ`create database … template template0 encoding '<enc>' locale '<collate>'` |
| مصدرٌ غيرُ UTF8 | لا تُفرَضُ سياسةُ UTF8: الترميزُ يُنسَخُ كما هو، وإلّا فشلت الاستعادةُ على بياناتٍ سليمةٍ أصلًا |

**الحدودُ المعلَنة:** القياسُ تمَّ على 10.7 م.ب و200,000 صفٍّ و121 جدولاً (5.15 ثانية إجمالاً)، لا على حجمِ
الإنتاج؛ ولم يُقس مسارُ zstd/التشفير، ولم يُطبَّق كشفُ الأدوار على قاعدةِ الاستعادة، والمسارُ الدوريُّ في
CI غيرُ موصولٍ بعد. التفصيلُ والدليلُ في `docs/evidence/architecture/P-1.3-restore-drill-20261207.md`.
