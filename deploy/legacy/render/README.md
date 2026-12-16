# أرشيفُ Render — مُتقاعِد (2026-12-16)

**الحالة:** مُتقاعِد. لا شيءَ في هذا المجلّدِ مخطّطُ نشرٍ نشط. **توجيهُ المالك:** Render مستبعَدٌ من الخطّةِ النهائيّةِ كلّيًّا؛ الهدفُ خادمٌ تملكُه وصلة (التعريفُ الحاليّ في [`deploy/casaos`](../../casaos/README.md)).

## ما نُقِلَ إلى هنا ولماذا

| الملفُّ هنا | موضعُه السابق (حتّى `main@814c45f`) | ما كانَ يفعل |
|---|---|---|
| `render.yaml.retired` | `render.yaml` (الجذر) | Render Blueprint: خدمةُ `waslah-gateway` (Docker) وموقعُ `waslah-miniapp` الساكن ومتغيّراتُهما |
| `render.staging.yaml.retired` | `deploy/staging/render.staging.yaml` | مخطّطُ staging المشتقُّ آليًّا منه (F9-01 · ADR 0206) |
| `gateway-keep-alive.yml.retired` | `.github/workflows/gateway-keep-alive.yml` | سيرُ عملٍ يدويٌّ (`workflow_dispatch` فقط منذ WR-17) يطلبُ `https://waslah-gateway.onrender.com/health` |

- **FACT:** Render يكتشفُ Blueprint افتراضيًّا من `render.yaml` في جذرِ المستودع، وحذفُ تعريفٍ من الملفِّ لا يحذفُ موردَه في Render ([Render — Blueprints](https://render.com/docs/infrastructure-as-code)). فبقاءُ الملفِّ في الجذرِ يُبقي ربطًا أو مزامنةً جديدةً ممكنةً تُنشئُ موارد؛ ونقلُه يُغلقُ هذا البابَ من جهةِ المستودع.
- **FACT:** النقلُ لا يمسُّ أيَّ حسابٍ أو موردٍ في Render؛ لم يُتّصَل بـRender في هذا التغيير. إن كانت هناك موارد قائمةٌ في حسابِ Render فإزالتُها إجراءُ مالكٍ خارجَ المستودع.
- البايتاتُ محفوظةٌ (أُضيفَ إلى رأسِ `render.yaml.retired` إعلانُ تقاعدٍ تعليقيٌّ فقط)، والتاريخُ الكاملُ في `git log --follow`.

## لماذا لم تُحذَف الحواجز

ستّةُ حواجز تقرأُ هذا المانيفستَ لتحرسَ ثوابتَ ما زالت صحيحةً على أيِّ مضيف: نسخةٌ واحدةٌ لكلِّ خدمة (R-17/F5-04/F5-08)، ميزانيّةُ اتّصالاتِ القاعدة (ADR 0056)، انحرافُ أسماءِ متغيّراتِ البيئة، الأصلُ الواحدُ للأصول، أمانُ التراجع، واشتقاقُ staging. صارَ مسارُها ثابتًا واحدًا في [`scripts/lib/retired-render-manifest.ts`](../../../scripts/lib/retired-render-manifest.ts) ولم يُضعَف أيُّ اختبار.

**عملٌ لاحق (مفتوح):** نقلُ هذه الحواجزِ لتقرأَ تعريفَ الخادمِ المملوكِ (`deploy/casaos/compose.gateways.yml` وما يليه) بدلَ المانيفستِ المتقاعد، ثمّ حذفُ هذا الأرشيف.

## ما بقيَ نصًّا يذكرُ Render (لم يُغيَّر هنا)

- `deploy/watchdog/setup.sql` هدفُه الافتراضيُّ `waslah-gateway.onrender.com` — يعملُ في Supabase `pg_cron`؛ لم يُنفَّذ شيءٌ على أيِّ مشروعِ Supabase (قراءةٌ نصّيّةٌ فقط).
- `.env.example` وتعليقاتٌ في الشيفرة وبعضُ الاختباراتِ تستعملُ `*.onrender.com` قيمًا مثاليّة.
- الوثائقُ التاريخيّة (`docs/render-deployment-vars.md`، `docs/ops/free-tier-keep-alive.md`، ADRs) بقيَت سجلًّا، ووُسِمَت بإحالةٍ إلى هذا الملف.

**الحارس:** [`tests/unit/render-blueprint-retired.test.ts`](../../../tests/unit/render-blueprint-retired.test.ts) يفشلُ إن عادَ `render.yaml` إلى الجذر، أو ظهرَ مخطّطُ Render نشطٌ تحتَ `deploy/`، أو طرقَ سيرُ عملٍ `onrender.com`.
