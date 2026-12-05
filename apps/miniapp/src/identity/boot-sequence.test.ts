/**
 * الغرض: إعادةُ إنتاجِ **تسلسلِ طلباتِ الإقلاع** كما يقعُ في المتصفّح (ADR 0259):
 *   سكربتُ المستندِ يُقدِّمُ التبادلَ وقراءتَيه، ثمَّ `establishSession`، ثمَّ قراءةُ
 *   الدورِ (`fetchViewer`) والموافقاتِ (`fetchConsentStatus`). تُعَدُّ طلباتُ `fetch`
 *   الحقيقيّةُ لكلِّ مسار — فلا يُثبَتُ «لا طلبَ مكرَّر» بنيّةٍ بل بعدّ.
 * الحالة: اختبار فعلي — `fetch` مُستبدَلٌ بعدّاد، والتجديدُ محقونٌ ليُعَدَّ ويُقيمَ جلستَه.
 * ينتمي إلى: apps/miniapp/src/identity
 * ملاحظات مستقبلية: لا يُثبِتُ زمنَ الشبكةِ ولا سلوكَ عميلِ تيليجرامَ حقيقيّ —
 *   ذاكَ في `docs/evidence/production/PRD-009-boot-sequence-20261011.md`.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { fetchConsentStatus } from "../surfaces/rider/welcome/consent-api.ts";
import { type BootDeps, establishSession } from "./boot.ts";
import { clearPreboot } from "./preboot.ts";
import { clearSession, getSession, setSession } from "./session.ts";
import { fetchViewer } from "./viewer.ts";

const HOUR_MS = 3_600_000;
const ORIGINAL_FETCH = globalThis.fetch;
/** `WR-71` (ADR 0333): جسمُ `/v1/me` الكاملُ كما تُخرِجُه البوابة — السطحُ متّسقٌ مع الدور. */
function viewerAs(role: "rider" | "driver" | "admin") {
  return {
    ok: true,
    role,
    status: "active",
    languageCode: "ar",
    identity_id: null,
    wasla_code: null,
    active_surface: role,
    capabilities: role === "admin" ? [] : [role],
    capability_contract: 1,
  };
}
const VIEWER = viewerAs("rider");
const CONSENTS = { ok: true, documents: [], onboarding: { complete: true } };

let calls: { path: string; auth: string | null }[] = [];

beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://gateway.test");
    const headers = new Headers(init?.headers);
    calls.push({ path: url.pathname, auth: headers.get("authorization") });
    const body = url.pathname === "/v1/me" ? VIEWER : CONSENTS;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  clearSession();
  clearPreboot();
});

/** ما يتركُه سكربتُ `index.html` بعدَ نجاحِ تبادلِه وتضمينِ قراءتَيه (ADR 0210). */
function prebootSucceeded(token: string): void {
  (globalThis as { __waslahPreboot?: unknown }).__waslahPreboot = {
    session: Promise.resolve({
      ok: true,
      accessToken: token,
      expiresAtMs: Date.now() + HOUR_MS,
      refreshToken: "fresh-chain",
    }),
    viewer: Promise.resolve(VIEWER),
    consents: Promise.resolve(CONSENTS),
    accessToken: token,
  };
}

function bootDeps(renewCalls: { n: number }, renewedToken: string | null): BootDeps {
  return {
    insideTelegram: () => true,
    rawInitData: () => "user=%7B%7D&hash=deadbeef",
    persist: async () => ({ stored: true }) as never,
    exchange: async () => {
      throw new Error("لا ينبغي أن تُنادى المبادلةُ العاديّة");
    },
    renew: async () => {
      renewCalls.n += 1;
      if (renewedToken === null) return { renewed: false, reason: "NO_STORED_TOKEN" } as const;
      // كالتجديدِ الحقيقيّ: يُقيمُ الجلسةَ بالرمزِ المُجدَّد.
      setSession({ accessToken: renewedToken, expiresAt: Date.now() + HOUR_MS });
      return {
        renewed: true,
        expiresAtMs: Date.now() + HOUR_MS,
        absoluteExpiresAtMs: Date.now() + HOUR_MS,
        persisted: true,
      } as const;
    },
  };
}

describe("تسلسلُ طلباتِ الإقلاع (ADR 0259)", () => {
  it("راكبٌ عائدٌ برمزٍ محفوظٍ صالح: لا تجديد، ولا `/v1/me`، ولا `/v1/consents` — كلُّها من التبادلِ المُقدَّم", async () => {
    prebootSucceeded("pre");
    const renewCalls = { n: 0 };
    const boot = await establishSession(bootDeps(renewCalls, "renewed"));
    expect(boot).toEqual({ established: true, via: "exchanged" });
    expect(await fetchViewer()).toMatchObject({ kind: "viewer", role: "rider" });
    expect(await fetchConsentStatus()).toEqual(CONSENTS as never);
    expect(renewCalls.n).toBe(0);
    expect(calls).toEqual([]);
  });

  it("أوّلُ فتحٍ بلا رمزٍ محفوظ: النتيجةُ نفسُها — صفرُ طلباتٍ بعدَ التبادلِ المُقدَّم", async () => {
    prebootSucceeded("pre");
    const renewCalls = { n: 0 };
    await establishSession(bootDeps(renewCalls, null));
    await fetchViewer();
    await fetchConsentStatus();
    expect(renewCalls.n).toBe(0);
    expect(calls).toEqual([]);
  });

  it("فشلَ التبادلُ المُقدَّمُ ونجحَ التجديد: قراءتا الإقلاعِ **بالرمزِ المُجدَّدِ** من الخادم، ولا شيءَ من التقديم", async () => {
    (globalThis as { __waslahPreboot?: unknown }).__waslahPreboot = {
      session: Promise.reject(new Error("preboot:401")),
      // ما قد يبقى من تقديمٍ فاشلٍ لا يُستهلَكُ تحتَ رمزٍ آخر.
      viewer: Promise.resolve(viewerAs("admin")),
      consents: Promise.resolve(CONSENTS),
      accessToken: "",
    };
    const renewCalls = { n: 0 };
    const boot = await establishSession(bootDeps(renewCalls, "renewed"));
    expect(boot).toEqual({ established: true, via: "renewed" });
    expect(await fetchViewer()).toMatchObject({ role: "rider" });
    await fetchConsentStatus();
    expect(renewCalls.n).toBe(1);
    expect(calls).toEqual([
      { path: "/v1/me", auth: "Bearer renewed" },
      { path: "/v1/consents", auth: "Bearer renewed" },
    ]);
  });

  it("تقديمٌ نجحَ لكنَّه منتهي الصلاحية: لا تُقامُ جلستُه، ولا يُستهلَكُ دورُه ولا موافقاتُه تحتَ الرمزِ المُجدَّد", async () => {
    // `index.html` يكتبُ `accessToken` عندَ نجاحِ الطلبِ — منتهياً كانَ أو لا.
    (globalThis as { __waslahPreboot?: unknown }).__waslahPreboot = {
      session: Promise.resolve({ ok: true, accessToken: "stale", expiresAtMs: Date.now() - 1 }),
      viewer: Promise.resolve(viewerAs("admin")),
      consents: Promise.resolve(CONSENTS),
      accessToken: "stale",
    };
    const renewCalls = { n: 0 };
    const boot = await establishSession(bootDeps(renewCalls, "renewed"));
    expect(boot).toEqual({ established: true, via: "renewed" });
    expect(getSession()?.accessToken).toBe("renewed");
    expect(await fetchViewer()).toMatchObject({ role: "rider" });
    await fetchConsentStatus();
    expect(calls).toEqual([
      { path: "/v1/me", auth: "Bearer renewed" },
      { path: "/v1/consents", auth: "Bearer renewed" },
    ]);
  });

  it("ردٌّ مُقدَّمٌ متأخّرٌ بعدَ جلسةٍ أحدث: الجلسةُ الأحدثُ تبقى، وبياناتُ التقديمِ لا تُستهلَكُ تحتَها", async () => {
    let release: (v: unknown) => void = () => {};
    (globalThis as { __waslahPreboot?: unknown }).__waslahPreboot = {
      session: new Promise((r) => {
        release = r;
      }),
      viewer: Promise.resolve(viewerAs("admin")),
      consents: Promise.resolve(CONSENTS),
      accessToken: "older",
    };
    const pending = establishSession(bootDeps({ n: 0 }, null));
    setSession({ accessToken: "newer", expiresAt: Date.now() + HOUR_MS });
    release({ ok: true, accessToken: "older", expiresAtMs: Date.now() + HOUR_MS });
    expect(await pending).toEqual({ established: true, via: "existing" });
    expect(getSession()?.accessToken).toBe("newer");
    expect(await fetchViewer()).toMatchObject({ role: "rider" });
    await fetchConsentStatus();
    expect(calls).toEqual([
      { path: "/v1/me", auth: "Bearer newer" },
      { path: "/v1/consents", auth: "Bearer newer" },
    ]);
  });

  it("تبديلُ الحساب: رمزٌ محفوظٌ لحسابٍ سابقٍ لا يحكم — الجلسةُ والدورُ لحسابِ `initData` الحاليّ، وسلسلتُه تحلُّ محلَّ القديمة", async () => {
    // الحسابُ الحاليُّ (ب) سائقٌ في التبادلِ المُقدَّم. والرمزُ المحفوظُ للحسابِ (أ)، فلو جُدِّدَ
    // لأقامَ جلسةَ (أ) ولقرأَ دورَه «راكب» من الخادم.
    (globalThis as { __waslahPreboot?: unknown }).__waslahPreboot = {
      session: Promise.resolve({
        ok: true,
        accessToken: "token-B",
        expiresAtMs: Date.now() + HOUR_MS,
        refreshToken: "chain-B",
      }),
      viewer: Promise.resolve(viewerAs("driver")),
      consents: Promise.resolve(CONSENTS),
      accessToken: "token-B",
    };
    const renewCalls = { n: 0 };
    const persisted: string[] = [];
    const deps: BootDeps = {
      ...bootDeps(renewCalls, "token-A"),
      persist: async (token: string) => {
        persisted.push(token);
        return { stored: true } as never;
      },
    };
    expect(await establishSession(deps)).toEqual({ established: true, via: "exchanged" });
    expect(renewCalls.n).toBe(0);
    expect(getSession()?.accessToken).toBe("token-B");
    expect(persisted).toEqual(["chain-B"]);
    expect(await fetchViewer()).toMatchObject({ kind: "viewer", role: "driver" });
    expect(calls).toEqual([]);
  });

  it("لا بياناتِ مستخدمٍ قبلَ المصادقة: بلا جلسةٍ مُقامةٍ لا يُستهلَكُ دورٌ ولا موافقاتٌ مُقدَّمة", async () => {
    prebootSucceeded("pre");
    expect(getSession()).toBeNull();
    // قراءةُ الدورِ قبلَ `establishSession` لا تأخذُ ما قدّمَه المستند.
    const before = await fetchViewer();
    expect(before.kind).not.toBe("viewer");
    expect(calls).toEqual([]);
  });
});
