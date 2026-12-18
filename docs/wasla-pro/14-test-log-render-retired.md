# سجلُّ اختبارِ `render-blueprint-retired` — لا مخطّطَ Render نشطًا

> مُقسَّمٌ من [`14-test-log.md`](14-test-log.md) في 2026-12-18: دمجُ main `45d6e3e2` في هذا الفرعِ أوصلَ السجلَّ إلى 402 سطرًا وسقفُ الوثيقةِ الجديدةِ 400 (`scripts/check-docs-budget.ts`).
> نُقِلَ المدخلُ كما هوَ بلا تعديل.

## 2026-12-16 — `render-blueprint-retired`: لا مخطّطَ Render نشطًا (`WR-NONE`)

- **الحارسُ الجديد:** `tests/unit/render-blueprint-retired.test.ts` — لا `render.yaml`/`render.yml` في الجذر، ولا ملفَّ `render*.yaml` نشطٌ تحتَ `deploy/`، ولا سيرَ عملٍ في `.github/workflows` يطرقُ `onrender.com`، والأرشيفُ `deploy/legacy/render/` موجودٌ بإعلانِ التقاعد.
- **القياس:** على `main@814c45f` (الاختبارُ والثابتُ منسوخان فقط): 0 ناجح · 4 فاشل. على الفرع: 4 ناجح · 0 فاشل. `bun test tests/unit` كاملًا: 8071 ناجح · 0 فاشل.
- **ما تغيّرَ في الاختباراتِ القائمة:** المسارُ وحدَه (`render.yaml` ← `deploy/legacy/render/render.yaml.retired`)، والتوقّعاتُ كما هي؛ و`wr-22-scheduler-gap` يقرأُ سيرَ الإيقاظِ من الأرشيفِ ويُضيفُ أنّه غائبٌ عن `.github/workflows`.
