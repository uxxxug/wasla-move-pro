# WR-48 — استقطابُ المسوّقينَ ومكافأةُ الشركاء (الدليل)

**التاريخ:** 2026-11-11 · **القرار:** [ADR 0311](../../adr/0311-partner-to-partner-marketer-recruitment.md) ·
**الحزمة:** `docs/work-packets/wr-48-marketer-recruitment-20261111.json`

## ما كانَ موجوداً (WR-45 · WR-46 · WR-47)

- `referral_marketers` (سائقٌ شريكٌ ومستقلّ) و`referral_codes` و`referral_visits` و`referral_attributions`
  و`referral_order_events` و`commission_ledger` و`referral_audit_log`، ومكافأةُ ١٠ ريالاتٍ لكلِّ مؤهَّل.
- بوتُ الشركاء @OVVVOG_BOT يفتحُ `/partner`، وحملاتُ `partner-<src>-<cmp>` في Redis بلا هويّة.
- لوحةُ الشريكِ `/partner` (رابطان: سائقون وعملاء)، وصفحةُ الإحالاتِ في الإدارة.

## ما أُضيف

| الطبقة | الملف |
|---|---|
| الهجرات | `supabase/migrations/20261111120000…120400_wr_48_*.sql` (أنواع · جدول · تحقُّق · ٦ فهارسَ متزامنة · دوال) |
| الروابط | `packages/application/referral/referral-links.ts` (`marketerRecruitLink` · `partner_` · حدُّ ٦٤) |
| البوت | `packages/application/bots/partners-bot.ts` · `apps/gateway/src/routes/partners-webhook.ts` |
| اللوحة | `packages/application/referral/marketer-panel.ts` · `apps/gateway/src/routes/referral.ts` · `deploy/casaos/start-media/partner.{js,css,html}` |
| المخزن | `packages/infrastructure/referral/referral-store.ts` (`recordRecruitStart` · `marketerRecruitment`) |
| الإدارة | `apps/gateway/src/admin/referral-queries.ts` · `apps/gateway/src/routes/admin-ui.ts` · `apps/admin-dashboard/src/pages/referrals.ts` |

## الاختبارات (محلّيّاً، PostgreSQL 18)

- `tests/integration/wr-48-marketer-recruitment.test.ts`: **24/24** — الحالاتُ العشرونَ المطلوبةُ مرقّمةً
  (١٠ سائقين · ١٠ عملاء · ٦+٤ · ٩ ثمَّ العاشرُ ثمَّ الحادي عشر · مسوّقانِ ⇒ مكافأتان · سائقٌ شريكٌ ⇒ رصيدُ
  الاشتراك · مستقلٌّ ⇒ سجلُّ العمولات · بقاءُ المباشرة · مكافأةٌ واحدة · لا مستوياتٍ أبعد · إعادةُ الأحداث ·
  التزامن · مسوّقٌ موجود · First-Touch والتصحيحُ الإداريّ · تكرارُ التسجيل · القيدُ الفريد · التعليق ·
  العكسُ بلا حذف) وأربعُ حالاتٍ للاحتيالِ وعدمِ تأثّرِ الإحالاتِ الحاليّةِ ولوحةِ صاحبِ الدعوة.
- `tests/unit/wr-48-marketer-recruitment.test.ts`: **20/20** — الرابطُ وحدُّه وفصلُه، وترحيبُ المدعوِّ
  بثلاثِ لغات، و`?inv=`، وتسجيلُ الزيارةِ بـ`from.id` مرّةً لكلِّ تحديث، و401 للتحديثِ المزوَّر،
  و`/v1/referral/panel/recruits` (401 · 403 · 200 بلا حقولٍ حسّاسة)، والتسجيلُ الاحتياطيُّ بهويّةِ الجلسة،
  وصفحةُ الإدارةِ والهروب، ومُرمِّزُ QR (وفُكَّت رموزُه بـOpenCV لثمانيةِ روابطَ خارجَ CI).
- الوحدات كاملةً: 7509/0. والتكاملُ كاملاً: 1803 نجحَ وفشلٌ واحدٌ زمنيٌّ (`outbox-claim-index`) ينجحُ منفرداً.
- `bun run ci` محلّيّاً أخضر (عدا `check-run-manifest` الذي يحتاجُ متغيّراتِ GitHub Actions).

## النشر (2026-11-11)

- نسخةٌ احتياطيّةٌ `backups/pre-wr48-20261110T230156Z/db.dump` (2889 مدخلاً)، ثمَّ بروفةٌ على قاعدةٍ مؤقّتةٍ
  من النسخةِ نفسِها على PostgreSQL 17.5: الهجراتُ العشرُ rc=0، و28/28 اختبارَ تكامل (WR-48 + بوت الشركاء)، ثمَّ حُذفت.
- `run-migrate.sh 20261110120500` على الإنتاج (نسخةٌ احتياطيّةٌ ثانيةٌ تلقائيّة): 10 هجراتٍ rc=0.
- الصورةُ `wasla/gateway:fa1af5ef`، و`gateway-2` ثمَّ `gateway-1` بحالةِ healthy، و`partner.{js,css,html}` إلى `start-media`.
- التحقّق: `/ready` 200، و`/v1/referral/panel/recruits` 401 بلا جلسة، ومسارا الإدارةِ 403 بلا جلسة، وويبهوكُ
  الشركاءِ 401 بلا سرّ، و`getWebhookInfo` للبوتاتِ الثلاثةِ بلا تراكمٍ ولا خطأٍ جديد، ولا خطأَ في سجلّاتِ البوّابتَين.
  والدوالُّ الجديدةُ قُرئت على مسوّقينَ حقيقيّينَ داخلَ معاملةٍ أُلغيت. والأعدادُ قبلَ وبعدُ: 36 مسوّقاً، 0 قيدٍ، 4 زيارات.
- العودة: `TAG=e9f35b88` في `/opt/wasla/.env` (نسخته `backups/env.pre-wr48`) — الصورةُ السابقةُ لا تقرأُ الجديد.

## ما لم يُختبر

- فتحُ الرابطِ على هاتفٍ حقيقيٍّ في تيليجرام (يحتاجُ حساباتٍ حقيقيّة) — للمالك.
- الحالاتُ العشرونَ لم تُشغَّل على الإنتاجِ نفسِه (لا بياناتِ اختبارٍ في الإنتاج)؛ شُغِّلَت على PG18 محلّيّاً وPG17 على نسخةٍ من بياناتِ الإنتاج.
