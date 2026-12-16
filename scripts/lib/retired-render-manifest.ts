/**
 * الغرض: مسارُ مخطّطِ Render المُتقاعِد — مصدرٌ واحدٌ لكلِّ حاجزٍ ما زالَ يقرأُه.
 * الحالة: منفّذ فعلياً — 2026-12-16 (`WR-NONE`، توجيهُ المالك: Render مستبعَدٌ من الخطّةِ النهائيّة).
 * ينتمي إلى: scripts/lib
 * يُستخدم من: `check-env-drift` و`check-instance-invariant` و`check-connection-budget`
 *   و`check-single-origin-assets` و`check-rollback-safety` و`staging-blueprint` واختباراتِها.
 *
 * كانَ `render.yaml` في جذرِ المستودعِ مخطّطَ Render Blueprint قابلًا للتفعيل: Render يبحثُ عنه
 * في الجذرِ افتراضيًّا (https://render.com/docs/infrastructure-as-code). نُقِلَ بايتاتُه إلى
 * `deploy/legacy/render/` بامتدادِ `.retired` حفظًا للتاريخ، فلا مخطّطَ في الجذر. والحواجزُ التي
 * تقرأُه بقيَت كما هي (لا إضعافَ لاختبار)؛ ونقلُها إلى تعريفِ الخادمِ المملوك (`deploy/casaos`)
 * عملٌ لاحقٌ مُسجَّلٌ في `deploy/legacy/render/README.md`.
 *
 * و`RETIRED_ROOT_BLUEPRINT` هو الاسمُ الذي يجبُ ألّا يعودَ إلى الجذر؛ يحرسُه
 * `tests/unit/render-blueprint-retired.test.ts`.
 */

/** المخطّطُ الإنتاجيُّ السابقُ (بايتاتُه محفوظة، مُتقاعِد). */
export const RETIRED_RENDER_MANIFEST = "deploy/legacy/render/render.yaml.retired";

/** مخطّطُ staging المُشتقُّ منه آليًّا (مُتقاعِدٌ معه). */
export const RETIRED_RENDER_STAGING_MANIFEST = "deploy/legacy/render/render.staging.yaml.retired";

/** الاسمُ الذي يلتقطُه Render تلقائيًّا من الجذر — ممنوعٌ أن يعود. */
export const RETIRED_ROOT_BLUEPRINT = "render.yaml";
