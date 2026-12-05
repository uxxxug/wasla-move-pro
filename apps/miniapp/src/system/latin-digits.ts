/**
 * الغرض: وسمُ لغةٍ لـ`Intl` بأرقامٍ لاتينيّةٍ (0-9) في كلِّ لغاتِ الواجهة — `WR-77`.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/system
 * يُستخدم من: كلِّ سطحٍ يصوغُ وقتًا أو تاريخًا أو مبلغًا بـ`Intl` (المحادثةُ المباشرةُ وبطاقاتُها، الجداولُ،
 *   بطاقةُ وصلة، دفترُ الإحالات).
 * ملاحظات مستقبلية: القاعدةُ `UX-3` (ROADMAP §9.1): «الأرقامُ تبقى 0-9». و`Intl` بوسمِ `ar` وحدَه يكتبُ أرقامًا
 *   هنديّةً (`٠٧:٣٠`)، و`toLocaleString("ar-SA")` يكتبُ الصفرَ نقطةً (`٠`) فيُقرأُ «معلّق: · ر.س» بلا مبلغ.
 *   يحرسُها `latin-digits.test.ts` بمسحِ الشيفرةِ عن أيِّ `Intl` بوسمٍ عارٍ.
 */

/** `ar` → `ar-u-nu-latn`. وسمٌ يحملُ امتدادًا قائمًا يُترَكُ كما هو كي لا يتكرّرَ `-u-`. */
export function latinDigitsLocale(language: string): string {
  if (language.includes("-u-")) return language.includes("-nu-") ? language : `${language}-nu-latn`;
  return `${language}-u-nu-latn`;
}

/** مبلغٌ أو عددٌ بأرقامٍ لاتينيّةٍ وبفواصلِ لغةِ القارئ. */
export function formatLatinNumber(
  value: number,
  language: string,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(latinDigitsLocale(language), options).format(value);
}
