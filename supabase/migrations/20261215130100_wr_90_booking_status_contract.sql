-- migration-phase: contract
-- =============================================================================
-- WR-90 الشريحة الثانية: تبديلُ قيدِ حالةِ الحجزِ ليقبلَ `rejected`، وإضافةُ قيدِ
-- اتّساقِ `completed_at`. الحذفُ هنا وحدَه (طورُ العقد) كما في 20261018090100.
--
-- قيدُ الحالةِ الجديدُ **أوسعُ** لا أضيق: كلُّ صفٍّ كانَ يفي بالقديمِ يفي بالجديد
-- (أُضيفت قيمةٌ واحدة). وقيدُ الاتّساقِ يفي به كلُّ صفٍّ قائمٍ لأنّ هجرةَ التوسيع
-- (20261215130000) ملأت `completed_at` لكلِّ مكتمل. و`not valid` كي لا يُدفعَ قفلُ
-- مسحٍ على الجدول؛ المصادقةُ في 20261215130200 بقفلٍ أخفّ.
--
-- التراجع: إعادةُ القيدِ الأضيقِ بعدَ التأكّدِ من غيابِ صفوفِ `rejected`، وحذفُ
-- قيدِ الاتّساق — بلا فقدِ بيانات.
-- =============================================================================

alter table public.bookings
  drop constraint if exists bookings_status_valid;

alter table public.bookings
  add constraint bookings_status_valid check (
    status in ('requested', 'confirmed', 'rejected', 'cancelled', 'completed')
  ) not valid;

alter table public.bookings
  drop constraint if exists bookings_completed_at_coherent;

alter table public.bookings
  add constraint bookings_completed_at_coherent check (
    (status = 'completed') = (completed_at is not null)
  ) not valid;
