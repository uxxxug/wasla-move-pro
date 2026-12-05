-- migration-phase: validate
-- ============================================================================
-- `WR-48` — مصادقةُ القيدَينِ المضافَينِ `not valid` في `20261111120100` بقفلٍ
-- أخفَّ: كلُّ زيارةٍ قائمةٍ هدفُها driver/customer/null، وكلُّ صفِّ دفترٍ قائمٍ
-- يحملُ `attribution_id` (كانَ إلزاميّاً) فيصحّانِ بلا تعديلِ بيانات.
-- التراجع: لا شيءَ — المصادقةُ لا تغيّرُ بياناً.
-- ============================================================================

alter table referral_visits validate constraint referral_visits_target_check;
alter table commission_ledger validate constraint commission_ledger_source_check;
