/**
 * الغرض: الحُكمُ النقيُّ لحارسِ «مدينةُ اختبارٍ متروكة» — يقارنُ رموزَ المدنِ قبلَ اختباراتِ
 *   التكاملِ وبعدَها ويُعيدُ كلَّ مدينةٍ أضافها اختبارٌ ولم يحذفها.
 * لماذا: إدراجُ مدينةٍ يبذرُ إعداداتِها كلَّها مبدئيّةً (`is_provisional`)، فبقاؤها يُسقِطُ اختباراتٍ
 *   تعدُّ المدنَ أو الإعداداتِ بحسبِ ترتيبِ الملفّات (WR-90 على #81، قِيسَ 2026-12-16).
 * الحالة: منفَّذ — 2026-12-16. الاستدعاءُ في `scripts/check-integration-city-leaks.ts`.
 */

/** رموزُ المدنِ التي ظهرَت بعدَ الاختبارِ ولم تكن قبلَه، مرتّبةً. */
export function leakedCities(before: readonly string[], after: readonly string[]): string[] {
  const known = new Set(before);
  return [...new Set(after)].filter((code) => !known.has(code)).sort();
}

/** سطرُ الحكمِ المقروء: فارغٌ حين لا تسرُّب. */
export function describeLeaks(leaks: readonly string[]): string {
  if (leaks.length === 0) return "";
  return `مدنُ اختبارٍ متروكةٌ بعدَ اختباراتِ التكامل (${leaks.length}): ${leaks.join(", ")} — احذفها في afterAll مع تبعيّاتِها (audit_log، riders، users، identity_marks، wasla_code_tombstones).`;
}
