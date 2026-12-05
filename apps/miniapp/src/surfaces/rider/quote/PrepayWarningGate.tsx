/**
 * الغرض: `WR-33` — «تنبيهُ التحويلاتِ الماليّةِ المسبقة»: آخرُ ما يقرؤُه الراكبُ قبلَ إرسالِ طلبٍ
 *   جديدٍ (مشوارٍ أو توصيل)، في كتلةٍ مُعبَّأةٍ فوقَ زرِّ الإرسالِ مباشرةً. والزرُّ نفسُه هوَ الإقرار:
 *   «فهمت — أرسل الطلب» (صارَ «تأكيد وإرسال الطلب» في `WR-51`).
 * الحالة: منفَّذٌ فعليًّا — `WR-33`، وبُسِّطَ في `WR-17` (2026-11-14).
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/quote
 *
 * ## لماذا كتلةٌ فوقَ الزرِّ لا بوّابةٌ تحلُّ محلَّ النموذج
 * كانت البوّابةُ تحلُّ محلَّ النموذجِ بعدَ «أرسل الطلب» فتطلبُ ضغطةً ثانيةً «فهمت — أرسل الطلب» —
 * تأكيدٌ مكرَّرٌ للنيّةِ نفسِها. شرطُ المالكِ أن يكونَ التنبيهُ «واضحًا على الهاتف ولا يختفي داخلَ نصٍّ
 * طويل» محفوظٌ: الكتلةُ مستقلّةٌ بعنوانٍ مُعبَّأٍ ونقاطٍ قصيرةٍ، ملاصقةٌ للزرِّ الذي لا يُرسَلُ طلبٌ إلّا
 * منه، ونصُّ الزرِّ نفسُه إقرارٌ بها. والإقرارُ `prepayWarningAck` يُرسَلُ مع كلِّ طلبٍ كما كان،
 * وحارسُ الخادمِ `requirePrepayWarningAck` بلا تغيير.
 *
 * ## متى تظهر
 *   - **لكلِّ طلبٍ جديد**: كلُّ نموذجِ طلبٍ يرسمُها فوقَ زرِّه.
 *   - لا تظهرُ أثناءَ متابعةِ الطلبِ نفسِه: الإقرارُ جزءٌ من النيّةِ التي تُسلَّمُ إلى `SearchScreen`.
 *
 * الحدود: عرضٌ فقط — لا شبكةَ ولا نصوصَ محفورة (المفاتيحُ في `rider.quote.prepay.*`).
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-quote.ts";
import {
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";

/** مفاتيحُ النقاطِ بترتيبِ القراءة — صريحةٌ كي يراها حارسُ تغطيةِ المفاتيح. */
export const PREPAY_WARNING_LINE_KEYS = [
  "rider.quote.prepay.noAdvance",
  "rider.quote.prepay.platform",
  "rider.quote.prepay.report",
] as const;

/**
 * `WR-51` (ADR 0313) — بندُ المسؤوليّةِ **باقٍ بنصِّه** لكن مطويٌّ تحتَ «تفاصيل المسؤولية»: التنبيهُ
 * الظاهرُ ثلاثةُ أسطرٍ قصيرة، وصياغةُ المسؤوليّةِ تنتظرُ المراجعةَ القانونيّةَ فلا تُعدَّلُ هنا.
 */
export const PREPAY_WARNING_DETAIL_KEYS = ["rider.quote.prepay.liability"] as const;

export interface PrepayWarningNoticeProps {
  readonly language: MiniAppLanguage;
}

export function PrepayWarningNotice({ language }: PrepayWarningNoticeProps) {
  const t = miniAppTranslator(language);
  return (
    <section className="qt__prepay" role="note" aria-labelledby="qt-prepay-title">
      <h2 className="qt__prepay-title" id="qt-prepay-title">
        <span className="qt__prepay-mark" aria-hidden="true">
          !
        </span>
        {t("rider.quote.prepay.title")}
      </h2>
      <ul className="qt__prepay-lines" id="qt-prepay-lines">
        {PREPAY_WARNING_LINE_KEYS.map((key) => (
          <li key={key} className="qt__prepay-line">
            {t(key)}
          </li>
        ))}
      </ul>
      <details className="qt__prepay-more">
        <summary className="qt__prepay-more-title">{t("rider.quote.prepay.more")}</summary>
        {PREPAY_WARNING_DETAIL_KEYS.map((key) => (
          <p key={key} className="qt__prepay-line">
            {t(key)}
          </p>
        ))}
      </details>
    </section>
  );
}
