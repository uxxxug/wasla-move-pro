/**
 * الغرض: وضعُ الدفعِ في Move Pro **بيئةُ اختبارٍ (sandbox) فقط** — قرارُ المالك.
 *   لا مفتاحَ حيٌّ (`sk_live_…`/`pk_live_…`) يُقبَلُ في أيِّ متغيّرِ بيئة، ولا مزوّدَ
 *   Tap/Moyasar يُركَّبُ إلّا بمفتاحِ اختبارٍ سرّيٍّ (`sk_test_…`).
 * الحالة: منفّذ فعلياً؛ تستدعيه البوّابةُ والعاملُ عندَ الإقلاع، ومصنعُ المزوّدين عندَ التركيب.
 * ينتمي إلى: infrastructure/financial
 * يستخدمه: apps/gateway/src/index.ts · apps/workers/src/index.ts · payment-provider-factory.ts
 *
 * لماذا وُجد؟ CORE يرفضُ المفتاحَ الحيَّ عندَ الإقلاع (`core/src/modules/payments/config.ts`،
 * ADR 0029 §8)، وكانَ Move Pro يقبلُ أيَّ مفتاحٍ غيرِ فارغ (تدقيقُ المنصّة MP-2، 2026-12-16).
 *
 * ## لماذا لا يوجدُ «عنوانُ sandbox» منفصل
 *   Tap وMoyasar يخدمانِ وضعَي الاختبارِ والحيِّ من **المضيفِ نفسِه**؛ والوضعُ يحدّدُه **بادئةُ
 *   المفتاح** (`sk_test_` مقابلَ `sk_live_`) لا العنوان (وثائقُ Moyasar «Authentication»:
 *   "The mode for the request is determined by the API Key used for authentication"). فالحاجزُ
 *   الحقيقيُّ هوَ رفضُ المفتاحِ الحيّ؛ والعناوينُ هنا جدولٌ واحدٌ موسومٌ بالوضعِ الوحيدِ المسموح
 *   بدلَ ثابتٍ «إنتاجيٍّ» داخلَ كلِّ محوّل. والبوّابةُ `createGuardedFetch` تبقى ترفضُ أيَّ مضيفٍ آخر.
 *
 * ## ما لا يفعله عن قصد
 *   - لا متغيّرَ بيئةٍ يفتحُ الوضعَ الحيّ: الانتقالُ إليه تغييرُ شيفرةٍ بقرارِ مالكٍ مكتوب.
 *   - لا يطبعُ قيمةَ أيِّ مفتاح: الرسائلُ تحملُ **أسماءَ** المتغيّراتِ فقط.
 */

/** الوضعُ الوحيدُ المسموح. */
export type PaymentMode = "sandbox";
export const PAYMENT_MODE: PaymentMode = "sandbox";

/** عناوينُ واجهاتِ المزوّدينِ في الوضعِ المسموح (المضيفُ نفسُه للوضعين؛ انظر الترويسة). */
export const SANDBOX_PAYMENT_ENDPOINTS = {
  tap: "https://api.tap.company/v2",
  moyasar: "https://api.moyasar.com/v1",
} as const satisfies Record<string, string>;

/** مفتاحٌ حيٌّ لـTap أو Moyasar: سرّيٌّ أو قابلٌ للنشر. */
const LIVE_KEY = /^(?:sk|pk)_live_/;
/** مفتاحُ اختبارٍ سرّيٌّ: البادئةُ ثمّ محارفُ مفتاحٍ فقط. */
const SANDBOX_SECRET_KEY = /^sk_test_[A-Za-z0-9_]+$/;

export function isLivePaymentKey(value: string): boolean {
  return LIVE_KEY.test(value.trim());
}

export function isSandboxSecretKey(value: string): boolean {
  return SANDBOX_SECRET_KEY.test(value.trim());
}

/** أسماءُ متغيّراتِ البيئةِ التي تحملُ مفتاحًا حيًّا — مرتّبةً، بلا قيم. */
export function livePaymentKeyNames(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.entries(env)
    .filter(([, value]) => typeof value === "string" && isLivePaymentKey(value))
    .map(([name]) => name)
    .sort();
}

export class LivePaymentKeyRefusedError extends Error {
  readonly code = "LIVE_PAYMENT_KEY_REFUSED" as const;
  constructor(readonly names: readonly string[]) {
    super(
      `مفتاحُ دفعٍ حيٌّ في البيئة (${names.join(", ")}): Move Pro في وضعِ sandbox فقط بقرارِ المالك؛ ` +
        "استبدِلْه بمفتاحِ اختبارٍ sk_test_.",
    );
    this.name = "LivePaymentKeyRefusedError";
  }
}

/**
 * حاجزُ الإقلاع: يرمي `LivePaymentKeyRefusedError` إن حملَ **أيُّ** متغيّرٍ مفتاحًا حيًّا —
 * حتّى لو لم يُضبَط `PAYMENT_PROVIDER`، فلا يبقى مفتاحٌ حيٌّ كامنًا بلا انتباه.
 */
export function assertSandboxPaymentEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): void {
  const names = livePaymentKeyNames(env);
  if (names.length > 0) throw new LivePaymentKeyRefusedError(names);
}
