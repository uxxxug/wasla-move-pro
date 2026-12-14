-- migration-phase: contract
-- =============================================================================
-- WR-97: قيدُ حالةِ الحجزِ يقبلُ `expired` (مهلةُ الطلبِ المعلَّقِ انقضت دونَ تأكيد).
--
-- القيدُ الجديدُ **أوسعُ** لا أضيق: كلُّ صفٍّ يفي بالقديمِ يفي بالجديد (أُضيفت قيمةٌ واحدة).
-- `not valid` كي لا يُدفعَ قفلُ مسحٍ على الجدول؛ المصادقةُ في 20261221120100 بقفلٍ أخفّ.
-- `bookings_no_overlap` لا يُمَسّ: شرطُه `status in ('requested','confirmed')`، فالمنتهي خارجَه.
--
-- التراجع: إعادةُ القيدِ الأضيقِ (بلا `expired`) بعدَ التأكّدِ من غيابِ صفوفِ `expired`
-- أو إعادتِها إلى `cancelled` بقرارٍ مسجَّل — بلا فقدِ بيانات.
-- =============================================================================

alter table public.bookings
  drop constraint if exists bookings_status_valid;

alter table public.bookings
  add constraint bookings_status_valid check (
    status in ('requested', 'confirmed', 'rejected', 'cancelled', 'completed', 'expired')
  ) not valid;
