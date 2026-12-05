-- migration-phase: expand
-- ============================================================================
-- الغرض: إعداداتُ منظومةِ الإحالاتِ التجاريّةُ (قرارُ المالكِ 2026-11-10) وتعبئةٌ
--   أوليّةٌ: كلُّ سائقٍ قائمٍ يصيرُ مسوّقاً شريكاً برمزِ إحالةٍ فوراً، فلا يبقى
--   سائقٌ بلا رابطٍ. القيمُ كلُّها هنا لا في الشيفرة (القاعدة 0.3)، وتُعدَّلُ من
--   لوحةِ الإدارةِ لكلِّ مدينة.
-- القراراتُ الماليّةُ المعتمدةُ منَ المالكِ (2026-11-10):
--   - لا نظامَ دفعٍ ولا استردادٍ فعليّاً في المشروع: الصرفُ قيدٌ إداريٌّ موثّق.
--   - كلُّ مستخدمٍ مُحالٍ مؤهَّلٍ (سائقٌ أكملَ ٥ عملياتٍ أو عميلٌ أكملَ ٣) = ١٠ ريالات.
--   - الصرفُ النقديُّ بعدَ ٦ أشهرٍ لمكافآتِ السائقِ الشريكِ، و٤ أشهرٍ للمسوّقِ المستقلِّ.
--   - للسائقينَ استبدالُ مكافآتِهم برصيدِ اشتراكٍ شهريٍّ (محفظةُ الاشتراكِ القائمة).
-- الحالة: منفَّذ فعلياً — 2026-11-10.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: دوالُّ `20261110120100` تقرأُ هذه المفاتيحَ لحظةَ التنفيذ.
--
-- ## التراجع (آمن)
--   delete from platform_settings where key like 'referral_%';
--   (الجداولُ تبقى؛ إعداداتٌ فقط تُحذفُ وتُعادُ زراعتُها.)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- الإعداداتُ لكلِّ مدينةٍ — قيمُ المالكِ المعتمدةُ (is_provisional = false)
-- ----------------------------------------------------------------------------
insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_driver_required_orders', '5'::jsonb, 'number',
       'نصاب تأهُّل السائق المُحال: عدد العمليات المكتملة الناجحة المطلوبة', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_customer_required_orders', '3'::jsonb, 'number',
       'نصاب تأهُّل العميل المُحال: عدد الطلبات المكتملة الناجحة المطلوبة', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_attribution_window_days', '30'::jsonb, 'number',
       'نافذة الإسناد بالأيام: أقدم زيارة صالحة تُثبَّت قبل التسجيل ضمنها (First-Touch)', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_driver_qualification_reward', '10'::jsonb, 'number',
       'مكافأة تأهُّل السائق المُحال بالريال لكل مسوّق (0 = معطّلة)', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_customer_qualification_reward', '10'::jsonb, 'number',
       'مكافأة تأهُّل العميل المُحال بالريال لكل مسوّق (0 = معطّلة)', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_payout_hold_months_driver', '6'::jsonb, 'number',
       'أجل الصرف النقدي بالأشهر لمكافآت السائق الشريك (قرار المالك 2026-11-10)', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_payout_hold_months_independent', '4'::jsonb, 'number',
       'أجل الصرف النقدي بالأشهر لمكافآت المسوّق المستقل (قرار المالك 2026-11-10)', false
from cities on conflict (city_id, key) do nothing;

-- عمولاتُ الاشتراكِ معطَّلةٌ افتراضياً: لا نظامَ دفعٍ فعليّاً في المشروع، فلا تُحتسبُ
-- نسبٌ على دفعاتٍ لا تُسجَّلُ آليّاً. تُفعَّلُ منَ الإدارةِ إن قامَ مسارُ دفعٍ لاحقاً.
insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_first_subscription_percent', '0'::jsonb, 'number',
       'نسبة عمولة أول اشتراك مدفوع % (0 = معطّلة — لا نظام دفع فعلياً)', true
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_renewal_percent', '0'::jsonb, 'number',
       'نسبة عمولة تجديد الاشتراك % (0 = معطّلة)', true
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_renewal_commission_count', '0'::jsonb, 'number',
       'عدد التجديدات التي تُحتسب لها العمولة بعد أول اشتراك (0 = لا عمولات تجديد)', true
from cities on conflict (city_id, key) do nothing;

-- ----------------------------------------------------------------------------
-- تثبيتُ قيدِ أنواعِ قيودِ المحفظةِ بعدَ توسيعِهِ بـ`referral_reward` في
-- `20261110120000` — الصفوفُ القائمةُ كلُّها منَ الأنواعِ القديمةِ فتَصِحُّ.
-- ----------------------------------------------------------------------------
alter table subscription_wallet_entries validate constraint subscription_wallet_entries_entry_kind_check;

-- ----------------------------------------------------------------------------
-- التعبئةُ الأوليّةُ: كلُّ سائقٍ قائمٍ مسوّقٌ شريكٌ برمزِ إحالةٍ — بلا استثناءٍ،
--   فالرابطُ حقٌّ لكلِّ سائقٍ منذُ تسجيلِهِ، والقديمُ لا يُحرمُ منه.
--   Idempotent: إعادةُ التشغيلِ لا تُكرِّرُ سجلّاً ولا رمزاً.
--
--   سائقٌ بلا معرّفِ تيليجرامَ (حسابٌ أُنشئَ من غيرِ البوتِ): المعرّفُ في
--   سجلِّ المسوّقِ **إلزاميٌّ وفريدٌ**، فمَن لا معرّفَ لهُ يُعطى حارساً سالباً
--   من سلسلةِ المحوِ نفسِها (`erased_account_telegram_seq`) — لا رقمَ اتصالٍ
--   حقيقيّاً يُختلَقُ ولا تصادُمَ معَ إنسانٍ. وهُويّةُ المسوّقِ الشريكِ أصلُها
--   `driver_id` لا التيليجرامَ، فلا يتغيّرُ على سلوكِ الرابطِ شيءٌ.
-- ----------------------------------------------------------------------------
insert into referral_marketers (city_id, kind, driver_id, telegram_id, telegram_username, full_name)
select d.city_id, 'driver', d.id,
       coalesce(u.telegram_id, -nextval('erased_account_telegram_seq')),
       u.telegram_username,
       coalesce(nullif(btrim(u.full_name), ''), 'كابتن وَصْلَة')
  from drivers d
  join users u on u.id = d.user_id
on conflict (driver_id) do nothing;

insert into referral_codes (city_id, marketer_id, code)
select m.city_id, m.id, referral_generate_code()
  from referral_marketers m
 where not exists (
     select 1 from referral_codes c
      where c.marketer_id = m.id and c.status = 'active'
   )
   and m.kind = 'driver';
