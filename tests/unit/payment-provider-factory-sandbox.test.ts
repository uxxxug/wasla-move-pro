/**
 * الغرض: مصنعُ مزوّدي الدفعِ لا يُركِّبُ Tap ولا Moyasar بمفتاحٍ حيٍّ ولا بما ليسَ مفتاحَ اختبار —
 *   وضعُ Move Pro **sandbox فقط** بقرارِ المالك (تدقيقُ المنصّة MP-2، 2026-12-16).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 *
 * لا يستوردُ إلّا المصنع، فيفشلُ على الأصلِ بتوكيدٍ لا بغيابِ وحدة: كانَ المصنعُ يقبلُ `sk_live_…`.
 * المفاتيحُ هنا نصوصٌ مُختلَقةٌ لا تخصُّ حسابًا.
 */

import { describe, expect, it } from "bun:test";
import { createPaymentProvider } from "../../packages/infrastructure/financial/payment-provider-factory.ts";

const redirectUrl = "https://example.invalid/paid";
const moyasarRest = {
  webhookSecret: "webhook-fixture-token",
  callbackUrl: "https://example.invalid/cb",
};

function detail(result: ReturnType<typeof createPaymentProvider>): string {
  return result.ok ? "ok" : result.error.detail;
}

describe("مصنعُ الدفع — sandbox فقط", () => {
  it("Tap بمفتاحٍ سرّيٍّ حيٍّ ⇒ TAP_LIVE_KEY_REFUSED", () => {
    expect(
      detail(
        createPaymentProvider("tap", { tap: { secretKey: "sk_live_fixture0000", redirectUrl } }),
      ),
    ).toBe("TAP_LIVE_KEY_REFUSED");
  });

  it("Tap بمفتاحٍ قابلٍ للنشرِ حيٍّ في خانةِ السرّ ⇒ TAP_LIVE_KEY_REFUSED", () => {
    expect(
      detail(
        createPaymentProvider("tap", { tap: { secretKey: " pk_live_fixture0000 ", redirectUrl } }),
      ),
    ).toBe("TAP_LIVE_KEY_REFUSED");
  });

  it("Tap بما ليسَ مفتاحَ اختبار ⇒ TAP_SANDBOX_KEY_REQUIRED", () => {
    for (const secretKey of ["not-a-key", "pk_test_fixture0000", "sk_test_", "sk_test_has space"]) {
      expect(detail(createPaymentProvider("tap", { tap: { secretKey, redirectUrl } }))).toBe(
        "TAP_SANDBOX_KEY_REQUIRED",
      );
    }
  });

  it("Tap بمفتاحِ اختبارٍ ⇒ يُركَّب", () => {
    expect(
      detail(
        createPaymentProvider("tap", { tap: { secretKey: "sk_test_fixture0000", redirectUrl } }),
      ),
    ).toBe("ok");
  });

  it("Moyasar بمفتاحٍ حيٍّ ⇒ MOYASAR_LIVE_KEY_REFUSED", () => {
    expect(
      detail(
        createPaymentProvider("moyasar", {
          moyasar: { secretKey: "sk_live_fixture0000", ...moyasarRest },
        }),
      ),
    ).toBe("MOYASAR_LIVE_KEY_REFUSED");
  });

  it("Moyasar بما ليسَ مفتاحَ اختبار ⇒ MOYASAR_SANDBOX_KEY_REQUIRED", () => {
    expect(
      detail(
        createPaymentProvider("moyasar", { moyasar: { secretKey: "not-a-key", ...moyasarRest } }),
      ),
    ).toBe("MOYASAR_SANDBOX_KEY_REQUIRED");
  });

  it("Moyasar بمفتاحِ اختبارٍ ⇒ يُركَّب، وmanual بلا مفتاحٍ ⇒ يُركَّب", () => {
    expect(
      detail(
        createPaymentProvider("moyasar", {
          moyasar: { secretKey: "sk_test_fixture0000", ...moyasarRest },
        }),
      ),
    ).toBe("ok");
    expect(detail(createPaymentProvider("manual", {}))).toBe("ok");
  });
});
