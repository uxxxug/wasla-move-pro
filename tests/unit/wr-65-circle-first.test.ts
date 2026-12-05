/**
 * الغرض: «اطلب من دائرتي أولًا» (`WR-65` · ADR 0327) على خادمِ البوّابةِ الحقيقيّ:
 *   العدُّ الحيُّ بترتيبِ المصادقة ← الحدّ ← الخدمة ← القاعدة، و`Fail-Closed` لكلِّ شكلٍ غيرِ
 *   متوقَّع (لا رقمَ مُختلَق)، والحدُّ بأرقامِ السِجلِّ نفسِها حتى `429`، والمسارُ العاديُّ للطلبِ
 *   لا يحملُ حقلَ الخيارِ أصلًا (صفرُ نداءٍ جديد)، وفتحُ الجولة 0 لا يوقفُ السوقَ العامّ.
 * الحالة: اختبار فعلي — Hono في العمليةِ نفسِها، والمخزنُ بديلٌ بالذاكرة. سلوكُ SQL في
 *   `tests/integration/wr-65-circle-first.test.ts`.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  createMemoryRateLimiter,
  type RateLimiter,
} from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import type {
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import {
  CIRCLE_PRIORITY_WINDOW_SECONDS,
  type CircleFirstStore,
  openCirclePriority,
  parseCircleFirstAvailability,
  parseCirclePriorityOutcome,
} from "../../packages/application/network/circle-first.ts";
import {
  NETWORK_LIMITS,
  type TrustNetworkStore,
} from "../../packages/application/network/trust-network.ts";
import { requestRide } from "../../packages/application/transport/request-ride.ts";
import type { RideRequestCommand } from "../../packages/application/transport/ride-request-ports.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createWaslaQrSignerProvider } from "../../packages/infrastructure/identity/wasla-card-adapters.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const WEBHOOK_SECRET = "test-webhook-secret-value";
const QR_SECRET = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const NOW = new Date("2027-03-01T09:00:00.000Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID = "33333333-3333-4333-8333-333333333333";
const MY_CODE = waslaCodeFromBytes(new Uint8Array([1, 2, 3, 4, 5]));

const FULL_ENV: Record<string, string> = {
  SUPABASE_URL: "https://example.supabase.co",
  DATABASE_URL: "postgres://user:pass@localhost:5432/postgres",
  SUPABASE_SERVICE_ROLE_KEY: "x",
  UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "x",
  DRIVER_BOT_TOKEN: "x",
  RIDER_BOT_TOKEN: "x",
  TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
  BOOTSTRAP_ADMIN_TELEGRAM_ID: "900000",
};

function limitOf(method: string, path: string, dimension: string) {
  const policy = ROUTE_POLICIES.find((p) => p.method === method && p.path === path);
  const entry = policy?.limits.find((l) => l.keyDimension === dimension);
  if (entry === undefined) throw new Error(`لا حدَّ في السِجلِّ: ${method} ${path} ${dimension}`);
  return { limit: entry.limit, windowSeconds: entry.windowSeconds };
}

function harness(
  options: {
    readonly availability?: unknown;
    readonly fail?: boolean;
    readonly omitStore?: boolean;
    readonly limiter?: RateLimiter;
  } = {},
) {
  const calls: string[] = [];
  const account: ViewerAccount = {
    role: "rider",
    isBlocked: false,
    languageCode: "ar",
    identity: {
      userId: USER_ID,
      waslaCode: MY_CODE,
      hasRiderProfile: true,
      hasVerifiedDriverProfile: false,
    },
  };
  const accounts: ViewerAccountReader = { findByTelegramUserId: async () => ok(account) };
  const viewer = { sessions: createMiniAppSessionReader(SESSION_SECRET), accounts, now: () => NOW };
  const store: TrustNetworkStore = {
    person: async () => ok({ found: false }),
    overview: async () => ok({ contacts: [], circles: [], limits: NETWORK_LIMITS }),
    circle: async () => ok({ found: false }),
    command: async () => ok({ ok: true }),
  };
  const circleFirst: CircleFirstStore = {
    availability: async (userId, service) => {
      calls.push(`availability:${userId}:${service}`);
      if (options.fail === true) return err({ code: "CIRCLE_FIRST_STORE_FAILED" });
      const parsed = parseCircleFirstAvailability(
        options.availability ?? { circles: 2, available: 3, windowSeconds: 20 },
      );
      return parsed === null ? err({ code: "CIRCLE_FIRST_STORE_FAILED" }) : ok(parsed);
    },
    openPriorityRound: async () => ok({ opened: false, offers: 0 }),
  };
  const big = () => createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 });
  const app = createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    trustNetwork: {
      network: {
        viewer,
        store,
        signer: createWaslaQrSignerProvider({ WASLA_QR_SIGNING_SECRET: QR_SECRET }),
      },
      limits: {
        overviewPerUser: big(),
        peoplePerAddress: big(),
        peoplePerUser: big(),
        circlePerUser: big(),
        commandsPerUser: big(),
        circleFirstPerUser: options.limiter ?? big(),
      },
      ...(options.omitStore === true ? {} : { circleFirst }),
    },
  });
  return { app, calls };
}

function token(): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    { telegramUserId: "5550001", bot: "rider", authDateSeconds: Math.floor(NOW.getTime() / 1000) },
    NOW.getTime(),
  );
  if (!issued.ok) throw new Error("إصدارٌ فاشل");
  return issued.value.accessToken;
}

async function get(app: ReturnType<typeof harness>["app"], path: string, auth = true) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (auth) headers.authorization = `Bearer ${token()}`;
  const response = await app.fetch(new Request(`http://localhost${path}`, { headers }));
  return {
    status: response.status,
    json: (await response.json()) as Record<string, unknown>,
    retry: response.headers.get("retry-after"),
  };
}

describe("GET /v1/network/circle-first — العدُّ الحيّ", () => {
  it("يُعيدُ ما قالته القاعدةُ حرفيًّا مع المهلةِ الثابتة", async () => {
    const h = harness();
    const res = await get(h.app, "/v1/network/circle-first?service=transport");
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, circles: 2, available: 3, windowSeconds: 20 });
    expect(h.calls).toEqual([`availability:${USER_ID}:transport`]);
  });

  it("بلا جلسةٍ ⇒ 401 ولا نداء، وخدمةٌ مجهولةٌ ⇒ 400 ولا نداء", async () => {
    const h = harness();
    expect((await get(h.app, "/v1/network/circle-first?service=transport", false)).status).toBe(
      401,
    );
    expect((await get(h.app, "/v1/network/circle-first?service=helicopter")).status).toBe(400);
    expect((await get(h.app, "/v1/network/circle-first")).status).toBe(400);
    expect(h.calls).toEqual([]);
  });

  it("Fail-Closed: شكلٌ غيرُ متوقَّعٍ أو مهلةٌ مختلفةٌ أو عطلٌ أو مخزنٌ غائب ⇒ 503 لا رقمٌ مُختلَق", async () => {
    for (const availability of [
      { circles: 1, available: -1, windowSeconds: 20 },
      { circles: "1", available: 0, windowSeconds: 20 },
      { circles: 1, available: 2, windowSeconds: 60 },
    ]) {
      const res = await get(
        harness({ availability }).app,
        "/v1/network/circle-first?service=transport",
      );
      expect(res.status).toBe(503);
      expect(res.json.available).toBeUndefined();
    }
    expect(
      (await get(harness({ fail: true }).app, "/v1/network/circle-first?service=delivery")).status,
    ).toBe(503);
    expect(
      (await get(harness({ omitStore: true }).app, "/v1/network/circle-first?service=transport"))
        .status,
    ).toBe(503);
  });

  it("الحدُّ بأرقامِ السِجلِّ نفسِها: 120 في الساعة، والطلبُ 121 يُرَدُّ 429 بلا قراءة", async () => {
    const policy = limitOf("GET", "/v1/network/circle-first", "جلسةٌ موقَّعةٌ منّا");
    expect(policy).toEqual({ limit: 120, windowSeconds: 3600 });
    const h = harness({ limiter: createMemoryRateLimiter(policy, () => NOW.getTime()) });
    for (let i = 0; i < policy.limit; i++) {
      expect((await get(h.app, "/v1/network/circle-first?service=transport")).status).toBe(200);
    }
    const over = await get(h.app, "/v1/network/circle-first?service=transport");
    expect(over.status).toBe(429);
    expect(Number(over.retry)).toBeGreaterThan(0);
    expect(h.calls).toHaveLength(policy.limit);
  });
});

describe("المسارُ العاديُّ للطلب — صفرُ حقلٍ جديد", () => {
  function rides(seen: unknown[]): RideRequestCommand {
    return {
      create: async (input) => {
        seen.push(input);
        return ok({
          accepted: true,
          ride: { orderId: ORDER_ID, createdAtMs: NOW.getTime(), reused: false },
        });
      },
    };
  }
  const body = {
    service: "transport",
    originLat: 21.5,
    originLng: 39.2,
    destinationLat: 21.6,
    destinationLng: 39.3,
    offerMode: "open",
  };
  const deps = (seen: unknown[]) => ({
    sessions: createMiniAppSessionReader(SESSION_SECRET),
    rides: rides(seen),
    now: () => NOW,
  });

  it("بلا الخيارِ (أو بقيمةٍ غيرِ true حرفيًّا) لا يحملُ النداءُ `circleFirst` أصلًا", async () => {
    for (const extra of [{}, { circleFirst: false }, { circleFirst: "true" }, { circleFirst: 1 }]) {
      const seen: unknown[] = [];
      const result = await requestRide(deps(seen), {
        accessToken: token(),
        idempotencyKey: "k-0123456789abcdef",
        body: { ...body, ...extra },
      });
      expect(result.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(Object.hasOwn(seen[0] as object, "circleFirst")).toBe(false);
    }
  });

  it("`circleFirst: true` وحدَه يصلُ إلى غلافِ الإطلاق", async () => {
    const seen: unknown[] = [];
    await requestRide(deps(seen), {
      accessToken: token(),
      idempotencyKey: "k-0123456789abcdef",
      body: { ...body, circleFirst: true },
    });
    expect((seen[0] as { circleFirst?: boolean }).circleFirst).toBe(true);
  });
});

describe("الجولة 0 — المنطقُ الخالص", () => {
  it("المهلةُ ثابتةٌ 20 ثانية", () => {
    expect(CIRCLE_PRIORITY_WINDOW_SECONDS).toBe(20);
  });

  it("parseCirclePriorityOutcome صارم: فتحٌ بلا عروضٍ أو بلا ok ⇒ null", () => {
    expect(parseCirclePriorityOutcome({ ok: true, opened: true, offers: 2 })).toEqual({
      opened: true,
      offers: 2,
    });
    expect(parseCirclePriorityOutcome({ ok: true, opened: false, offers: 0 })).toEqual({
      opened: false,
      offers: 0,
    });
    expect(parseCirclePriorityOutcome({ ok: true, opened: true, offers: 0 })).toBeNull();
    expect(parseCirclePriorityOutcome({ opened: true, offers: 1 })).toBeNull();
    expect(parseCirclePriorityOutcome(null)).toBeNull();
  });

  it("عطلُ الفتحِ يمضي إلى السوقِ العامّ (opened=false) ويُسجَّل", async () => {
    const logs: string[] = [];
    const outcome = await openCirclePriority(
      {
        availability: async () => err({ code: "CIRCLE_FIRST_STORE_FAILED" }),
        openPriorityRound: async () => err({ code: "CIRCLE_FIRST_STORE_FAILED" }),
      },
      ORDER_ID,
      (m) => logs.push(m),
    );
    expect(outcome).toEqual({ opened: false, offers: 0 });
    expect(logs).toEqual(["circle_first.open_failed"]);
  });
});
