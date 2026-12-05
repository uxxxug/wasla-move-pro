/**
 * الغرض: مساراتُ شبكةِ الثقةِ على خادمِ البوّابةِ الحقيقيِّ (`WR-64` · ADR 0326):
 *   الترتيبُ (حدُّ العنوانِ ← المصادقة ← حدُّ المستخدم ← الجسم ← القاعدة)، والجسمُ المغلقُ
 *   (مفتاحٌ زائدٌ أو أمرٌ مجهولٌ ⇒ 400 بلا نداء)، و`No Block Oracle` (رمزٌ معيبٌ ومجهولٌ وحاظرٌ
 *   ⇒ الجوابُ نفسُه بايتًا ببايت)، وترجمةُ الأسبابِ المغلقةِ إلى حالاتِها، و`Fail-Closed` لكلِّ شكلٍ
 *   غيرِ متوقَّعٍ من القاعدة، والحدودُ الخمسةُ بأرقامِ السِجلِّ نفسِها مقيسةً بـ`429`.
 * الحالة: اختبار فعلي — Hono في العمليةِ نفسِها، والمخزنُ بديلٌ بالذاكرة. سلوكُ SQL نفسِه في
 *   `tests/integration/wr-64-trust-network.test.ts`.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  createMemoryRateLimiter,
  type RateLimiter,
} from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import { TRUST_NETWORK_MAX_BYTES } from "../../apps/gateway/src/routes/trust-network.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import type {
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import {
  levelOf,
  NETWORK_LIMITS,
  type NetworkCommandOutcome,
  parseNetworkCommand,
  presentPerson,
  RELATIONSHIP_LEVELS,
  relationshipPolicy,
  type TrustNetworkStore,
} from "../../packages/application/network/trust-network.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createWaslaQrSignerProvider } from "../../packages/infrastructure/identity/wasla-card-adapters.ts";
import { signWaslaQrToken } from "../../packages/infrastructure/identity/wasla-qr-token.ts";
import { judgeWaslaQrSecret } from "../../packages/shared/config/wasla-qr-secret.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const WEBHOOK_SECRET = "test-webhook-secret-value";
const QR_SECRET = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const NOW = new Date("2027-03-01T09:00:00.000Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CIRCLE_ID = "22222222-2222-4222-8222-222222222222";
const MY_CODE = waslaCodeFromBytes(new Uint8Array([1, 2, 3, 4, 5]));
const FRIEND_CODE = waslaCodeFromBytes(new Uint8Array([9, 8, 7, 6, 5]));
const BLOCKER_CODE = waslaCodeFromBytes(new Uint8Array([3, 3, 3, 3, 3]));
const MISSING_CODE = waslaCodeFromBytes(new Uint8Array([7, 7, 7, 7, 7]));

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

/** صفُّ القاعدةِ لبطاقةِ صديقٍ في دائرةٍ مشتركة. */
const FRIEND_ROW = {
  found: true,
  self: false,
  wasla_code: FRIEND_CODE,
  qr_token_version: 2,
  first_name: "خالد",
  role: "driver",
  level: "CIRCLE_MEMBER",
  city_name_ar: "جدة",
  city_name_en: "Jeddah",
  official_verification: { verified: true, vehicle_summary: "sedan" },
  track_record: { completed_count_with_viewer: "3", rating_average: "4.8", rating_count: 12 },
  endorsement: {
    opt_in_endorsed_by_viewer: false,
    endorsed_by_circle_members: [{ display_name: "أمل" }, { display_name: "" }, { nope: 1 }],
  },
  can_endorse: true,
  internal_user_id: "must-not-leak",
};

function limitOf(method: string, path: string, dimension: string) {
  const policy = ROUTE_POLICIES.find((p) => p.method === method && p.path === path);
  const entry = policy?.limits.find((l) => l.keyDimension === dimension);
  if (entry === undefined) throw new Error(`لا حدَّ في السِجلِّ: ${method} ${path} ${dimension}`);
  return { limit: entry.limit, windowSeconds: entry.windowSeconds };
}

interface Options {
  readonly account?: ViewerAccount | null;
  readonly commandOutcome?: NetworkCommandOutcome | "fail";
  readonly overview?: unknown;
  readonly circle?: unknown;
  readonly limits?: Partial<
    Record<
      | "overviewPerUser"
      | "peoplePerAddress"
      | "peoplePerUser"
      | "circlePerUser"
      | "commandsPerUser",
      RateLimiter
    >
  >;
}

function harness(options: Options = {}) {
  const calls: string[] = [];
  const account: ViewerAccount | null =
    "account" in options
      ? (options.account ?? null)
      : {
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
    person: async (viewerId, code) => {
      calls.push(`person:${viewerId}:${code}`);
      // الحاظرُ والمجهولُ سواءٌ في القاعدة: `network_visible_target` يُعيدُ `null` لكليهما.
      if (code === FRIEND_CODE) return ok(FRIEND_ROW);
      if (code === MY_CODE) return ok({ found: true, self: true, qr_token_version: 1 });
      return ok({ found: false });
    },
    overview: async (viewerId) => {
      calls.push(`overview:${viewerId}`);
      return "overview" in options
        ? ok(options.overview)
        : ok({ contacts: [], circles: [], limits: NETWORK_LIMITS });
    },
    circle: async (viewerId, circleId) => {
      calls.push(`circle:${viewerId}:${circleId}`);
      return ok(
        "circle" in options
          ? options.circle
          : { found: true, circle: { id: circleId, name: "العائلة" } },
      );
    },
    command: async (viewerId, command, args) => {
      calls.push(`command:${viewerId}:${command}:${JSON.stringify(args)}`);
      const outcome = options.commandOutcome ?? { ok: true };
      return outcome === "fail" ? err({ code: "NETWORK_STORE_FAILED" }) : ok(outcome);
    },
  };
  const limits =
    options.limits === undefined
      ? undefined
      : {
          overviewPerUser:
            options.limits.overviewPerUser ??
            createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
          peoplePerAddress:
            options.limits.peoplePerAddress ??
            createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
          peoplePerUser:
            options.limits.peoplePerUser ??
            createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
          circlePerUser:
            options.limits.circlePerUser ??
            createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
          commandsPerUser:
            options.limits.commandsPerUser ??
            createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
        };
  const app = createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    trustNetwork: {
      network: {
        viewer,
        store,
        signer: createWaslaQrSignerProvider({ WASLA_QR_SIGNING_SECRET: QR_SECRET }),
      },
      ...(limits === undefined ? {} : { limits }),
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

async function call(
  app: ReturnType<typeof harness>["app"],
  method: "GET" | "POST",
  path: string,
  options: { body?: unknown; raw?: string; auth?: boolean; address?: string } = {},
) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.auth !== false) headers.authorization = `Bearer ${token()}`;
  const body =
    options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined) headers["content-type"] = "application/json";
  if (options.address !== undefined) headers["x-forwarded-for"] = options.address;
  const response = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  );
  const text = await response.text();
  // `x-request-id` معرّفُ ارتباطٍ عشوائيٌّ لكلِّ طلبٍ (لا يتعلّقُ بالحساب)، فيُستثنى بالاسمِ وحدَه.
  const headers2 = [...response.headers.entries()]
    .filter(([name]) => name !== "x-request-id")
    .sort();
  return { status: response.status, text, headers: headers2 };
}

describe("POST /v1/network/people — بطاقةُ الثقة", () => {
  it("الطبقاتُ الثلاثُ منفصلة، ولا معرّفَ داخليٌّ، والمزكّونَ بلا اسمٍ يُسقَطون، والتنويهُ مفتاحٌ ثابت", async () => {
    const h = harness();
    const res = await call(h.app, "POST", "/v1/network/people", {
      body: { wasla_code: FRIEND_CODE },
    });
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("must-not-leak");
    expect(res.text).not.toContain(USER_ID);
    expect(JSON.parse(res.text)).toEqual({
      found: true,
      self: false,
      wasla_code: FRIEND_CODE,
      first_name: "خالد",
      role_badge: "driver",
      relationship: {
        level: "CIRCLE_MEMBER",
        writable: true,
        visibility: "card",
        can_endorse: true,
      },
      trust: {
        official_verification: { verified: true, city: "جدة", vehicle_summary: "sedan" },
        track_record: {
          role_scope: "driver",
          completed_count_with_viewer: 3,
          rating_average: 4.8,
          rating_count: 12,
          dimensions: null,
        },
        endorsement: {
          opt_in_endorsed_by_viewer: false,
          endorsed_by_circle_members: [
            {
              display_name: "أمل",
              endorser_consent_active: true,
              profile_owner_consent_active: true,
            },
          ],
          disclaimer_key: "trust.endorsement.disclaimer",
        },
      },
    });
  });

  it("No Block Oracle: الحاظرُ والمجهولُ والرمزُ المعيبُ ⇒ الجوابُ نفسُه بايتًا ببايت، والمعيبُ بلا نداء", async () => {
    const h = harness();
    const responses = [];
    for (const code of [BLOCKER_CODE, MISSING_CODE, "WSL-!!!!-????-0", "not-a-code"]) {
      responses.push(
        await call(h.app, "POST", "/v1/network/people", { body: { wasla_code: code } }),
      );
    }
    for (const r of responses) {
      expect(r.status).toBe(200);
      expect(r.text).toBe(responses[0]?.text as string);
      expect(r.headers).toEqual(responses[0]?.headers ?? []);
    }
    expect(JSON.parse(responses[0]?.text as string)).toEqual({ found: false });
    expect(h.calls).toEqual([
      `person:${USER_ID}:${BLOCKER_CODE}`,
      `person:${USER_ID}:${MISSING_CODE}`,
    ]);
  });

  it("رمزُ QR: الإصدارُ الحاليُّ يُقبَل، والقديمُ والمزوَّرُ ⇒ {found:false}", async () => {
    const h = harness();
    const judged = judgeWaslaQrSecret(QR_SECRET);
    if (!judged.ok) throw new Error(judged.error);
    const current = signWaslaQrToken(judged.value, { waslaCode: FRIEND_CODE, version: 2 });
    const stale = signWaslaQrToken(judged.value, { waslaCode: FRIEND_CODE, version: 1 });
    const ok1 = await call(h.app, "POST", "/v1/network/people", { body: { qr_token: current } });
    expect(JSON.parse(ok1.text).found).toBe(true);
    const old = await call(h.app, "POST", "/v1/network/people", { body: { qr_token: stale } });
    expect(JSON.parse(old.text)).toEqual({ found: false });
    const forged = await call(h.app, "POST", "/v1/network/people", {
      body: { qr_token: `${current}x` },
    });
    expect(JSON.parse(forged.text)).toEqual({ found: false });
  });

  it("الذاتُ تُعرَفُ بلا طبقات، والجسمُ غيرُ XOR ⇒ 400 بلا نداء", async () => {
    const h = harness();
    expect(
      JSON.parse(
        (await call(h.app, "POST", "/v1/network/people", { body: { wasla_code: MY_CODE } })).text,
      ),
    ).toEqual({ found: true, self: true });
    const before = h.calls.length;
    for (const body of [
      {},
      { wasla_code: FRIEND_CODE, qr_token: "x" },
      { wasla_code: FRIEND_CODE, extra: 1 },
    ]) {
      expect((await call(h.app, "POST", "/v1/network/people", { body })).status).toBe(400);
    }
    expect((await call(h.app, "POST", "/v1/network/people", { raw: "{" })).status).toBe(400);
    expect(h.calls.length).toBe(before);
  });
});

describe("المصادقةُ قبلَ كلِّ شيء", () => {
  it("بلا جلسةٍ 401، والمحجوبُ 403، وغيرُ المسجَّلِ 404 — ولا نداءَ للمخزنِ على أيِّ مسار", async () => {
    const routes = [
      ["GET", "/v1/network/overview", undefined],
      ["POST", "/v1/network/people", { wasla_code: FRIEND_CODE }],
      ["GET", `/v1/network/circles/${CIRCLE_ID}`, undefined],
      ["POST", "/v1/network/commands", { command: "circle.create", name: "العائلة" }],
    ] as const;
    for (const [method, path, body] of routes) {
      const anon = harness();
      expect((await call(anon.app, method, path, { body, auth: false })).status).toBe(401);
      const blocked = harness({
        account: {
          role: "rider",
          isBlocked: true,
          languageCode: "ar",
          identity: {
            userId: USER_ID,
            waslaCode: MY_CODE,
            hasRiderProfile: true,
            hasVerifiedDriverProfile: false,
          },
        },
      });
      expect((await call(blocked.app, method, path, { body })).status).toBe(403);
      const missing = harness({ account: null });
      expect((await call(missing.app, method, path, { body })).status).toBe(404);
      expect([...anon.calls, ...blocked.calls, ...missing.calls]).toEqual([]);
    }
  });

  it("المسارُ بلا تبعيّاتٍ ⇒ 503 معلَنٌ لا 404", async () => {
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
      trustNetwork: {},
    });
    expect((await call(app, "GET", "/v1/network/overview")).status).toBe(503);
  });
});

describe("POST /v1/network/commands — قائمةٌ مغلقة", () => {
  it("كلُّ أمرٍ معلَنٍ يصلُ المخزنَ بمعاملاتِه المُنظَّفةِ وحدَها", async () => {
    const h = harness({ commandOutcome: { ok: true, level: "SAVED_CONTACT" } });
    const res = await call(h.app, "POST", "/v1/network/commands", {
      body: {
        command: "relationship.set",
        wasla_code: ` ${FRIEND_CODE.toLowerCase()} `,
        state: "saved",
      },
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ ok: true, level: "SAVED_CONTACT" });
    expect(h.calls).toEqual([
      `command:${USER_ID}:relationship.set:${JSON.stringify({ wasla_code: FRIEND_CODE, state: "saved" })}`,
    ]);
  });

  it("مفتاحٌ زائدٌ أو أمرٌ مجهولٌ أو قيمةٌ خارجَ قائمتِها أو اسمٌ أطولُ من الحدّ ⇒ 400 بلا نداء", async () => {
    const h = harness();
    const bad = [
      { command: "circle.create", name: "x", extra: true },
      { command: "circle.drop", circle_id: CIRCLE_ID },
      { command: "relationship.set", wasla_code: FRIEND_CODE, state: "friend" },
      { command: "circle.create", name: "ا".repeat(NETWORK_LIMITS.circleNameMax + 1) },
      { command: "circle.create", name: "   " },
      { command: "circle.invite", circle_id: "nope", wasla_code: FRIEND_CODE },
      {
        command: "circle.invite",
        circle_id: CIRCLE_ID,
        wasla_code: FRIEND_CODE,
        note: "ن".repeat(141),
      },
      { command: "circle.respond", circle_id: CIRCLE_ID, action: "maybe" },
      { command: "circle.notification_policy", circle_id: CIRCLE_ID, policy: "loud" },
      [],
      "circle.create",
    ];
    for (const body of bad) {
      expect({
        body,
        status: (await call(h.app, "POST", "/v1/network/commands", { body })).status,
      }).toEqual({
        body,
        status: 400,
      });
    }
    expect(h.calls).toEqual([]);
  });

  it("رمزٌ معيبٌ في أمرٍ ⇒ {found:false} نفسُه كرمزٍ لا صاحبَ له — لا 400 يفرقُ بينهما", async () => {
    const h = harness({ commandOutcome: { ok: false, reason: "NOT_FOUND" } });
    const malformed = await call(h.app, "POST", "/v1/network/commands", {
      body: { command: "endorsement.give", wasla_code: "garbage" },
    });
    const unknown = await call(h.app, "POST", "/v1/network/commands", {
      body: { command: "endorsement.give", wasla_code: MISSING_CODE },
    });
    expect(malformed.status).toBe(200);
    expect(malformed.text).toBe(unknown.text);
    expect(malformed.headers).toEqual(unknown.headers);
    expect(h.calls).toHaveLength(1);
  });

  it("الأسبابُ المغلقةُ تُترجَمُ إلى حالاتِها، والمجهولُ والعطلُ ⇒ 503", async () => {
    const cases: [string, number][] = [
      ["CIRCLE_LIMIT", 409],
      ["MEMBER_LIMIT", 409],
      ["DAILY_INVITE_LIMIT", 409],
      ["NOT_ELIGIBLE", 409],
      ["ALREADY_MEMBER", 409],
      ["ALREADY_INVITED", 409],
      ["NOT_A_MEMBER", 409],
      ["ENDORSEMENT_NOT_FOUND", 409],
      ["CIRCLE_NOT_FOUND", 404],
      ["SELF", 422],
      ["INVALID", 400],
      ["ACTOR_UNAVAILABLE", 403],
      ["SOMETHING_NEW", 503],
    ];
    for (const [reason, status] of cases) {
      const h = harness({ commandOutcome: { ok: false, reason } });
      const res = await call(h.app, "POST", "/v1/network/commands", {
        body: { command: "circle.create", name: "العائلة" },
      });
      const expected = reason === "SOMETHING_NEW" ? "NETWORK_STORE_NOT_AVAILABLE" : reason;
      expect({ reason, status: res.status, body: JSON.parse(res.text) }).toEqual({
        reason,
        status,
        body: { ok: false, error: expected },
      });
    }
    const failing = harness({ commandOutcome: "fail" });
    expect(
      (
        await call(failing.app, "POST", "/v1/network/commands", {
          body: { command: "circle.create", name: "س" },
        })
      ).status,
    ).toBe(503);
  });

  it(`جسمٌ أكبرُ من ${TRUST_NETWORK_MAX_BYTES} بايتًا ⇒ 413 بلا نداء`, async () => {
    const h = harness();
    const res = await call(h.app, "POST", "/v1/network/commands", {
      raw: JSON.stringify({ command: "circle.create", name: "x".repeat(TRUST_NETWORK_MAX_BYTES) }),
    });
    expect(res.status).toBe(413);
    expect(h.calls).toEqual([]);
  });
});

describe("القراءات", () => {
  it("overview لصاحبِها، وشكلٌ غيرُ كائنٍ من القاعدة ⇒ 503 لا قائمةٌ فارغةٌ مُضلِّلة", async () => {
    const h = harness();
    const res = await call(h.app, "GET", "/v1/network/overview");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).limits).toEqual({ ...NETWORK_LIMITS });
    expect(h.calls).toEqual([`overview:${USER_ID}`]);
    const broken = harness({ overview: "oops" });
    expect((await call(broken.app, "GET", "/v1/network/overview")).status).toBe(503);
  });

  it("الدائرة: معرّفٌ معيبٌ ⇒ 404 بلا نداء، وغيرُ العضوِ ⇒ 404 نفسُه", async () => {
    const h = harness({ circle: { found: false } });
    const malformed = await call(h.app, "GET", "/v1/network/circles/not-a-uuid");
    const hidden = await call(h.app, "GET", `/v1/network/circles/${CIRCLE_ID}`);
    expect(malformed.status).toBe(404);
    expect(malformed.text).toBe(hidden.text);
    expect(h.calls).toEqual([`circle:${USER_ID}:${CIRCLE_ID}`]);
    const member = harness();
    const res = await call(member.app, "GET", `/v1/network/circles/${CIRCLE_ID}`);
    expect(JSON.parse(res.text)).toEqual({ circle: { id: CIRCLE_ID, name: "العائلة" } });
  });
});

describe("الحدودُ بأرقامِ السِجلِّ نفسِها تُطبَّقُ فعليًّا (429)", () => {
  async function exhaust(
    send: () => Promise<{ status: number; headers: string[][] }>,
    limit: number,
  ) {
    for (let i = 0; i < limit; i++) expect((await send()).status).not.toBe(429);
    const over = await send();
    expect(over.status).toBe(429);
    const retry = over.headers.find(([name]) => name === "retry-after");
    expect(Number(retry?.[1])).toBeGreaterThan(0);
  }
  const clock = () => NOW.getTime();

  it("الأرقامُ المعلَنةُ: نافذةٌ ≤ ساعة وحدٌّ واحدٌ لكلِّ بُعد", () => {
    expect(limitOf("GET", "/v1/network/overview", "جلسةٌ موقَّعةٌ منّا")).toEqual({
      limit: 120,
      windowSeconds: 3600,
    });
    expect(limitOf("POST", "/v1/network/people", "جلسةٌ موقَّعةٌ منّا")).toEqual({
      limit: 100,
      windowSeconds: 3600,
    });
    expect(limitOf("POST", "/v1/network/people", "عنوانُ العميلِ")).toEqual({
      limit: 60,
      windowSeconds: 60,
    });
    expect(limitOf("GET", "/v1/network/circles/:circleId", "جلسةٌ موقَّعةٌ منّا")).toEqual({
      limit: 120,
      windowSeconds: 3600,
    });
    expect(limitOf("POST", "/v1/network/commands", "جلسةٌ موقَّعةٌ منّا")).toEqual({
      limit: 60,
      windowSeconds: 3600,
    });
  });

  it("people: حدُّ العنوانِ قبلَ المصادقة — الطلبُ 61 يُرَدُّ 429 حتى بلا جلسة", async () => {
    const policy = limitOf("POST", "/v1/network/people", "عنوانُ العميلِ");
    const h = harness({ limits: { peoplePerAddress: createMemoryRateLimiter(policy, clock) } });
    await exhaust(
      () =>
        call(h.app, "POST", "/v1/network/people", {
          body: { wasla_code: MISSING_CODE },
          auth: false,
          address: "10.9.9.9",
        }),
      policy.limit,
    );
    expect(h.calls).toEqual([]);
  });

  it("people: 100 في الساعةِ لكلِّ مستخدم", async () => {
    const policy = limitOf("POST", "/v1/network/people", "جلسةٌ موقَّعةٌ منّا");
    const h = harness({ limits: { peoplePerUser: createMemoryRateLimiter(policy, clock) } });
    let n = 0;
    await exhaust(
      () =>
        call(h.app, "POST", "/v1/network/people", {
          body: { wasla_code: MISSING_CODE },
          address: `10.1.${Math.floor(n / 250)}.${n++ % 250}`,
        }),
      policy.limit,
    );
    expect(h.calls).toHaveLength(policy.limit);
  });

  it("commands: 60 في الساعةِ لكلِّ مستخدم — والحادي والستّونَ لا يكتب", async () => {
    const policy = limitOf("POST", "/v1/network/commands", "جلسةٌ موقَّعةٌ منّا");
    const h = harness({ limits: { commandsPerUser: createMemoryRateLimiter(policy, clock) } });
    await exhaust(
      () =>
        call(h.app, "POST", "/v1/network/commands", {
          body: { command: "circle.create", name: "س" },
        }),
      policy.limit,
    );
    expect(h.calls).toHaveLength(policy.limit);
  });

  it("overview والدائرة: 120 في الساعةِ لكلِّ مستخدم", async () => {
    const o = limitOf("GET", "/v1/network/overview", "جلسةٌ موقَّعةٌ منّا");
    const h = harness({ limits: { overviewPerUser: createMemoryRateLimiter(o, clock) } });
    await exhaust(() => call(h.app, "GET", "/v1/network/overview"), o.limit);
    const c = limitOf("GET", "/v1/network/circles/:circleId", "جلسةٌ موقَّعةٌ منّا");
    const h2 = harness({ limits: { circlePerUser: createMemoryRateLimiter(c, clock) } });
    await exhaust(() => call(h2.app, "GET", `/v1/network/circles/${CIRCLE_ID}`), c.limit);
  });
});

describe("المنطقُ الخالص — Fail-Closed", () => {
  it("المستوياتُ السبعُ المعلَنةُ (والثامنُ NONE)، والمجهولُ ⇒ NONE", () => {
    expect<string[]>([...RELATIONSHIP_LEVELS].sort()).toEqual(
      [
        "ACTIVE_ENGAGEMENT",
        "BLOCKED",
        "CIRCLE_MEMBER",
        "REQUEST_PENDING",
        "RESTRICTED",
        "SAVED_CONTACT",
        "VERIFIED_COUNTERPART",
      ].sort(),
    );
    expect(levelOf("ADMIN")).toBe("NONE");
    expect(levelOf(undefined)).toBe("NONE");
    expect(relationshipPolicy("BLOCKED")).toEqual({ writable: false, visibility: "none" });
    expect(relationshipPolicy("RESTRICTED")).toEqual({ writable: false, visibility: "card" });
    expect(relationshipPolicy("SAVED_CONTACT")).toEqual({ writable: true, visibility: "card" });
  });

  it("presentPerson: دورٌ غيرُ راكبٍ أو سائقٍ أو رمزٌ مفقودٌ ⇒ {found:false}، والمحظورُ بلا طبقات", () => {
    expect(presentPerson({ ...FRIEND_ROW, role: "admin" }, "ar")).toEqual({ found: false });
    expect(presentPerson({ ...FRIEND_ROW, wasla_code: undefined }, "ar")).toEqual({ found: false });
    expect(presentPerson(null, "ar")).toEqual({ found: false });
    expect(presentPerson([], "ar")).toEqual({ found: false });
    const blocked = presentPerson({ ...FRIEND_ROW, level: "BLOCKED" }, "ar");
    expect(blocked.found && !blocked.self && blocked.trust).toBeNull();
    expect(blocked.found && !blocked.self && blocked.relationship.can_endorse).toBe(false);
    const restricted = presentPerson({ ...FRIEND_ROW, level: "RESTRICTED" }, "en");
    expect(restricted.found && !restricted.self && restricted.relationship.can_endorse).toBe(false);
    expect(
      restricted.found && !restricted.self && restricted.trust?.official_verification.city,
    ).toBe("Jeddah");
  });

  it("parseNetworkCommand: الملاحظةُ الفارغةُ تُسقَط، والرمزُ يُعادُ قانونيًّا", () => {
    expect(
      parseNetworkCommand({
        command: "circle.invite",
        circle_id: CIRCLE_ID,
        wasla_code: FRIEND_CODE,
        note: "",
      }),
    ).toEqual({ command: "circle.invite", circle_id: CIRCLE_ID, wasla_code: FRIEND_CODE });
    expect(parseNetworkCommand({ command: "endorsement.hide", wasla_code: 42 })).toBe("NOT_FOUND");
    expect(parseNetworkCommand({ command: "circle.leave", circle_id: CIRCLE_ID })).toEqual({
      command: "circle.leave",
      circle_id: CIRCLE_ID,
    });
  });
});
