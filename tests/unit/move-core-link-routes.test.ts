/**
 * الغرض: مساراتُ ربطِ الحسابِ بـCORE (`WR-87`) على خادمِ البوّابةِ الحقيقيّ: الترتيبُ مصادقة ← حدّ ← ضبط ←
 *   جسم ← حكم؛ ولا ربطَ بلا `initData` موقَّعٍ طازجٍ لصاحبِ الجلسةِ نفسِه؛ والتعارضُ `409` بحالةِ مراجعةِ
 *   CORE لا بطابورٍ محليّ؛ والمرآةُ لا تُكتَبُ إلّا بعدَ جوابِ CORE؛ والفكُّ بعدَ المراجعةِ بمساواةِ معرّف.
 * الحالة: اختبار فعلي — Hono في العمليةِ نفسِها، وCORE والمخزنُ بديلانِ بالذاكرة. الرحلةُ على خادمِ CORE
 *   حقيقيٍّ وPostgreSQL في `tests/integration/core-account-link-live.test.ts`.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  createMemoryRateLimiter,
  type RateLimiter,
} from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import {
  CORE_LINK_STATUS,
  type MoveCoreLinkLimiter,
} from "../../apps/gateway/src/routes/move-core-link.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import {
  type CoreAccountLinkPort,
  type CoreAccountLinkStore,
  type CoreLinkMirror,
  type CoreLinkRecord,
  unlinkAfterReview,
} from "../../packages/application/identity/core-account-link.ts";
import type {
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createTelegramInitDataVerifier } from "../../packages/infrastructure/identity/telegram-init-data.ts";
import type {
  AccountLinkOutcome,
  CoreAccountLink,
  CoreAccountLinkResult,
  CoreAccountLinkReviewCase,
} from "../../packages/infrastructure/wasla/core-account-link-client.ts";
import { ok } from "../../packages/shared/result/index.ts";
import {
  buildInitData,
  FAKE_DRIVER_BOT_TOKEN,
  FAKE_RIDER_BOT_TOKEN,
} from "../support/telegram-init-data.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const WEBHOOK_SECRET = "test-webhook-secret-value";
const NOW = new Date("2027-03-01T09:00:00.000Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OLD_USER = "44444444-4444-4444-8444-444444444444";
const TELEGRAM_ID = "5550001";
const LINK_ID = "0b6c1f5e-5d1a-4f2b-9a7e-1f2d3c4b5a60";
const BLOCKING_LINK = "0b6c1f5e-5d1a-4f2b-9a7e-1f2d3c4b5a62";
const IDENTITY_ID = "0b6c1f5e-5d1a-4f2b-9a7e-1f2d3c4b5a61";
const CASE_ID = "4d2c8a3e-1b9f-4c7d-8e6a-5f4b3c2d1e0a";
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

function coreLink(accountId: string, id = LINK_ID): CoreAccountLink {
  return {
    accountLinkId: id,
    identityId: IDENTITY_ID,
    system: "wasla-move",
    accountId,
    basisChannelType: "telegram",
    basisVerifiedAt: new Date(NOW_S * 1000).toISOString(),
    status: "active",
    linkedAt: NOW.toISOString(),
    unlinkedAt: null,
  };
}

function reviewCase(over: Partial<CoreAccountLinkReviewCase> = {}): CoreAccountLinkReviewCase {
  return {
    reviewCaseId: CASE_ID,
    accountId: USER_ID,
    conflictKind: "identity_linked_elsewhere",
    status: "open",
    decision: null,
    openedAt: NOW.toISOString(),
    resolvedAt: null,
    ...over,
  };
}

interface CoreScript {
  link?: AccountLinkOutcome<CoreAccountLinkResult>;
  unlink?: AccountLinkOutcome<CoreAccountLink>;
  read?: AccountLinkOutcome<CoreAccountLink>;
  review?: AccountLinkOutcome<CoreAccountLinkReviewCase>;
}

function fakeCore(script: CoreScript, calls: string[]) {
  const core: CoreAccountLinkPort & {
    read(accountId: string): Promise<AccountLinkOutcome<CoreAccountLink>>;
  } = {
    async link(input) {
      calls.push(`link:${input.accountId}:${input.externalId}:${input.verifiedAt}`);
      return (
        script.link ?? {
          kind: "ok",
          value: { ...coreLink(input.accountId), created: true, identityCreated: true },
        }
      );
    },
    async unlink(accountId, reason) {
      calls.push(`unlink:${accountId}:${reason}`);
      return script.unlink ?? { kind: "ok", value: { ...coreLink(accountId), status: "unlinked" } };
    },
    async read(accountId) {
      calls.push(`read:${accountId}`);
      return script.read ?? { kind: "ok", value: coreLink(accountId) };
    },
    async readReviewCase(id) {
      calls.push(`review:${id}`);
      return script.review ?? { kind: "ok", value: reviewCase() };
    },
  };
  return core;
}

function memoryStore(initial: Record<string, CoreLinkMirror> = {}) {
  const rows = new Map(Object.entries(initial));
  const records: CoreLinkRecord[] = [];
  const store: CoreAccountLinkStore = {
    async read(userId) {
      return ok(rows.get(userId) ?? null);
    },
    async record(entry) {
      records.push(entry);
      const prev = rows.get(entry.userId);
      const base: CoreLinkMirror = prev ?? {
        state: "unlinked",
        account_link_id: null,
        identity_id: null,
        basis_channel: null,
        basis_verified_at: null,
        review_case_id: null,
        blocking_account_link_id: null,
        linked_at: null,
        unlinked_at: null,
        updated_at: NOW.toISOString(),
      };
      let next: CoreLinkMirror | null = base;
      if (entry.action === "linked" || entry.action === "link_repeated") {
        next = {
          ...base,
          state: "linked",
          account_link_id: entry.accountLinkId ?? null,
          identity_id: entry.identityId ?? null,
          basis_channel: "telegram",
          basis_verified_at: entry.verifiedAt ?? null,
          review_case_id: null,
          blocking_account_link_id: null,
        };
      } else if (entry.action === "conflict") {
        next = {
          ...base,
          state: "conflict",
          review_case_id: entry.reviewCaseId ?? null,
          blocking_account_link_id: entry.accountLinkId ?? null,
        };
      } else {
        next = prev === undefined ? null : { ...base, state: "unlinked" };
      }
      if (next !== null) rows.set(entry.userId, next);
      return ok(next);
    },
  };
  return { store, records, rows };
}

interface HarnessOptions {
  readonly core?: CoreScript;
  readonly initial?: Record<string, CoreLinkMirror>;
  readonly omitLink?: boolean;
  readonly blocked?: boolean;
  readonly limiter?: { readonly name: MoveCoreLinkLimiter; readonly limiter: RateLimiter };
}

function harness(options: HarnessOptions = {}) {
  const calls: string[] = [];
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
  const mem = memoryStore(options.initial);
  const big = () => createMemoryRateLimiter({ limit: 10_000, windowSeconds: 60 });
  const limits: Record<MoveCoreLinkLimiter, RateLimiter> = {
    readPerUser: big(),
    linkPerUser: big(),
    unlinkPerUser: big(),
  };
  if (options.limiter !== undefined) limits[options.limiter.name] = options.limiter.limiter;
  const app = createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    moveCoreLink: {
      viewer,
      ...(options.omitLink === true
        ? {}
        : {
            link: {
              store: mem.store,
              core: fakeCore(options.core ?? {}, calls),
              verifier: createTelegramInitDataVerifier({
                bots: [
                  { name: "driver", token: FAKE_DRIVER_BOT_TOKEN },
                  { name: "rider", token: FAKE_RIDER_BOT_TOKEN },
                ],
              }),
              now: () => NOW,
            },
          }),
      limits,
    },
  });
  return { app, calls, mem };
}

function token(): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    { telegramUserId: TELEGRAM_ID, bot: "rider", authDateSeconds: NOW_S },
    NOW.getTime(),
  );
  if (!issued.ok) throw new Error("إصدارٌ فاشل");
  return issued.value.accessToken;
}

function initData(
  id = Number(TELEGRAM_ID),
  authDate = NOW_S - 10,
  botToken = FAKE_RIDER_BOT_TOKEN,
) {
  return buildInitData({ botToken, authDateSeconds: authDate, user: { id, first_name: "س" } });
}

type App = ReturnType<typeof harness>["app"];

async function call(app: App, method: "GET" | "POST", path: string, body?: unknown, auth = true) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (auth) headers.authorization = `Bearer ${token()}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  const response = await app.fetch(new Request(`http://localhost${path}`, init));
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const PATH = "/v1/move/identity/core-link";

describe("WR-87 — الربطُ بفعلٍ صريحٍ ومعرّفٍ مُتحقَّق", () => {
  it("initData موقَّعٌ طازجٌ لصاحبِ الجلسة ⇒ CORE ثمّ المرآة، و`verified_at` = وقتُ توقيعِ تيليجرام", async () => {
    const h = harness();
    const res = await call(h.app, "POST", PATH, { initData: initData() });
    expect(res.status).toBe(200);
    expect((res.json.link as CoreLinkMirror).state).toBe("linked");
    expect(h.calls).toEqual([
      `link:${USER_ID}:${TELEGRAM_ID}:${new Date((NOW_S - 10) * 1000).toISOString()}`,
    ]);
    expect(h.mem.records.map((r) => [r.action, r.actor])).toEqual([["linked", "account"]]);
  });

  it("معرّفُ تيليجرامَ في initData غيرُ معرّفِ الجلسة ⇒ 403 ولا نداءَ لـCORE ولا كتابة", async () => {
    const h = harness();
    const res = await call(h.app, "POST", PATH, { initData: initData(5550002) });
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("TELEGRAM_IDENTITY_MISMATCH");
    expect(h.calls).toEqual([]);
    expect(h.mem.records).toEqual([]);
  });

  it("توقيعٌ مزوّرٌ أو initData قديمٌ ⇒ 401 ولا نداءَ لـCORE", async () => {
    for (const bad of [
      initData(Number(TELEGRAM_ID), NOW_S - 10, "999:not-our-bot"),
      initData(Number(TELEGRAM_ID), NOW_S - 3600),
    ]) {
      const h = harness();
      const res = await call(h.app, "POST", PATH, { initData: bad });
      expect(res.status).toBe(401);
      expect(res.json.error).toBe("TELEGRAM_PROOF_REJECTED");
      expect(h.calls).toEqual([]);
    }
  });

  it("الجسمُ حقلٌ واحدٌ لا غير: لا هاتفَ ولا اسمَ ولا معرّفَ يُرسَلُ بجانبِه", async () => {
    const h = harness();
    for (const body of [
      {},
      { initData: initData(), telegramUserId: TELEGRAM_ID },
      { phone: "+966500000000" },
      [initData()],
      "x",
    ]) {
      const res = await call(h.app, "POST", PATH, body);
      expect([400]).toContain(res.status);
    }
    expect(h.calls).toEqual([]);
  });

  it("CORE `409` ⇒ `409 CORE_LINK_CONFLICT` بحالةِ المراجعةِ المركزيّة، والمرآةُ تحفظُ معرّفَها والربطَ الحاجب", async () => {
    const h = harness({
      core: {
        link: {
          kind: "conflict",
          detail: "x",
          reviewCaseId: CASE_ID,
          blockingAccountLinkId: BLOCKING_LINK,
        },
      },
    });
    const res = await call(h.app, "POST", PATH, { initData: initData() });
    expect(res.status).toBe(409);
    expect(res.json.error).toBe("CORE_LINK_CONFLICT");
    expect((res.json.review as { review_case_id: string }).review_case_id).toBe(CASE_ID);
    const link = res.json.link as CoreLinkMirror;
    expect([link.state, link.review_case_id, link.blocking_account_link_id]).toEqual([
      "conflict",
      CASE_ID,
      BLOCKING_LINK,
    ]);
    // لا إعادةَ آليّة: نداءُ ربطٍ واحدٌ ثمّ قراءةُ الحالة.
    expect(h.calls.filter((c) => c.startsWith("link:")).length).toBe(1);
  });

  it("`409` بلا معرّفِ حالةٍ مخالفةُ عقد ⇒ 502 ولا مرآةَ تعارضٍ بلا مرجع", async () => {
    const h = harness({
      core: {
        link: { kind: "conflict", detail: "x", reviewCaseId: null, blockingAccountLinkId: null },
      },
    });
    const res = await call(h.app, "POST", PATH, { initData: initData() });
    expect(res.status).toBe(502);
    expect(h.mem.records).toEqual([]);
  });

  it("CORE غيرُ متاح ⇒ 503 ولا كتابة؛ وCORE يُجيبُ بحسابٍ آخر ⇒ 502 ولا كتابة", async () => {
    const down = harness({ core: { link: { kind: "retry", detail: "TIMEOUT" } } });
    expect((await call(down.app, "POST", PATH, { initData: initData() })).status).toBe(503);
    expect(down.mem.records).toEqual([]);
    const other = harness({
      core: {
        link: {
          kind: "ok",
          value: { ...coreLink(OLD_USER), created: true, identityCreated: false },
        },
      },
    });
    expect((await call(other.app, "POST", PATH, { initData: initData() })).status).toBe(502);
    expect(other.mem.records).toEqual([]);
  });
});

describe("WR-87 — القراءةُ والفكُّ الصريح", () => {
  it("لا ربطَ ⇒ `link: null`؛ وتعارضٌ ⇒ حالةُ المراجعةِ من CORE حيًّا", async () => {
    const empty = harness();
    const none = await call(empty.app, "GET", PATH);
    expect(none.status).toBe(200);
    expect(none.json.link).toBeNull();
    expect(empty.calls).toEqual([]);

    const h = harness({
      initial: {
        [USER_ID]: {
          state: "conflict",
          account_link_id: null,
          identity_id: null,
          basis_channel: null,
          basis_verified_at: null,
          review_case_id: CASE_ID,
          blocking_account_link_id: BLOCKING_LINK,
          linked_at: null,
          unlinked_at: null,
          updated_at: NOW.toISOString(),
        },
      },
      core: { review: { kind: "ok", value: reviewCase({ status: "in_review" }) } },
    });
    const res = await call(h.app, "GET", PATH);
    expect((res.json.review as { status: string }).status).toBe("in_review");
    expect(h.calls).toEqual([`review:${CASE_ID}`]);
  });

  it("الفكُّ بسببٍ من القائمةِ المغلقةِ وحدَها، ويُسجَّلُ بعدَ جوابِ CORE", async () => {
    const h = harness();
    expect((await call(h.app, "POST", `${PATH}/unlink`, { reason: "because" })).status).toBe(400);
    expect(h.calls).toEqual([]);
    const res = await call(h.app, "POST", `${PATH}/unlink`, { reason: "account_request" });
    expect(res.status).toBe(200);
    expect(h.calls).toEqual([`unlink:${USER_ID}:account_request`]);
    expect(h.mem.records.map((r) => [r.action, r.reasonCode])).toEqual([
      ["unlinked", "account_request"],
    ]);
    const missing = harness({ core: { unlink: { kind: "not_found" } } });
    expect(
      (await call(missing.app, "POST", `${PATH}/unlink`, { reason: "account_request" })).status,
    ).toBe(404);
    expect(missing.mem.records).toEqual([]);
  });
});

describe("WR-87 — الترتيبُ والحدود", () => {
  const ROUTES: readonly {
    method: "GET" | "POST";
    path: string;
    body?: unknown;
    limiter: MoveCoreLinkLimiter;
  }[] = [
    { method: "GET", path: PATH, limiter: "readPerUser" },
    { method: "POST", path: PATH, body: { initData: "x" }, limiter: "linkPerUser" },
    {
      method: "POST",
      path: `${PATH}/unlink`,
      body: { reason: "account_request" },
      limiter: "unlinkPerUser",
    },
  ];

  it("بلا جلسةٍ ⇒ 401، ومحظورٌ ⇒ 403، وبلا ضبطِ CORE ⇒ 503 — ولا نداءَ لـCORE", async () => {
    for (const r of ROUTES) {
      const h = harness();
      expect((await call(h.app, r.method, r.path, r.body, false)).status).toBe(401);
      const blocked = harness({ blocked: true });
      expect((await call(blocked.app, r.method, r.path, r.body)).status).toBe(403);
      const off = harness({ omitLink: true });
      const res = await call(off.app, r.method, r.path, r.body);
      expect([res.status, res.json.error]).toEqual([503, "CORE_LINK_NOT_CONFIGURED"]);
      expect([...h.calls, ...blocked.calls, ...off.calls]).toEqual([]);
    }
  });

  it("الحدودُ الثلاثةُ بأرقامِ السِجلِّ نفسِها حتى 429", async () => {
    for (const r of ROUTES) {
      const policy = ROUTE_POLICIES.find((p) => p.method === r.method && p.path === r.path);
      const entry = policy?.limits.find((l) => l.keyDimension === DIMENSION);
      if (entry === undefined) throw new Error(`لا حدَّ: ${r.method} ${r.path}`);
      const limiter = createMemoryRateLimiter({
        limit: entry.limit,
        windowSeconds: entry.windowSeconds,
      });
      const h = harness({ limiter: { name: r.limiter, limiter } });
      for (let i = 0; i < entry.limit; i += 1) {
        expect((await call(h.app, r.method, r.path, r.body)).status).not.toBe(429);
      }
      expect((await call(h.app, r.method, r.path, r.body)).status).toBe(429);
    }
  });

  it("جدولُ الحالاتِ مغلق: كلُّ رمزٍ عامٍّ له حالةٌ معلنة", () => {
    for (const code of [
      "TELEGRAM_PROOF_REJECTED",
      "TELEGRAM_IDENTITY_MISMATCH",
      "CORE_LINK_CONFLICT",
      "CORE_LINK_NOT_FOUND",
      "CORE_LINK_REJECTED",
      "CORE_LINK_UNAVAILABLE",
      "CORE_LINK_STORE_FAILED",
      "ACCOUNT_NOT_FOUND",
    ]) {
      expect(CORE_LINK_STATUS[code]).toBeDefined();
    }
  });
});

describe("WR-87 — الفكُّ بعدَ حكمِ مراجعةٍ في CORE (فعلُ مشغِّلٍ صريح)", () => {
  const conflictMirror: CoreLinkMirror = {
    state: "conflict",
    account_link_id: null,
    identity_id: null,
    basis_channel: null,
    basis_verified_at: null,
    review_case_id: CASE_ID,
    blocking_account_link_id: BLOCKING_LINK,
    linked_at: null,
    unlinked_at: null,
    updated_at: NOW.toISOString(),
  };

  it("حالةٌ لم يُحكَمْ فيها `upheld` ⇒ رفضٌ ولا فكّ", async () => {
    for (const status of ["open", "in_review", "resolved_dismissed"] as const) {
      const calls: string[] = [];
      const mem = memoryStore({ [USER_ID]: conflictMirror });
      const out = await unlinkAfterReview(
        {
          store: mem.store,
          core: fakeCore(
            {
              review: {
                kind: "ok",
                value: reviewCase({
                  status,
                  decision: status === "resolved_dismissed" ? "dismissed" : null,
                }),
              },
            },
            calls,
          ),
        },
        { reviewCaseId: CASE_ID, blockingAccountId: OLD_USER },
      );
      expect(out.ok).toBe(false);
      expect(calls.some((c) => c.startsWith("unlink:"))).toBe(false);
    }
  });

  it("الحسابُ المُسمّى ليسَ صاحبَ الربطِ الحاجبِ عينِه ⇒ رفضٌ ولا فكّ (مساواةُ معرّفٍ لا تشابه)", async () => {
    const calls: string[] = [];
    const mem = memoryStore({ [USER_ID]: conflictMirror });
    const out = await unlinkAfterReview(
      {
        store: mem.store,
        core: fakeCore(
          {
            review: {
              kind: "ok",
              value: reviewCase({ status: "resolved_upheld", decision: "upheld" }),
            },
            read: { kind: "ok", value: coreLink(OLD_USER, LINK_ID) },
          },
          calls,
        ),
      },
      { reviewCaseId: CASE_ID, blockingAccountId: OLD_USER },
    );
    expect(out.ok === false && out.error).toBe("CORE_LINK_NOT_FOUND");
    expect(calls.some((c) => c.startsWith("unlink:"))).toBe(false);
  });

  it("`upheld` والربطُ الحاجبُ مطابق ⇒ فكٌّ عندَ CORE بسببٍ يُسمّي الحالة، وسطرُ `operator` في السجلّ", async () => {
    const calls: string[] = [];
    const mem = memoryStore({ [USER_ID]: conflictMirror });
    const out = await unlinkAfterReview(
      {
        store: mem.store,
        core: fakeCore(
          {
            review: {
              kind: "ok",
              value: reviewCase({ status: "resolved_upheld", decision: "upheld" }),
            },
            read: { kind: "ok", value: coreLink(OLD_USER, BLOCKING_LINK) },
          },
          calls,
        ),
      },
      { reviewCaseId: CASE_ID, blockingAccountId: OLD_USER },
    );
    expect(out.ok).toBe(true);
    expect(calls).toEqual([
      `review:${CASE_ID}`,
      `read:${OLD_USER}`,
      `unlink:${OLD_USER}:review_upheld:${CASE_ID}`,
    ]);
    expect(mem.records).toEqual([
      {
        userId: OLD_USER,
        action: "unlinked",
        actor: "operator",
        reviewCaseId: CASE_ID,
        reasonCode: "review_upheld",
      },
    ]);
    // الطالبُ لا يُعادُ ربطُه آليًّا: مرآتُه باقيةٌ في التعارضِ حتى يربطَ بفعلِه.
    expect(mem.rows.get(USER_ID)?.state).toBe("conflict");
  });

  it("CORE لا يعرفُ الحالة ⇒ REVIEW_CASE_NOT_FOUND؛ متعطّلٌ ⇒ CORE_LINK_UNAVAILABLE", async () => {
    const mem = memoryStore({ [USER_ID]: conflictMirror });
    const gone = await unlinkAfterReview(
      { store: mem.store, core: fakeCore({ review: { kind: "not_found" } }, []) },
      { reviewCaseId: CASE_ID, blockingAccountId: OLD_USER },
    );
    expect(gone.ok === false && gone.error).toBe("REVIEW_CASE_NOT_FOUND");
    const down = await unlinkAfterReview(
      { store: mem.store, core: fakeCore({ review: { kind: "retry", detail: "x" } }, []) },
      { reviewCaseId: CASE_ID, blockingAccountId: OLD_USER },
    );
    expect(down.ok === false && down.error).toBe("CORE_LINK_UNAVAILABLE");
  });
});
