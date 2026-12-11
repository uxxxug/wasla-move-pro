-- migration-phase: index
-- الغرض: WR-84 — محاولةُ استردادٍ حيّةٌ أو ناجحةٌ واحدةٌ لكلِّ دفعةٍ بقيدِ المخطَّط لا
--   بحسنِ نيّةِ الشيفرة. `request_provider_refund` يقفلُ الدفعةَ فيتسلسلُ المتزامنان،
--   وهذا الفهرسُ الفريدُ الجزئيُّ دفاعٌ ثانٍ لو كتبَ كاتبٌ آخرُ بلا القفل.
-- الحالة: منفَّذ فعلياً — 2026-12-11. التراجع: drop index concurrently if exists provider_refunds_one_live_uidx;
create unique index concurrently if not exists provider_refunds_one_live_uidx
  on provider_refunds (payment_transaction_id)
  where status in ('requested', 'pending', 'succeeded');
