/**
 * الغرض: واجهةُ تصديرِ محوّلاتِ كتالوجِ القدرة (WR-89).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/catalog
 * يُستخدم من: `tests/integration/service-catalog-db.test.ts`.
 * يُتوقع أن يستخدمه لاحقاً: تركيبُ البوّابة.
 * ملاحظات مستقبلية: لا شيء.
 */

export { createPostgresCatalogRepository } from "./postgres-catalog-repository.ts";
