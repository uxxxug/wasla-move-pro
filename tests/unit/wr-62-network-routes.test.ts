/**
 * الغرض: مساراتُ «بطاقةِ هويّتي» و«شبكتي» على خادمِ البوّابةِ الحقيقيِّ (WR-62 · ADR 0325):
 *   عقدُ البطاقةِ والتدوير، و`503 WASLA_QR_UNAVAILABLE` قبلَ أيِّ قراءة، وXOR الصارمُ لجسمِ
 *   `resolve`، و`No Block Oracle` بالحالاتِ السبعِ بايتًا ببايتٍ وبعددِ استعلاماتٍ ثابت،
 *   والحدودُ الأربعةُ بأرقامِ السِجلِّ نفسِها مقيسةً بـ`429`.
 * الحالة: اختبار فعلي — Hono في العمليةِ نفسِها، والمخازنُ بدائلُ بالذاكرة. سلوكُ SQL نفسِه
 *   (الترشيحُ والتدويرُ المتزامن) في `tests/integration/wr-62-wasla-card.test.ts`.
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
  NetworkContactCandidate,
  NetworkContactDirectory,
  ViewerAccount,
  ViewerAccountReader,
  WaslaCardRecord,
  WaslaCardStore,
} from "../../packages/application/identity/ports.ts";
import {
  firstNameOf,
  parseResolveBody,
} from "../../packages/application/identity/resolve-network-contact.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createWaslaQrSignerProvider } from "../../packages/infrastructure/identity/wasla-card-adapters.ts";
import { signWaslaQrToken } from "../../packages/infrastructure/identity/wasla-qr-token.ts";
import {
  judgeWaslaQrSecret,
  type WaslaQrSigningSecret,
} from "../../packages/shared/config/wasla-qr-secret.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const WEBHOOK_SECRET = "test-webhook-secret-value";
const QR_SECRET = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const OTHER_SECRET = "Zr8Kp2Wq5Xv9Lm3Nt7Bc1Hd6Fg4Js0YaUeQiRoTwPyMxSnCb";
const NOW = new Date("2027-03-01T09:00:00.000Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const MY_CODE = waslaCodeFromBytes(new Uint8Array([1, 2, 3, 4, 5]));
const DRIVER_CODE = waslaCodeFromBytes(new Uint8Array([9, 8, 7, 6, 5]));
const RIDER_CODE = waslaCodeFromBytes(new Uint8Array([2, 2, 2, 2, 2]));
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

function secretOf(raw: string): WaslaQrSigningSecret {
  const judged = judgeWaslaQrSecret(raw);
  if (!judged.ok) throw new Error(judged.error);
  return judged.value;
}

function limitOf(
  method: string,
  path: string,
  dimension: string,
): { limit: number; windowSeconds: number } {
  const policy = ROUTE_POLICIES.find((p) => p.method === method && p.path === path);
  const entry = policy?.limits.find((l) => l.keyDimension === dimension);
  if (entry === undefined) throw new Error(`لا حدَّ في السِجلِّ: ${method} ${path} ${dimension}`);
  return { limit: entry.limit, windowSeconds: entry.windowSeconds };
}

interface Options {
  readonly account?: ViewerAccount | null;
  readonly qrSecret?: string | null;
  readonly directory?: ReadonlyMap<string, NetworkContactCandidate>;
  readonly card?: WaslaCardRecord | null;
  readonly limits?: {
    readonly cardPerUser?: RateLimiter;
    readonly rotatePerUser?: RateLimiter;
    readonly perAddress?: RateLimiter;
    readonly perUser?: RateLimiter;
  };
}

function harness(options: Options = {}) {
  const queries: string[] = [];
  const cardCalls: string[] = [];
  let card: WaslaCardRecord | null =
    "card" in options
      ? (options.card ?? null)
      : { waslaCode: MY_CODE, qrTokenVersion: 1, qrRotatedAt: null };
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
  const viewer = {
    sessions: createMiniAppSessionReader(SESSION_SECRET),
    accounts,
    now: () => NOW,
  };
  const qrSecret = options.qrSecret === undefined ? QR_SECRET : options.qrSecret;
  // المُزوِّدُ الحقيقيُّ نفسُه: يقرأُ السرَّ في كلِّ طلبٍ ويرفضُ الغائبَ والنائبَ والضعيف.
  const signer = createWaslaQrSignerProvider(
    qrSecret === null ? {} : { WASLA_QR_SIGNING_SECRET: qrSecret },
  );
  const directoryRows = options.directory ?? new Map<string, NetworkContactCandidate>();
  const directory: NetworkContactDirectory = {
    findByWaslaCode: async (code) => {
      queries.push(code);
      return ok(directoryRows.get(code) ?? null);
    },
  };
  const cards: WaslaCardStore = {
    read: async (userId) => {
      cardCalls.push(`read:${userId}`);
      return ok(card);
    },
    rotate: async (userId) => {
      cardCalls.push(`rotate:${userId}`);
      if (card === null) return ok(null);
      card = { ...card, qrTokenVersion: card.qrTokenVersion + 1, qrRotatedAt: NOW };
      return ok(card);
    },
  };
  const app = createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    waslaCard: {
      card: { viewer, cards, signer },
      ...(options.limits?.cardPerUser === undefined && options.limits?.rotatePerUser === undefined
        ? {}
        : {
            limits: {
              cardPerUser:
                options.limits?.cardPerUser ??
                createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
              rotatePerUser:
                options.limits?.rotatePerUser ??
                createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
            },
          }),
    },
    networkResolve: {
      resolve: { viewer, directory, signer },
      ...(options.limits?.perAddress === undefined && options.limits?.perUser === undefined
        ? {}
        : {
            limits: {
              perAddress:
                options.limits?.perAddress ??
                createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
              perUser:
                options.limits?.perUser ??
                createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 }),
            },
          }),
    },
  });
  return { app, queries, cardCalls };
}

function token(telegramUserId = "5550001"): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    { telegramUserId, bot: "rider", authDateSeconds: Math.floor(NOW.getTime() / 1000) },
    NOW.getTime(),
  );
  if (!issued.ok) throw new Error("إصدارٌ فاشل");
  return issued.value.accessToken;
}

async function call(
  app: ReturnType<typeof harness>["app"],
  method: "GET" | "POST",
  path: string,
  options: { body?: string; auth?: boolean; address?: string } = {},
) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.auth !== false) headers.authorization = `Bearer ${token()}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.address !== undefined) headers["x-forwarded-for"] = options.address;
  const response = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: options.body }),
    }),
  );
  const text = await response.text();
  return { status: response.status, text, headers: [...response.headers.entries()].sort() };
}

const resolveBody = (body: Record<string, unknown>) => JSON.stringify(body);

function candidate(overrides: Partial<NetworkContactCandidate> = {}): NetworkContactCandidate {
  return {
    qrTokenVersion: 3,
    fullName: "  أحمد  بن علي ",
    role: "driver",
    driverVerified: true,
    cityNameAr: "جدة",
    cityNameEn: "Jeddah",
    ...overrides,
  };
}

describe("GET /v1/me/wasla-card", () => {
  it("يُعيدُ الحقولَ الأربعةَ بلا معرّفٍ داخليٍّ ورمزًا موقَّعًا بالإصدارِ الحاليّ", async () => {
    const h = harness();
    const r = await call(h.app, "GET", "/v1/me/wasla-card");
    expect(r.status).toBe(200);
    const json = JSON.parse(r.text) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual([
      "qr_rotated_at",
      "qr_token",
      "qr_token_version",
      "wasla_code",
    ]);
    expect(json.wasla_code).toBe(MY_CODE);
    expect(json.qr_token_version).toBe(1);
    expect(json.qr_rotated_at).toBeNull();
    expect(json.qr_token).toBe(
      signWaslaQrToken(secretOf(QR_SECRET), { waslaCode: MY_CODE, version: 1 }),
    );
    expect(r.text).not.toContain(USER_ID);
    expect(r.text).not.toContain("5550001");
  });

  it("بلا جلسةٍ 401، وغيرُ المسجَّلِ 404، والمحجوبُ 403 — ولا قراءةَ للبطاقة", async () => {
    const anon = harness();
    expect((await call(anon.app, "GET", "/v1/me/wasla-card", { auth: false })).status).toBe(401);
    const unregistered = harness({ account: null });
    expect((await call(unregistered.app, "GET", "/v1/me/wasla-card")).status).toBe(404);
    const blocked = harness({ account: { role: "rider", isBlocked: true, languageCode: "ar" } });
    expect((await call(blocked.app, "GET", "/v1/me/wasla-card")).status).toBe(403);
    expect([...anon.cardCalls, ...unregistered.cardCalls, ...blocked.cardCalls]).toEqual([]);
  });

  it("لا هويّةَ بعدُ ⇒ 404 WASLA_CARD_NOT_FOUND", async () => {
    const h = harness({ card: null });
    const r = await call(h.app, "GET", "/v1/me/wasla-card");
    expect(r.status).toBe(404);
    expect(JSON.parse(r.text)).toEqual({ ok: false, error: "WASLA_CARD_NOT_FOUND" });
  });
});

describe("POST /v1/me/wasla-card/rotate", () => {
  it("يزيدُ الإصدارَ ويختمُ اللحظةَ ويوقِّعُ الإصدارَ الجديد، والرمزُ القديمُ يُرفَضُ فورًا", async () => {
    const h = harness({
      directory: new Map([
        [MY_CODE, candidate({ qrTokenVersion: 2, role: "rider", driverVerified: null })],
      ]),
    });
    const before = JSON.parse((await call(h.app, "GET", "/v1/me/wasla-card")).text) as Record<
      string,
      unknown
    >;
    const r = await call(h.app, "POST", "/v1/me/wasla-card/rotate");
    expect(r.status).toBe(200);
    const after = JSON.parse(r.text) as Record<string, unknown>;
    expect(after.qr_token_version).toBe(2);
    expect(after.qr_rotated_at).toBe(NOW.toISOString());
    expect(after.wasla_code).toBe(MY_CODE);
    expect(after.qr_token).not.toBe(before.qr_token);

    const stale = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ qr_token: before.qr_token }),
    });
    expect(stale.text).toBe('{"found":false}');
    const fresh = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ qr_token: after.qr_token }),
    });
    expect(JSON.parse(fresh.text).found).toBe(true);
  });
});

describe("503 WASLA_QR_UNAVAILABLE (fail-closed)", () => {
  for (const [method, path] of [
    ["GET", "/v1/me/wasla-card"],
    ["POST", "/v1/me/wasla-card/rotate"],
  ] as const) {
    it(`${method} ${path}: بلا سرٍّ ⇒ 503 بجسمِ العقدِ حرفًا، قبلَ أيِّ قراءةٍ أو تدوير`, async () => {
      for (const qrSecret of [null, "changeme-changeme-changeme-changeme-0000"]) {
        expect(qrSecret === null || !judgeWaslaQrSecret(qrSecret).ok).toBe(true);
        const h = harness({ qrSecret });
        const r = await call(h.app, method, path);
        expect(r.status).toBe(503);
        expect(r.text).toBe('{"code":"WASLA_QR_UNAVAILABLE"}');
        expect(h.cardCalls).toEqual([]);
      }
    });
  }

  // WR-63: المصادقةُ قبلَ السرّ — غيرُ المصادَقِ لا يعرفُ شيئًا عن تهيئةِ الخادم.
  for (const [method, path] of [
    ["GET", "/v1/me/wasla-card"],
    ["POST", "/v1/me/wasla-card/rotate"],
  ] as const) {
    it(`${method} ${path}: بلا سرٍّ وبلا جلسةٍ ⇒ 401 لا 503، ولا قراءةَ ولا تدوير`, async () => {
      const h = harness({ qrSecret: null });
      const anon = await call(h.app, method, path, { auth: false });
      expect(anon.status).toBe(401);
      expect(anon.text).not.toContain("WASLA_QR_UNAVAILABLE");
      expect(h.cardCalls).toEqual([]);
    });

    it(`${method} ${path}: بلا سرٍّ والمحجوبُ ⇒ 403 وغيرُ المسجَّلِ ⇒ 404 — قبلَ فحصِ السرّ`, async () => {
      const blocked = harness({
        qrSecret: null,
        account: { role: "rider", isBlocked: true, languageCode: "ar" },
      });
      expect((await call(blocked.app, method, path)).status).toBe(403);
      const unregistered = harness({ qrSecret: null, account: null });
      expect((await call(unregistered.app, method, path)).status).toBe(404);
      expect([...blocked.cardCalls, ...unregistered.cardCalls]).toEqual([]);
    });

    it(`${method} ${path}: بلا سرٍّ والمصادَقُ ⇒ 503 قبلَ حدِّ المعدّل — لا تُستهلَكُ حصّتُه`, async () => {
      const hits: string[] = [];
      const inner = createMemoryRateLimiter({ limit: 1000, windowSeconds: 60 });
      const counting: RateLimiter = {
        hit: (key) => {
          hits.push(key);
          return inner.hit(key);
        },
      };
      const h = harness({
        qrSecret: null,
        limits: { cardPerUser: counting, rotatePerUser: counting },
      });
      const r = await call(h.app, method, path);
      expect(r.status).toBe(503);
      expect(r.text).toBe('{"code":"WASLA_QR_UNAVAILABLE"}');
      expect(hits).toEqual([]);
      expect(h.cardCalls).toEqual([]);
    });
  }

  it("resolve برمزِ QR بلا سرٍّ ⇒ 503؛ وبالرمزِ النصّيِّ يعملُ طبيعيًّا", async () => {
    const h = harness({ qrSecret: null, directory: new Map([[DRIVER_CODE, candidate()]]) });
    const qr = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({
        qr_token: signWaslaQrToken(secretOf(QR_SECRET), { waslaCode: DRIVER_CODE, version: 3 }),
      }),
    });
    expect(qr.status).toBe(503);
    expect(qr.text).toBe('{"code":"WASLA_QR_UNAVAILABLE"}');
    expect(h.queries).toEqual([]);
    const code = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ wasla_code: DRIVER_CODE }),
    });
    expect(code.status).toBe(200);
    expect(JSON.parse(code.text).found).toBe(true);
  });
});

describe("POST /v1/network/resolve — العقد", () => {
  it("الحقولُ الأربعةُ وحدَها: الاسمُ الأوّلُ · الدور · التوثيق · المدينة", async () => {
    const h = harness({ directory: new Map([[DRIVER_CODE, candidate()]]) });
    const r = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ wasla_code: DRIVER_CODE.toLowerCase().replaceAll("-", " ") }),
    });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({
      found: true,
      contact: { first_name: "أحمد", role_badge: "driver", verification: "verified", city: "جدة" },
    });
    expect(h.queries).toEqual([DRIVER_CODE]);
  });

  it("الراكبُ توثيقُه null، والسائقُ غيرُ الموثَّقِ unverified، والمدينةُ بالإنجليزيّةِ لواجهةِ en", async () => {
    const h = harness({
      account: {
        role: "rider",
        isBlocked: false,
        languageCode: "en",
        identity: {
          userId: USER_ID,
          waslaCode: MY_CODE,
          hasRiderProfile: true,
          hasVerifiedDriverProfile: false,
        },
      },
      directory: new Map([
        [RIDER_CODE, candidate({ role: "rider", driverVerified: null, fullName: null })],
        [DRIVER_CODE, candidate({ driverVerified: false })],
      ]),
    });
    const rider = JSON.parse(
      (
        await call(h.app, "POST", "/v1/network/resolve", {
          body: resolveBody({ wasla_code: RIDER_CODE }),
        })
      ).text,
    );
    expect(rider).toEqual({
      found: true,
      contact: { first_name: null, role_badge: "rider", verification: null, city: "Jeddah" },
    });
    const driver = JSON.parse(
      (
        await call(h.app, "POST", "/v1/network/resolve", {
          body: resolveBody({ wasla_code: DRIVER_CODE }),
        })
      ).text,
    );
    expect(driver.contact.verification).toBe("unverified");
  });

  it("XOR صارم: كلاهما أو لا شيءَ أو مفتاحٌ ثالثٌ أو نوعٌ خاطئٌ أو طولٌ زائد ⇒ 400 بلا استعلام", async () => {
    const h = harness();
    const bad = [
      "{}",
      resolveBody({ wasla_code: DRIVER_CODE, qr_token: "WQ1.x" }),
      resolveBody({ wasla_code: DRIVER_CODE, extra: 1 }),
      resolveBody({ other: DRIVER_CODE }),
      resolveBody({ wasla_code: 5 }),
      resolveBody({ wasla_code: "   " }),
      resolveBody({ wasla_code: "W".repeat(33) }),
      resolveBody({ qr_token: "Q".repeat(129) }),
      "[]",
      "null",
    ];
    for (const body of bad) {
      const r = await call(h.app, "POST", "/v1/network/resolve", { body });
      expect(r.status).toBe(400);
      expect(JSON.parse(r.text)).toEqual({ ok: false, error: "INVALID_BODY" });
    }
    expect((await call(h.app, "POST", "/v1/network/resolve", { body: "{" })).status).toBe(400);
    expect(
      (await call(h.app, "POST", "/v1/network/resolve", { body: "x".repeat(600) })).status,
    ).toBe(413);
    expect(h.queries).toEqual([]);
  });

  it("بلا جلسةٍ 401 ولا استعلام", async () => {
    const h = harness();
    const r = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ wasla_code: DRIVER_CODE }),
      auth: false,
    });
    expect(r.status).toBe(401);
    expect(h.queries).toEqual([]);
  });

  it("firstNameOf: الكلمةُ الأولى، وفارغٌ أو مسافاتٌ أو null ⇒ null", () => {
    expect(firstNameOf("سارة محمد")).toBe("سارة");
    expect(firstNameOf("   ")).toBeNull();
    expect(firstNameOf("")).toBeNull();
    expect(firstNameOf(null)).toBeNull();
    expect(Array.from(firstNameOf("ا".repeat(60)) ?? "")).toHaveLength(40);
    expect(parseResolveBody({ wasla_code: " WSL " })).toEqual({ kind: "code", waslaCode: "WSL" });
  });
});

describe("No Block Oracle — سبعُ حالاتٍ بردٍّ واحدٍ بايتًا ببايت", () => {
  /**
   * المخزنُ البديلُ يُحاكي العبارةَ الواحدةَ: المحجوبُ والممحوُّ والطاقمُ مُرشَّحونَ في `where`
   * فلا صفَّ يعودُ لهم — كما يُعيدُ رمزٌ غيرُ موجودٍ. والرمزُ الممحوُّ لا صفَّ له في
   * `wasla_identities` أصلًا (الشاهدُ في جدولٍ آخرَ لا يُستشار). سلوكُ SQL نفسِه مقيسٌ في التكامل.
   */
  const BLOCKED = waslaCodeFromBytes(new Uint8Array([3, 3, 3, 3, 3]));
  const ERASED = waslaCodeFromBytes(new Uint8Array([4, 4, 4, 4, 4]));
  const TOMBSTONED = waslaCodeFromBytes(new Uint8Array([5, 5, 5, 5, 5]));
  const ADMIN = waslaCodeFromBytes(new Uint8Array([6, 6, 6, 6, 6]));
  const signed = (code: string, version: number, secret = QR_SECRET) =>
    signWaslaQrToken(secretOf(secret), { waslaCode: code, version });

  const cases: readonly (readonly [string, Record<string, unknown>, number])[] = [
    ["1) رمزٌ غيرُ موجود", { wasla_code: MISSING_CODE }, 1],
    ["2) رمزٌ ممحوٌّ له شاهد", { wasla_code: TOMBSTONED }, 1],
    ["3) حسابٌ محجوب", { wasla_code: BLOCKED }, 1],
    ["4) حسابٌ ممحوٌّ/مجهَّل", { wasla_code: ERASED }, 1],
    ["5) qr بتوقيعٍ خاطئ", { qr_token: signed(DRIVER_CODE, 3, OTHER_SECRET) }, 0],
    ["5ب) qr بصيغةٍ خاطئة", { qr_token: "WQ1.not-a-token" }, 0],
    ["6) qr بإصدارٍ أقدم", { qr_token: signed(DRIVER_CODE, 2) }, 1],
    ["7) دورٌ خارجَ الراكبِ والسائق", { wasla_code: ADMIN }, 1],
  ];

  it("الجسمُ والحالةُ والرؤوسُ متطابقةٌ، وكلُّ مسارٍ يبلغُ القاعدةَ يُنفِّذُ استعلامًا واحدًا بعينِه", async () => {
    const outcomes: { text: string; status: number; headers: string[][] }[] = [];
    for (const [, body, expectedQueries] of cases) {
      const h = harness({ directory: new Map([[DRIVER_CODE, candidate()]]) });
      const r = await call(h.app, "POST", "/v1/network/resolve", { body: resolveBody(body) });
      expect(h.queries).toHaveLength(expectedQueries);
      // `x-request-id` معرّفُ ارتباطٍ عشوائيٌّ لكلِّ طلبٍ (لا يتعلّقُ بالحساب)، فيُستثنى بالاسمِ وحدَه.
      outcomes.push({
        text: r.text,
        status: r.status,
        headers: r.headers.filter(([name]) => name !== "x-request-id"),
      });
    }
    const reference = outcomes[0] as (typeof outcomes)[number];
    expect(reference.status).toBe(200);
    expect(reference.text).toBe('{"found":false}');
    for (const outcome of outcomes) {
      expect(outcome.status).toBe(reference.status);
      expect(Buffer.from(outcome.text)).toEqual(Buffer.from(reference.text));
      expect(outcome.headers).toEqual(reference.headers);
    }
  });

  it("الضابطُ الإيجابيّ: الرمزُ الحاليُّ نفسُه يُعيدُ found:true — فالتطابقُ ليسَ عطلًا", async () => {
    const h = harness({ directory: new Map([[DRIVER_CODE, candidate()]]) });
    const r = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ qr_token: signed(DRIVER_CODE, 3) }),
    });
    expect(JSON.parse(r.text).found).toBe(true);
  });

  it("عطلُ القاعدةِ 503 بجسمٍ مختلفٍ — لا يُخفى في «لا شيء»", async () => {
    const failing = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
      networkResolve: {
        resolve: {
          viewer: {
            sessions: createMiniAppSessionReader(SESSION_SECRET),
            accounts: {
              findByTelegramUserId: async () =>
                ok({
                  role: "rider",
                  isBlocked: false,
                  languageCode: "ar",
                  identity: {
                    userId: USER_ID,
                    waslaCode: MY_CODE,
                    hasRiderProfile: true,
                    hasVerifiedDriverProfile: false,
                  },
                } satisfies ViewerAccount),
            },
            now: () => NOW,
          },
          directory: {
            findByWaslaCode: async () => err({ code: "NETWORK_DIRECTORY_FAILED" as const }),
          },
          signer: () => null,
        },
      },
    });
    const r = await call(failing, "POST", "/v1/network/resolve", {
      body: resolveBody({ wasla_code: DRIVER_CODE }),
    });
    expect(r.status).toBe(503);
  });
});

describe("الحدودُ بأرقامِ السِجلِّ نفسِها تُطبَّقُ فعليًّا (429)", () => {
  async function exhaust(
    send: () => Promise<{ status: number; headers: string[][] }>,
    limit: number,
  ): Promise<void> {
    for (let i = 0; i < limit; i++) expect((await send()).status).not.toBe(429);
    const over = await send();
    expect(over.status).toBe(429);
    const retry = over.headers.find(([name]) => name === "retry-after");
    expect(Number(retry?.[1])).toBeGreaterThan(0);
  }

  it("resolve: 100 في الساعةِ لكلِّ مستخدم — الطلبُ 101 يُرَدُّ 429", async () => {
    const policy = limitOf("POST", "/v1/network/resolve", "جلسةٌ موقَّعةٌ منّا");
    expect(policy).toEqual({ limit: 100, windowSeconds: 3600 });
    const h = harness({
      limits: { perUser: createMemoryRateLimiter(policy, () => NOW.getTime()) },
    });
    // عناوينُ متغيّرةٌ: الحدُّ المقيسُ هنا حدُّ المستخدمِ لا العنوان.
    let n = 0;
    await exhaust(
      () =>
        call(h.app, "POST", "/v1/network/resolve", {
          body: resolveBody({ wasla_code: MISSING_CODE }),
          address: `10.0.${Math.floor(n / 250)}.${n++ % 250}`,
        }),
      policy.limit,
    );
    expect(h.queries).toHaveLength(100);
  });

  it("resolve: 60 في الدقيقةِ لكلِّ عنوانٍ قبلَ المصادقة — الطلبُ 61 يُرَدُّ 429 حتى بلا جلسة", async () => {
    const policy = limitOf("POST", "/v1/network/resolve", "عنوانُ العميلِ");
    expect(policy).toEqual({ limit: 60, windowSeconds: 60 });
    const h = harness({
      limits: { perAddress: createMemoryRateLimiter(policy, () => NOW.getTime()) },
    });
    await exhaust(
      () =>
        call(h.app, "POST", "/v1/network/resolve", {
          body: resolveBody({ wasla_code: MISSING_CODE }),
          auth: false,
          address: "203.0.113.7",
        }),
      policy.limit,
    );
    // عنوانٌ آخرُ لا يرثُ العدّاد.
    const other = await call(h.app, "POST", "/v1/network/resolve", {
      body: resolveBody({ wasla_code: MISSING_CODE }),
      address: "203.0.113.8",
    });
    expect(other.status).toBe(200);
  });

  it("البطاقة: 60 في الدقيقةِ لكلِّ مستخدم", async () => {
    const policy = limitOf("GET", "/v1/me/wasla-card", "جلسةٌ موقَّعةٌ منّا");
    expect(policy).toEqual({ limit: 60, windowSeconds: 60 });
    const h = harness({
      limits: { cardPerUser: createMemoryRateLimiter(policy, () => NOW.getTime()) },
    });
    await exhaust(() => call(h.app, "GET", "/v1/me/wasla-card"), policy.limit);
  });

  it("التدوير: 5 في الساعةِ لكلِّ مستخدم — والسادسُ لا يُدوِّر", async () => {
    const policy = limitOf("POST", "/v1/me/wasla-card/rotate", "جلسةٌ موقَّعةٌ منّا");
    expect(policy).toEqual({ limit: 5, windowSeconds: 3600 });
    const h = harness({
      limits: { rotatePerUser: createMemoryRateLimiter(policy, () => NOW.getTime()) },
    });
    await exhaust(() => call(h.app, "POST", "/v1/me/wasla-card/rotate"), policy.limit);
    expect(h.cardCalls.filter((c) => c.startsWith("rotate:"))).toHaveLength(5);
  });

  it("لا حدَّ عنوانٍ على البطاقةِ والتدوير (قرارُ المالك)", () => {
    for (const [method, path] of [
      ["GET", "/v1/me/wasla-card"],
      ["POST", "/v1/me/wasla-card/rotate"],
    ] as const) {
      const policy = ROUTE_POLICIES.find((p) => p.method === method && p.path === path);
      expect(policy?.limits.map((l) => l.keyDimension)).toEqual(["جلسةٌ موقَّعةٌ منّا"]);
    }
  });
});
