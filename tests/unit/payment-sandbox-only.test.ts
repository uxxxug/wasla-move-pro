/**
 * الغرض: حاجزُ وضعِ الدفعِ عندَ الإقلاع (`payment-mode.ts`) — Move Pro في وضعِ sandbox فقط بقرارِ
 *   المالك؛ مفتاحٌ حيٌّ في أيِّ متغيّرِ بيئةٍ يُسقِطُ إقلاعَ البوّابةِ والعامل، ولا عنوانَ «إنتاجيٌّ»
 *   ثابتٌ داخلَ المحوّلَين (تدقيقُ المنصّة MP-2، 2026-12-16).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  assertSandboxPaymentEnvironment,
  isLivePaymentKey,
  isSandboxSecretKey,
  LivePaymentKeyRefusedError,
  livePaymentKeyNames,
  PAYMENT_MODE,
  SANDBOX_PAYMENT_ENDPOINTS,
} from "../../packages/infrastructure/financial/payment-mode.ts";

const source = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("payment-mode — sandbox فقط", () => {
  it("الوضعُ الوحيدُ sandbox", () => {
    expect(PAYMENT_MODE).toBe("sandbox");
  });

  it("يميّزُ المفاتيحَ الحيّةَ من مفاتيحِ الاختبار", () => {
    expect(isLivePaymentKey("sk_live_abc")).toBe(true);
    expect(isLivePaymentKey("  pk_live_abc")).toBe(true);
    expect(isLivePaymentKey("sk_test_abc")).toBe(false);
    expect(isLivePaymentKey("my_sk_live_note")).toBe(false);
    expect(isSandboxSecretKey("sk_test_abc_123")).toBe(true);
    expect(isSandboxSecretKey("sk_test_")).toBe(false);
    expect(isSandboxSecretKey("pk_test_abc")).toBe(false);
    expect(isSandboxSecretKey("sk_live_abc")).toBe(false);
  });

  it("بيئةٌ بلا مفتاحٍ حيٍّ ⇒ لا رمي", () => {
    expect(() =>
      assertSandboxPaymentEnvironment({
        PAYMENT_PROVIDER: "tap",
        TAP_SECRET_KEY: "sk_test_fixture0000",
        UNSET: undefined,
      }),
    ).not.toThrow();
  });

  it("مفتاحٌ حيٌّ في أيِّ متغيّر — حتّى بلا PAYMENT_PROVIDER — يُرفَضُ بالأسماءِ لا بالقيم", () => {
    const env = {
      TAP_SECRET_KEY: "sk_live_SECRETVALUE1",
      SOME_OTHER_VAR: "pk_live_SECRETVALUE2",
      MOYASAR_SECRET_KEY: "sk_test_fine",
    };
    expect(livePaymentKeyNames(env)).toEqual(["SOME_OTHER_VAR", "TAP_SECRET_KEY"]);
    let thrown: unknown;
    try {
      assertSandboxPaymentEnvironment(env);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(LivePaymentKeyRefusedError);
    const message = (thrown as Error).message;
    expect(message).toContain("TAP_SECRET_KEY");
    expect(message).toContain("SOME_OTHER_VAR");
    expect(message).not.toContain("SECRETVALUE");
    expect((thrown as LivePaymentKeyRefusedError).code).toBe("LIVE_PAYMENT_KEY_REFUSED");
  });

  it("العناوينُ من جدولِ sandbox، والمحوّلانِ لا يعرّفانِ عنوانًا ثابتًا خاصًّا بهما", () => {
    expect(SANDBOX_PAYMENT_ENDPOINTS.tap).toBe("https://api.tap.company/v2");
    expect(SANDBOX_PAYMENT_ENDPOINTS.moyasar).toBe("https://api.moyasar.com/v1");
    for (const [file, key] of [
      ["packages/infrastructure/financial/tap-provider.ts", "tap"],
      ["packages/infrastructure/financial/moyasar-provider.ts", "moyasar"],
    ] as const) {
      const text = source(file);
      expect(text).not.toMatch(/["']https:\/\/api\.(tap\.company|moyasar\.com)/);
      expect(text).toContain(`options.baseUrl ?? SANDBOX_PAYMENT_ENDPOINTS.${key}`);
    }
  });

  it("البوّابةُ والعاملُ يستدعيانِ الحاجزَ عندَ الإقلاعِ قبلَ تركيبِ مزوّدِ الدفع", () => {
    const gateway = source("apps/gateway/src/index.ts");
    const guard = gateway.indexOf("assertSandboxPaymentEnvironment(process.env)");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(gateway.indexOf("createPaymentProvider(paymentProviderName"));
    expect(gateway.slice(guard, guard + 600)).toContain("process.exit(1)");

    const worker = source("apps/workers/src/index.ts");
    const workerGuard = worker.indexOf("assertSandboxPaymentEnvironment(process.env)");
    expect(workerGuard).toBeGreaterThan(-1);
    expect(worker.slice(workerGuard, workerGuard + 400)).toContain("process.exit(1)");
    // العاملُ يُركِّبُ المزوّدَ في الحاوية، والحاويةُ تُبنى بعدَ الإقلاعِ في main.
    expect(workerGuard).toBeLessThan(worker.indexOf("buildWorkerContainer(config.value"));
  });
});
