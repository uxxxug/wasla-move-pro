/**
 * الغرض: مساراتُ سوقِ Move (`WR-89`/`WR-90`) على خادمِ البوّابةِ الحقيقيّ: الترتيبُ مصادقة ← حدّ ←
 *   جسم ← قاعدة، والقائمةُ المغلقةُ للأوامرِ ومفاتيحُها، و`Fail-Closed` لكلِّ شكلٍ أو سببٍ غيرِ
 *   معروف، وجدولُ الحالاتِ كما في العقد، والحدودُ الستّةُ بأرقامِ السِجلِّ نفسِها حتى `429`.
 * الحالة: اختبار فعلي — Hono في العمليةِ نفسِها، والمخزنُ بديلٌ بالذاكرة. سلوكُ SQL والأطرافُ في
 *   `tests/integration/move-market-api.test.ts`.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  createMemoryRateLimiter,
  type RateLimiter,
} from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import {
  MOVE_MARKET_MAX_BYTES,
  MOVE_STATUS,
  type MoveMarketLimiter,
} from "../../apps/gateway/src/routes/move-market.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import {
  MOVE_REASONS,
  type MoveCommand,
  type MoveMarketStore,
  parseMoveCommand,
} from "../../packages/application/catalog/move-market.ts";
import type {
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const WEBHOOK_SECRET = "test-webhook-secret-value";
const NOW = new Date("2027-03-01T09:00:00.000Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OFFERING_ID = "22222222-2222-4222-8222-222222222222";
const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const KEY = "0f6d1c2a-9b7e-4e1f-a3c5-7d8e9f0a1b2c";
const DIMENSION = "جلسةٌ موقَّعةٌ منّا";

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

function limitOf(method: string, path: string) {
  const policy = ROUTE_POLICIES.find((p) => p.method === method && p.path === path);
  const entry = policy?.limits.find((l) => l.keyDimension === DIMENSION);
  if (entry === undefined) throw new Error(`لا حدَّ في السِجلِّ: ${method} ${path}`);
  return { limit: entry.limit, windowSeconds: entry.windowSeconds };
}

interface Call {
  readonly kind: string;
  readonly userId: string;
  readonly arg?: unknown;
}

interface HarnessOptions {
  readonly reply?: unknown;
  readonly fail?: boolean;
  readonly omitStore?: boolean;
  readonly omitViewer?: boolean;
  readonly blocked?: boolean;
  readonly limiter?: { readonly name: MoveMarketLimiter; readonly limiter: RateLimiter };
}

const REPLIES: Record<string, unknown> = {
  catalog: { ok: true, domains: [], kinds: [] },
  explore: { ok: true, items: [] },
  offering: { ok: true, offering: { id: OFFERING_ID }, availability: [], busy: [] },
  booking: { ok: true, booking: { id: BOOKING_ID }, offering: null, rating: null },
  overview: { ok: true, offerings: [], bookings: [], incoming: [] },
  resources: { ok: true, resources: [] },
  command: { ok: true, created: true, booking: { id: BOOKING_ID } },
};

function harness(options: HarnessOptions = {}) {
  const calls: Call[] = [];
  const account: ViewerAccount = {
    role: "rider",
    isBlocked: options.blocked === true,
    languageCode: "ar",
    identity: {
      userId: USER_ID,
      waslaCode: waslaCodeFromBytes(new Uint8Array([1, 2, 3, 4, 5])),
      hasRiderProfile: true,
      hasVerifiedDriverProfile: false,
    },
  };
  const accounts: ViewerAccountReader = { findByTelegramUserId: async () => ok(account) };
  const viewer = { sessions: createMiniAppSessionReader(SESSION_SECRET), accounts, now: () => NOW };
  const answer = (kind: string, userId: string, arg?: unknown) => {
    calls.push({ kind, userId, ...(arg === undefined ? {} : { arg }) });
    if (options.fail === true) return Promise.resolve(err({ code: "MOVE_STORE_FAILED" as const }));
    return Promise.resolve(ok(options.reply ?? REPLIES[kind]));
  };
  const store: MoveMarketStore = {
    catalog: (userId) => answer("catalog", userId),
    explore: (userId, query) => answer("explore", userId, query),
    offering: (userId, id) => answer("offering", userId, id),
    booking: (userId, id) => answer("booking", userId, id),
    overview: (userId) => answer("overview", userId),
    resources: (userId) => answer("resources", userId),
    command: (userId, command) => answer("command", userId, command),
  };
  const big = () => createMemoryRateLimiter({ limit: 10_000, windowSeconds: 60 });
  const limits: Record<MoveMarketLimiter, RateLimiter> = {
    catalogPerUser: big(),
    explorePerUser: big(),
    offeringPerUser: big(),
    overviewPerUser: big(),
    bookingPerUser: big(),
    resourcesPerUser: big(),
    commandsPerUser: big(),
  };
  if (options.limiter !== undefined) limits[options.limiter.name] = options.limiter.limiter;
  const app = createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    moveMarket: {
      ...(options.omitViewer === true ? {} : { viewer }),
      ...(options.omitStore === true ? {} : { store }),
      limits,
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

type App = ReturnType<typeof harness>["app"];

async function call(
  app: App,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  auth: string | false = "valid",
) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (auth === "valid") headers.authorization = `Bearer ${token()}`;
  else if (auth !== false) headers.authorization = `Bearer ${auth}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  const response = await app.fetch(new Request(`http://localhost${path}`, init));
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const BOOK = {
  type: "book_offering",
  offeringId: OFFERING_ID,
  startsAt: "2027-03-02T09:00:00Z",
  endsAt: "2027-03-02T10:00:00+03:00",
  idempotencyKey: KEY,
};

const READS: readonly { path: string; kind: string; limiter: MoveMarketLimiter }[] = [
  { path: "/v1/move/catalog", kind: "catalog", limiter: "catalogPerUser" },
  { path: "/v1/move/explore", kind: "explore", limiter: "explorePerUser" },
  { path: `/v1/move/offerings/${OFFERING_ID}`, kind: "offering", limiter: "offeringPerUser" },
  { path: "/v1/move/me", kind: "overview", limiter: "overviewPerUser" },
  { path: `/v1/move/bookings/${BOOKING_ID}`, kind: "booking", limiter: "bookingPerUser" },
  { path: "/v1/move/resources", kind: "resources", limiter: "resourcesPerUser" },
];

describe("مساراتُ القراءة", () => {
  it("كلُّ قراءةٍ تُعيدُ جوابَ القاعدةِ للسائلِ نفسِه، والهويّةُ من الجلسةِ لا من الطلب", async () => {
    for (const read of READS) {
      const h = harness();
      const res = await call(h.app, "GET", read.path);
      expect(res.status).toBe(200);
      expect(res.json).toEqual(REPLIES[read.kind] as Record<string, unknown>);
      expect(h.calls.map((c) => [c.kind, c.userId])).toEqual([[read.kind, USER_ID]]);
    }
  });

  it("بلا جلسةٍ أو بجلسةٍ مزوّرة ⇒ 401، وحسابٌ محظور ⇒ 403، ولا نداءَ للقاعدة", async () => {
    for (const read of READS) {
      const h = harness();
      expect((await call(h.app, "GET", read.path, undefined, false)).status).toBe(401);
      expect((await call(h.app, "GET", read.path, undefined, "forged.token")).status).toBe(401);
      const blocked = harness({ blocked: true });
      expect((await call(blocked.app, "GET", read.path)).status).toBe(403);
      expect([...h.calls, ...blocked.calls]).toEqual([]);
    }
  });

  it("المخزنُ غيرُ محقونٍ (المفتاحُ مطفأ) ⇒ 503 MOVE_MARKET_NOT_AVAILABLE، وغيابُ الجلسةِ كليًّا ⇒ 503", async () => {
    for (const read of READS) {
      const off = await call(harness({ omitStore: true }).app, "GET", read.path);
      expect(off).toEqual({ status: 503, json: { ok: false, error: "MOVE_MARKET_NOT_AVAILABLE" } });
      const noViewer = await call(harness({ omitViewer: true }).app, "GET", read.path);
      expect(noViewer.status).toBe(503);
    }
  });

  it("Fail-Closed: عطلُ المخزنِ أو شكلٌ ناقصٌ أو سببٌ مجهول ⇒ 503", async () => {
    for (const read of READS) {
      expect((await call(harness({ fail: true }).app, "GET", read.path)).status).toBe(503);
      expect((await call(harness({ reply: { ok: true } }).app, "GET", read.path)).status).toBe(503);
      expect((await call(harness({ reply: { nope: 1 } }).app, "GET", read.path)).status).toBe(503);
      const unknown = harness({ reply: { ok: false, error: "TELEPORTED" } });
      expect((await call(unknown.app, "GET", read.path)).status).toBe(503);
    }
  });

  it("معرّفٌ معيبُ الشكلِ ⇒ 404 كالمعدوم ولا يُرسَلُ إلى القاعدة", async () => {
    const h = harness();
    expect((await call(h.app, "GET", "/v1/move/offerings/not-a-uuid")).json).toEqual({
      ok: false,
      error: "OFFERING_NOT_FOUND",
    });
    expect((await call(h.app, "GET", "/v1/move/bookings/1")).status).toBe(404);
    expect(h.calls).toEqual([]);
  });

  it("الاستكشاف: المرشّحاتُ تُمرَّرُ مقروءةً، والحدُّ الافتراضيُّ 20، والقيمُ غيرُ القانونيّة 400", async () => {
    const h = harness();
    await call(h.app, "GET", "/v1/move/explore");
    await call(
      h.app,
      "GET",
      `/v1/move/explore?domain=vehicles&kind=car&after=${OFFERING_ID}&limit=50`,
    );
    expect(h.calls.map((c) => c.arg)).toEqual([
      { domain: null, kind: null, after: null, limit: 20 },
      { domain: "vehicles", kind: "car", after: OFFERING_ID, limit: 50 },
    ]);
    for (const q of ["limit=0", "limit=51", "limit=abc", "domain=Bad-Code", "kind=x", "after=1"]) {
      const res = await call(h.app, "GET", `/v1/move/explore?${q}`);
      expect(res).toEqual({ status: 400, json: { ok: false, error: "INVALID_QUERY" } });
    }
    expect(h.calls.length).toBe(2);
  });
});

describe("POST /v1/move/commands", () => {
  it("حجزٌ صالحٌ يمرُّ بمفاتيحِه المُعلَنةِ إلى القاعدةِ كما هيَ", async () => {
    const h = harness();
    const res = await call(h.app, "POST", "/v1/move/commands", BOOK);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, created: true, booking: { id: BOOKING_ID } });
    expect(h.calls).toEqual([{ kind: "command", userId: USER_ID, arg: BOOK }]);
  });

  it("الأوامرُ السبعةُ تُقرأ، وكلُّ شكلٍ غيرِ معلَنٍ يُرفَض", () => {
    const valid: MoveCommand[] = [
      { type: "create_offering", kindCode: "car", attributes: { seats: 4 } },
      { type: "set_offering_status", offeringId: OFFERING_ID, to: "published" },
      {
        type: "add_availability",
        offeringId: OFFERING_ID,
        startsAt: "2027-03-02T08:00:00Z",
        endsAt: "2027-03-02T18:00:00Z",
      },
      BOOK as MoveCommand,
      { ...(BOOK as object), type: "reschedule_booking", bookingId: BOOKING_ID } as never,
      { type: "transition_booking", bookingId: BOOKING_ID, to: "cancelled" },
      { type: "rate_booking", bookingId: BOOKING_ID, score: 5 },
    ];
    for (const command of valid) {
      const body =
        command.type === "reschedule_booking"
          ? {
              type: command.type,
              bookingId: command.bookingId,
              startsAt: command.startsAt,
              endsAt: command.endsAt,
              idempotencyKey: command.idempotencyKey,
            }
          : command;
      expect(parseMoveCommand(body)).toEqual(body as MoveCommand);
    }
    const invalid: unknown[] = [
      null,
      [],
      "book_offering",
      { type: "teleport" },
      { ...BOOK, extra: 1 },
      { ...BOOK, userId: USER_ID },
      { ...BOOK, cityId: OFFERING_ID },
      { ...BOOK, offeringId: "x" },
      { ...BOOK, startsAt: "2027-03-02T09:00:00" },
      { ...BOOK, startsAt: "tomorrow" },
      { ...BOOK, idempotencyKey: "short" },
      { ...BOOK, idempotencyKey: "has space in it 0123456789" },
      { type: "create_offering", kindCode: "Car", attributes: {} },
      { type: "create_offering", kindCode: "car", attributes: [] },
      { type: "create_offering", kindCode: "car", attributes: { "Bad Key": 1 } },
      {
        type: "create_offering",
        kindCode: "car",
        attributes: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i])),
      },
      { type: "set_offering_status", offeringId: OFFERING_ID, to: "draft" },
      { type: "transition_booking", bookingId: BOOKING_ID, to: "requested" },
      { type: "rate_booking", bookingId: BOOKING_ID, score: 0 },
      { type: "rate_booking", bookingId: BOOKING_ID, score: 6 },
      { type: "rate_booking", bookingId: BOOKING_ID, score: 4.5 },
      { type: "rate_booking", bookingId: BOOKING_ID, score: "5" },
    ];
    for (const body of invalid) expect(parseMoveCommand(body)).toBeNull();
  });

  it("شكلٌ غيرُ معلَنٍ ⇒ 400 INVALID_BODY، وJSON معيب ⇒ 400، وجسمٌ أكبرُ من الحدّ ⇒ 413، ولا نداء", async () => {
    const h = harness();
    expect((await call(h.app, "POST", "/v1/move/commands", { ...BOOK, extra: 1 })).json).toEqual({
      ok: false,
      error: "INVALID_BODY",
    });
    expect((await call(h.app, "POST", "/v1/move/commands", "{not json")).json).toEqual({
      ok: false,
      error: "INVALID_JSON",
    });
    const huge = { ...BOOK, pad: "x".repeat(MOVE_MARKET_MAX_BYTES) };
    expect((await call(h.app, "POST", "/v1/move/commands", huge)).status).toBe(413);
    expect(h.calls).toEqual([]);
  });

  it("الترتيبُ: بلا جلسةٍ ⇒ 401 قبلَ قراءةِ الجسم (ولو كان معيبًا أو ضخمًا)", async () => {
    const h = harness();
    const huge = "x".repeat(MOVE_MARKET_MAX_BYTES * 2);
    expect((await call(h.app, "POST", "/v1/move/commands", huge, false)).status).toBe(401);
    expect(h.calls).toEqual([]);
  });

  it("كلُّ سببٍ معلَنٍ في القاعدةِ له حالةٌ في جدولِ العقد، وسببٌ مجهولٌ ⇒ 503", async () => {
    for (const reason of MOVE_REASONS) {
      const status = MOVE_STATUS[reason];
      expect(status).toBeDefined();
      const res = await call(
        harness({ reply: { ok: false, error: reason } }).app,
        "POST",
        "/v1/move/commands",
        BOOK,
      );
      expect(res).toEqual({ status: status ?? 0, json: { ok: false, error: reason } });
    }
    for (const error of ["OFFERING_PROVIDER_MISMATCH", "STORE_ERROR", "X"]) {
      const res = await call(
        harness({ reply: { ok: false, error } }).app,
        "POST",
        "/v1/move/commands",
        BOOK,
      );
      expect(res.status).toBe(503);
    }
  });

  it("نجاحٌ بلا مفاتيحِ الأمرِ المُعلَنة ⇒ 503 لا 200", async () => {
    const res = await call(harness({ reply: { ok: true } }).app, "POST", "/v1/move/commands", BOOK);
    expect(res.status).toBe(503);
  });
});

describe("الحدودُ الستّةُ بأرقامِ السِجلِّ نفسِها حتى 429", () => {
  const ROUTES: readonly {
    method: "GET" | "POST";
    policyPath: string;
    path: string;
    limiter: MoveMarketLimiter;
    body?: unknown;
  }[] = [
    {
      method: "GET",
      policyPath: "/v1/move/catalog",
      path: "/v1/move/catalog",
      limiter: "catalogPerUser",
    },
    {
      method: "GET",
      policyPath: "/v1/move/explore",
      path: "/v1/move/explore",
      limiter: "explorePerUser",
    },
    {
      method: "GET",
      policyPath: "/v1/move/offerings/:offeringId",
      path: `/v1/move/offerings/${OFFERING_ID}`,
      limiter: "offeringPerUser",
    },
    { method: "GET", policyPath: "/v1/move/me", path: "/v1/move/me", limiter: "overviewPerUser" },
    {
      method: "GET",
      policyPath: "/v1/move/resources",
      path: "/v1/move/resources",
      limiter: "resourcesPerUser",
    },
    {
      method: "GET",
      policyPath: "/v1/move/bookings/:bookingId",
      path: `/v1/move/bookings/${BOOKING_ID}`,
      limiter: "bookingPerUser",
    },
    {
      method: "POST",
      policyPath: "/v1/move/commands",
      path: "/v1/move/commands",
      limiter: "commandsPerUser",
      body: BOOK,
    },
  ];

  for (const route of ROUTES) {
    it(`${route.method} ${route.policyPath}: الطلبُ بعدَ الحدِّ ⇒ 429 بلا نداءٍ للقاعدة`, async () => {
      const policy = limitOf(route.method, route.policyPath);
      expect(policy.windowSeconds).toBe(3600);
      const h = harness({
        limiter: {
          name: route.limiter,
          limiter: createMemoryRateLimiter(policy, () => NOW.getTime()),
        },
      });
      for (let i = 0; i < policy.limit; i++) {
        expect((await call(h.app, route.method, route.path, route.body)).status).toBe(200);
      }
      const over = await call(h.app, route.method, route.path, route.body);
      expect(over.status).toBe(429);
      expect(h.calls.length).toBe(policy.limit);
    });
  }
});
