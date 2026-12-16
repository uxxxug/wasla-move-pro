/**
 * الغرض: `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ في الغرفةِ المباشرة خارجَ القاعدة:
 *   (1) قراءةُ الطلبِ والجوابِ في النطاق (`client_action_id` · السبب ≤ 140 · محارفُ التحكّم · Fail-Closed)؛
 *   (2) حالتا الاستخدام: الإشارةُ على `done` وحدَه، والسجلُّ بلا سببٍ ولا طلبِ بديل؛
 *   (3) المساران: `404` والرايةُ مطفأة، `401` ثمّ `ACCOUNT_BLOCKED`، `400` · `413` · `409` · `422` · `503`،
 *       و`Cache-Control: no-store` في كلِّ ردّ؛
 *   (4) `cards:changed` بلا حمولةٍ عبرَ القناة، وبحكمِ WR-72 لكلِّ مقبس، وعبرَ إشارةِ النسخِ الداخليّة؛
 *   (5) عميلُ التطبيقِ المصغَّر يُسقِطُ ما لا يُفهَم، ولا تخزينَ محلّيًّا.
 * الحالة: اختبار فعلي — خادمُ Socket.IO حقيقيٌّ على منفذٍ محلّيّ ومخزنٌ بديلٌ بالذاكرة. سلوكُ SQL في
 *   `tests/integration/wr-75-direct-chat-cards.test.ts`، والنسخُ الثلاث في
 *   `tests/integration/wr-75-direct-chat-cards-multi-instance.test.ts`.
 * ينتمي إلى: tests/unit
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as IoServer } from "socket.io";
import { type Socket as ClientSocket, io as connect } from "socket.io-client";
import {
  type ChatChannel,
  createChatChannel,
} from "../../apps/gateway/src/realtime/chat-channel.ts";
import { createDirectChatRoutes } from "../../apps/gateway/src/routes/direct-chat.ts";
import { createInternalOffersSignalRoutes } from "../../apps/gateway/src/routes/internal-offers-signal.ts";
import {
  type DirectCardsDeps,
  type DirectCardsStore,
  runDirectCardAction,
} from "../../packages/application/direct-cards/index.ts";
import type {
  MiniAppSessionReader,
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import type { ResolveViewerDeps } from "../../packages/application/identity/resolve-viewer.ts";
import type { OrderChatStore } from "../../packages/application/messaging/order-chat.ts";
import {
  parseCardActionRequest,
  readCardOutcome,
  readCardsView,
} from "../../packages/domain/direct-cards/index.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const ROOM = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const DAY = "a1b2c3d4-e5f6-4890-abcd-ef1234567890";
const NOW = new Date("2026-12-09T09:00:00.000Z");

const body = (over: Record<string, unknown> = {}) => ({
  type: "routine_day",
  ref: DAY,
  action: "day.confirm",
  expected_state: "SCHEDULED",
  client_action_id: "abcdEFGH_1234-xy",
  ...over,
});

// ── (1) النطاق ─────────────────────────────────────────────────────────────────

describe("WR-75 — قراءةُ طلبِ الفعل", () => {
  it("طلبٌ سليمٌ يُقرأ كما هو", () => {
    expect(parseCardActionRequest(body())).toEqual({
      type: "routine_day",
      ref: DAY,
      action: "day.confirm",
      expectedState: "SCHEDULED",
      reason: null,
      orderId: null,
      clientActionId: "abcdEFGH_1234-xy",
    });
  });

  it("`client_action_id` بصيغتِه وطولِه وإلّا رُفِض", () => {
    for (const id of [
      undefined,
      "",
      "short",
      "a".repeat(65),
      "has space1",
      "ok.dots123",
      12345678,
    ]) {
      expect(parseCardActionRequest(body({ client_action_id: id }))).toBeNull();
    }
    expect(parseCardActionRequest(body({ client_action_id: "a".repeat(64) }))).not.toBeNull();
    expect(parseCardActionRequest(body({ client_action_id: "a".repeat(8) }))).not.toBeNull();
  });

  it("السببُ مطلوبٌ للإلغاءِ والاعتذار، ≤ 140، بلا محارفِ تحكّم", () => {
    expect(parseCardActionRequest(body({ action: "day.cancel" }))).toBeNull();
    expect(parseCardActionRequest(body({ action: "day.cancel", reason: "   " }))).toBeNull();
    expect(
      parseCardActionRequest(body({ action: "day.cancel", reason: "x".repeat(141) })),
    ).toBeNull();
    expect(
      parseCardActionRequest(body({ action: "day.apologize", reason: "a\u0000b" })),
    ).toBeNull();
    expect(
      parseCardActionRequest(body({ action: "day.cancel", reason: "x".repeat(140) }))?.reason,
    ).toBe("x".repeat(140));
  });

  it("نوعٌ أو فعلٌ أو مرجعٌ غريب ⇒ `null`، ولا `day.complete` ولا `link` عامّ", () => {
    expect(parseCardActionRequest(body({ type: "delivery" }))).toBeNull();
    expect(parseCardActionRequest(body({ action: "day.complete" }))).toBeNull();
    expect(parseCardActionRequest(body({ action: "link" }))).toBeNull();
    expect(parseCardActionRequest(body({ action: "day.delay" }))).toBeNull();
    expect(parseCardActionRequest(body({ ref: "not-a-uuid" }))).toBeNull();
    expect(parseCardActionRequest(null)).toBeNull();
    expect(parseCardActionRequest([])).toBeNull();
  });

  it("بطاقةُ البديلِ تسقطُ إن وصلت دورًا غيرَ المالك (Fail-Closed)", () => {
    const raw = {
      ok: true,
      role: "driver",
      cards: [
        {
          type: "move_order",
          source: "handoff",
          ref: DAY,
          label: "x",
          state: "HANDED_OFF_TO_MOVE",
          order: null,
          actions: ["day.recover_move_order"],
        },
      ],
    };
    expect(readCardsView(raw)?.cards).toEqual([]);
  });

  it("جوابُ الأمرِ يُقرأ بلا ثقة", () => {
    expect(readCardOutcome({ ok: true, outcome: "already", state: "DRIVER_CONFIRMED" })).toEqual({
      kind: "already",
      state: "DRIVER_CONFIRMED",
    });
    expect(readCardOutcome({ ok: false, reason: "STATE_CHANGED", state: "SKIPPED" })?.kind).toBe(
      "state_changed",
    );
    expect(readCardOutcome({ ok: false, reason: "CARD_NOT_FOUND" })?.kind).toBe("not_found");
    expect(readCardOutcome("garbage")).toBeNull();
  });
});

// ── (2) حالتا الاستخدام ────────────────────────────────────────────────────────

const sessions = {
  read: async (token: string) =>
    token === "good"
      ? ok({
          telegramUserId: "777000555",
          bot: "rider",
          sessionId: "s1",
          issuedAtSeconds: 0,
          expiresAtSeconds: 9_999_999_999,
        })
      : err({ code: "SESSION_REJECTED", reason: "BAD_SIGNATURE" }),
} as unknown as MiniAppSessionReader;

function cardsDeps(command: unknown, view: unknown = { ok: true, role: "rider", cards: [] }) {
  const changed: string[] = [];
  const logs: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const store: DirectCardsStore = {
    view: async () => {
      calls.push("view");
      return view === "fail" ? err("FAILED") : ok(view);
    },
    command: async () => {
      calls.push("command");
      return command === "fail" ? err("FAILED") : ok(command);
    },
  };
  const deps: DirectCardsDeps = {
    sessions,
    store,
    now: () => NOW,
    onChanged: (threadId) => changed.push(threadId),
    log: (_event, meta) => logs.push(meta),
  };
  return { deps, changed, logs, calls };
}

describe("WR-75 — حالتا الاستخدام", () => {
  const request = parseCardActionRequest(body({ action: "day.cancel", reason: "سبب خاص لا يُسجَّل" }));
  if (request === null) throw new Error("fixture");

  it("`done` ⇒ إشارةٌ واحدة؛ `already` والرفضُ و`STATE_CHANGED` ⇒ لا إشارة", async () => {
    for (const [command, signals] of [
      [{ ok: true, outcome: "done", state: "CANCELLED_WITH_REASON" }, 1],
      [{ ok: true, outcome: "already", state: "CANCELLED_WITH_REASON" }, 0],
      [{ ok: false, reason: "STATE_CHANGED", state: "SKIPPED" }, 0],
      [{ ok: false, reason: "ACTION_NOT_ALLOWED" }, 0],
      [{ ok: false, reason: "CARD_NOT_FOUND" }, 0],
    ] as const) {
      const h = cardsDeps(command);
      await runDirectCardAction(h.deps, { accessToken: "good", threadId: ROOM, request });
      expect(h.changed.length).toBe(signals);
    }
  });

  it("السجلُّ يحملُ `client_action_id` والنوعَ والفعلَ والنتيجة — لا سببَ ولا طلبَ بديل", async () => {
    const h = cardsDeps({ ok: true, outcome: "done", state: "CANCELLED_WITH_REASON" });
    await runDirectCardAction(h.deps, { accessToken: "good", threadId: ROOM, request });
    expect(h.logs).toEqual([
      {
        client_action_id: "abcdEFGH_1234-xy",
        type: "routine_day",
        action: "day.cancel",
        outcome: "done",
      },
    ]);
    expect(JSON.stringify(h.logs)).not.toContain("سبب");
  });

  it("بلا جلسة ⇒ `SESSION_REQUIRED` قبلَ أيِّ نداءٍ للمخزن", async () => {
    const h = cardsDeps({ ok: true, outcome: "done" });
    const result = await runDirectCardAction(h.deps, {
      accessToken: undefined,
      threadId: ROOM,
      request,
    });
    expect(result).toEqual({ ok: false, error: "SESSION_REQUIRED" });
    expect(h.calls).toEqual([]);
  });
});

// ── (3) المساران ──────────────────────────────────────────────────────────────

function harness(opts: {
  readonly enabled: boolean;
  readonly account?: ViewerAccount | "fail";
  readonly command?: unknown;
  readonly view?: unknown;
}) {
  const reads: string[] = [];
  const accounts: ViewerAccountReader = {
    findByTelegramUserId: async (tg) => {
      reads.push(tg);
      const a = opts.account ?? { role: "rider", isBlocked: false, languageCode: "ar" };
      return a === "fail" ? err({ reason: "READER_ERROR" } as never) : ok(a);
    },
  };
  const directViewer: ResolveViewerDeps = { sessions, accounts, now: () => NOW };
  const h = cardsDeps(
    opts.command ?? { ok: true, outcome: "done", state: "DRIVER_CONFIRMED" },
    opts.view,
  );
  const app = createDirectChatRoutes({
    directViewer,
    ...(opts.enabled ? { cards: h.deps } : {}),
  });
  return { app, reads, ...h };
}

const GET_PATH = `/v1/direct/${ROOM}/cards`;
const POST_PATH = `/v1/direct/${ROOM}/cards/actions`;

function post(app: ReturnType<typeof harness>["app"], payload: unknown, token = "good") {
  return app.request(POST_PATH, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

describe("WR-75 — المساران", () => {
  it("الرايةُ مطفأة ⇒ `404` للمسارَين، بلا نداءٍ للمخزن، و`no-store`", async () => {
    const h = harness({ enabled: false });
    const get = await h.app.request(GET_PATH, { headers: { authorization: "Bearer good" } });
    const act = await post(h.app, body());
    for (const res of [get, act]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(h.calls).toEqual([]);
  });

  it("الحارسُ نفسُه: بلا رمز ⇒ `401` قبلَ قراءةِ الحساب، ثمّ `ACCOUNT_BLOCKED`", async () => {
    const h = harness({
      enabled: true,
      account: { role: "rider", isBlocked: true, languageCode: "ar" },
    });
    const anon = await h.app.request(GET_PATH);
    expect(anon.status).toBe(401);
    expect(h.reads).toEqual([]);
    for (const res of [
      await h.app.request(GET_PATH, { headers: { authorization: "Bearer good" } }),
      await post(h.app, body()),
    ]) {
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ ok: false, error: "ACCOUNT_BLOCKED" });
    }
    expect(h.calls).toEqual([]);
  });

  it("جسمٌ مشوَّه ⇒ `400 MALFORMED`، وجسمٌ ضخم ⇒ `413`، بلا نداءٍ للمخزن", async () => {
    const h = harness({ enabled: true });
    for (const bad of ["{not json", JSON.stringify(body({ client_action_id: "x" })), "[]"]) {
      const res = await post(h.app, bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: "MALFORMED" });
    }
    const huge = await post(h.app, JSON.stringify(body({ pad: "x".repeat(5000) })));
    expect(huge.status).toBe(413);
    expect(h.calls).toEqual([]);
  });

  it("النتائج: `200 done/already` · `409 STATE_CHANGED` · `422` · `404 CARD_NOT_FOUND` · `503`", async () => {
    const cases: readonly [unknown, number, Record<string, unknown>][] = [
      [
        { ok: true, outcome: "done", state: "DRIVER_CONFIRMED" },
        200,
        { ok: true, outcome: "done" },
      ],
      [{ ok: true, outcome: "already", state: "DRIVER_CONFIRMED" }, 200, { outcome: "already" }],
      [{ ok: false, reason: "STATE_CHANGED", state: "SKIPPED" }, 409, { error: "STATE_CHANGED" }],
      [{ ok: false, reason: "ACTION_NOT_ALLOWED" }, 422, { error: "ACTION_NOT_ALLOWED" }],
      [{ ok: false, reason: "CARD_NOT_FOUND" }, 404, { error: "CARD_NOT_FOUND" }],
      ["fail", 503, { error: "CARDS_UNAVAILABLE" }],
      [{ weird: true }, 503, { error: "CARDS_UNAVAILABLE" }],
    ];
    for (const [command, status, shape] of cases) {
      const h = harness({ enabled: true, command });
      const res = await post(h.app, body());
      expect(res.status).toBe(status);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject(shape);
    }
  });

  it("القراءة: `CARD_NOT_FOUND` موحَّدٌ ⇒ `404`؛ تعذّرُ القاعدة ⇒ `503 CARDS_UNAVAILABLE`", async () => {
    const missing = harness({ enabled: true, view: { ok: false, reason: "CARD_NOT_FOUND" } });
    const res = await missing.app.request(GET_PATH, { headers: { authorization: "Bearer good" } });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, error: "CARD_NOT_FOUND" });
    const down = harness({ enabled: true, view: "fail" });
    const res2 = await down.app.request(GET_PATH, { headers: { authorization: "Bearer good" } });
    expect(res2.status).toBe(503);
    expect(await res2.json()).toEqual({ ok: false, error: "CARDS_UNAVAILABLE" });
  });

  it("البوّابةُ لا تُركِّبُ البطاقاتِ إلّا بـ`DIRECT_CHAT_CARDS=enabled`", () => {
    const source = readFileSync("apps/gateway/src/index.ts", "utf8");
    expect(source).toContain('process.env.DIRECT_CHAT_CARDS === "enabled"');
    const render = readFileSync("deploy/legacy/render/render.yaml.retired", "utf8");
    expect(render).not.toContain("DIRECT_CHAT_CARDS");
  });
});

// ── (4) `cards:changed` ────────────────────────────────────────────────────────

const world = { blocked: false };
const chatStore = {
  list: async (input: { telegramUserId: string; orderId: string }) => {
    if (input.orderId === ROOM && world.blocked) return err({ reason: "CHAT_NOT_FOUND" });
    return ok({
      myRole: input.telegramUserId === "1" ? "rider" : "driver",
      messages: [],
      direct: {},
    });
  },
  touchPresence: async () => ok({ ok: true }),
} as unknown as OrderChatStore;

let http: HttpServer;
let io: IoServer;
let channel: ChatChannel;
let url = "";
const clients: ClientSocket[] = [];

beforeAll(async () => {
  http = createServer();
  io = new IoServer(http);
  channel = createChatChannel({
    io,
    sessions: { verify: async (token) => ({ telegramUserId: token }) },
    store: chatStore,
  });
  channel.start();
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const c of clients) c.close();
  io.close();
  await new Promise<void>((resolve) => http.close(() => resolve()));
});

function client(telegramUserId: string): ClientSocket {
  const socket = connect(url, {
    auth: { sessionToken: telegramUserId },
    transports: ["websocket"],
    forceNew: true,
  });
  clients.push(socket);
  return socket;
}

function join(socket: ClientSocket, orderId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("chat:joined", () => resolve());
    socket.once("chat:error", (e) => reject(new Error(JSON.stringify(e))));
    socket.emit("chat:join", { orderId });
  });
}

const settle = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));

describe("WR-75 — `cards:changed`", () => {
  it("يصلُ طرفَي الغرفةِ بلا حمولةٍ سوى معرّفِها", async () => {
    world.blocked = false;
    const rider = client("1");
    const driver = client("2");
    await join(rider, ROOM);
    await join(driver, ROOM);
    const seen: unknown[] = [];
    rider.on("cards:changed", (p: unknown) => seen.push(p));
    driver.on("cards:changed", (p: unknown) => seen.push(p));
    channel.publishCards(ROOM);
    await settle();
    expect(seen).toEqual([{ orderId: ROOM }, { orderId: ROOM }]);
  });

  it("بعدَ الحظر: لا يصلُ المقبسَ القديم (حكمُ WR-72 لكلِّ مقبس)", async () => {
    world.blocked = false;
    const driver = client("2");
    await join(driver, ROOM);
    const seen: unknown[] = [];
    driver.on("cards:changed", (p: unknown) => seen.push(p));
    world.blocked = true;
    channel.publishCards(ROOM);
    await settle(400);
    expect(seen).toEqual([]);
    world.blocked = false;
  });

  it("إشارةُ النسخِ الداخليّة: `cards: true` ⇒ `publishCards`، وصدى النسخةِ نفسِها يُتجاهَل", async () => {
    const published: string[] = [];
    const app = createInternalOffersSignalRoutes({
      isDriverConnected: () => false,
      notifyDriver: () => {},
      secret: "s".repeat(32),
      origin: "me",
      chat: { publish: () => {}, publishCards: (orderId) => published.push(orderId) },
    });
    const send = (origin: string) =>
      app.request("/internal/realtime/chat-signal", {
        method: "POST",
        headers: { "x-internal-secret": "s".repeat(32), "content-type": "application/json" },
        body: JSON.stringify({ order_id: ROOM, cards: true, origin }),
      });
    expect((await send("other")).status).toBe(200);
    expect(await (await send("me")).json()).toEqual({ ok: true, emitted: false });
    expect(published).toEqual([ROOM]);
  });
});

// ── (5) عميلُ التطبيقِ المصغَّر ────────────────────────────────────────────────

describe("WR-75 — عميلُ التطبيق المصغَّر", () => {
  // قراءةُ البطاقاتِ في العميل (`parseCards`) تُختبَرُ في `apps/miniapp/src/surfaces/direct/wr-75-direct-cards.test.tsx`
  // (الجذرُ بلا مكتبةِ DOM، وعميلُ المتصفّحِ يجرُّها).
  it("لا تخزينَ محلّيًّا ولا أصنافَ `wn-` ولا استيرادًا ديناميكيًّا جديدًا", () => {
    for (const file of [
      "apps/miniapp/src/surfaces/direct/DirectThreadCards.tsx",
      "apps/miniapp/src/surfaces/direct/direct-cards-api.ts",
      "apps/miniapp/src/surfaces/direct/direct-cards-labels.ts",
    ]) {
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB/i);
    }
    const css = readFileSync("apps/miniapp/src/styles/global.css", "utf8");
    expect(css).not.toMatch(/\.wn-|--wn-/);
    const main = readFileSync("apps/miniapp/src/main.tsx", "utf8");
    expect(main).not.toContain("DirectThreadCards");
  });
});
