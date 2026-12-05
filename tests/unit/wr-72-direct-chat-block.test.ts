/**
 * الغرض: `WR-72` (ADR 0334) — المحادثةُ المباشرةُ تخضعُ للحظرِ خارجَ القاعدة:
 *   (1) القناةُ الآنيّةُ لا تُرحِّلُ «يكتب…» ولا «متصل» ولا إشارةَ مكالمةٍ من غرفةٍ مباشرةٍ سقطَ حكمُها،
 *       وتُخرِجُ المقبسَ بصمت، وغرفةُ الطلبِ كما كانت؛
 *   (2) بوّابةُ `ACCOUNT_BLOCKED` على `/v1/direct/*` وحدَه، و`401` قبلَ أيِّ نداءٍ للمخزن؛
 *   (3) خطّافُ ما بعدَ الحظرِ في شبكةِ الثقةِ يُنادى للحظرِ وحدَه، وعطبُه لا يُفسِدُ الردّ؛
 *   (4) توصيلُ البوّابةِ وسياسةُ المحوِ (`directMessages`).
 * الحالة: اختبار فعلي — خادمُ Socket.IO حقيقيٌّ على منفذٍ محلّيّ ومخزنٌ بديلٌ بالذاكرة. سلوكُ SQL في
 *   `tests/integration/wr-72-direct-chat-block.test.ts`.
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
import { createTrustNetworkRoutes } from "../../apps/gateway/src/routes/trust-network.ts";
import type {
  MiniAppSessionReader,
  ViewerAccount,
  ViewerAccountReader,
} from "../../packages/application/identity/ports.ts";
import type { ResolveViewerDeps } from "../../packages/application/identity/resolve-viewer.ts";
import type {
  DirectChatDeps,
  DirectChatStore,
} from "../../packages/application/messaging/direct-chat.ts";
import type { OrderChatStore } from "../../packages/application/messaging/order-chat.ts";
import type { TrustNetworkStore } from "../../packages/application/network/trust-network.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import { TABLE_ERASURE } from "../../packages/shared/config/erasure-policy.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const DIRECT_ROOM = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const ORDER_ROOM = "a1b2c3d4-e5f6-4890-abcd-ef1234567890";
const CALL_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-01T09:00:00.000Z");

// ── (1) القناةُ الآنيّة ────────────────────────────────────────────────────────

/** الحظرُ حالةٌ في المخزنِ البديل: بعدَه الغرفةُ المباشرةُ «غيرُ موجودة» والحضورُ مرفوض. */
const world = { blocked: false, listCalls: 0, presenceCalls: 0 };

function roleOf(telegramUserId: string): "rider" | "driver" {
  return telegramUserId === "1" ? "rider" : "driver";
}

const store = {
  list: async (input: { telegramUserId: string; orderId: string }) => {
    world.listCalls += 1;
    if (input.orderId === DIRECT_ROOM) {
      if (world.blocked) return err({ reason: "CHAT_NOT_FOUND" });
      return ok({ myRole: roleOf(input.telegramUserId), messages: [], direct: {} });
    }
    return ok({ myRole: roleOf(input.telegramUserId), messages: [] });
  },
  touchPresence: async (input: { orderId: string }) => {
    world.presenceCalls += 1;
    if (input.orderId === DIRECT_ROOM && world.blocked) return err({ reason: "CHAT_NOT_FOUND" });
    return ok({ ok: true });
  },
} as unknown as OrderChatStore;

let http: HttpServer;
let io: IoServer;
let channel: ChatChannel;
let url = "";
const clients: ClientSocket[] = [];
const relayed: string[] = [];

beforeAll(async () => {
  http = createServer();
  io = new IoServer(http);
  channel = createChatChannel({
    io,
    sessions: { verify: async (token) => ({ telegramUserId: token }) },
    store,
    onCallRelayed: (event) => relayed.push(`${event.type}:${event.orderId}`),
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

/** يجمعُ أحداثَ مقبسٍ خلالَ نافذةٍ ثابتة. */
function collect(socket: ClientSocket, events: readonly string[]): string[] {
  const seen: string[] = [];
  for (const name of events)
    socket.on(name, (p: { orderId?: string }) => seen.push(`${name}:${p?.orderId}`));
  return seen;
}

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const EVENTS = ["chat:typing", "chat:presence", "call:signal"] as const;

function chatter(socket: ClientSocket, orderId: string): void {
  socket.emit("chat:presence", { orderId, active: true });
  socket.emit("chat:typing", { orderId });
  socket.emit("call:signal", { orderId, callId: CALL_ID, data: { type: "offer", sdp: "v=0" } });
}

describe("WR-72 — القناةُ الآنيّةُ تخضعُ للحظر", () => {
  it("قبلَ الحظر: الغرفةُ المباشرةُ تُرحِّلُ الحضورَ و«يكتب…» والإشارة", async () => {
    world.blocked = false;
    const rider = client("1");
    const driver = client("2");
    await join(rider, DIRECT_ROOM);
    await join(driver, DIRECT_ROOM);
    const seen = collect(driver, EVENTS);
    chatter(rider, DIRECT_ROOM);
    await settle();
    expect(seen.sort()).toEqual(
      [
        `call:signal:${DIRECT_ROOM}`,
        `chat:presence:${DIRECT_ROOM}`,
        `chat:typing:${DIRECT_ROOM}`,
      ].sort(),
    );
  });

  it("بعدَ الحظر: لا «متصل» ولا «يكتب…» ولا إشارة، والمقبسُ يُخرَجُ بلا ردٍّ يُميِّزُه", async () => {
    world.blocked = false;
    const rider = client("1");
    const driver = client("2");
    await join(rider, DIRECT_ROOM);
    await join(driver, DIRECT_ROOM);
    const seen = collect(driver, EVENTS);
    const riderErrors = collect(rider, ["chat:error"]);
    world.blocked = true;
    const relayedBefore = relayed.length;
    chatter(rider, DIRECT_ROOM);
    await settle(400);
    expect(seen).toEqual([]);
    // لا إلى النسخِ الأخرى أيضًا.
    expect(relayed.slice(relayedBefore).filter((r) => r.endsWith(DIRECT_ROOM))).toEqual([]);
    // لا `chat:error` يكشفُ سببًا: الإخراجُ صامت.
    expect(riderErrors).toEqual([]);
    // أُخرِجَ: إشارةٌ تاليةٌ ⇒ `CHAT_NOT_JOINED` كأيِّ غرفةٍ لم يدخلْها.
    const code = await new Promise<string>((resolve) => {
      rider.once("call:error", (e: { code: string }) => resolve(e.code));
      rider.emit("call:signal", {
        orderId: DIRECT_ROOM,
        callId: CALL_ID,
        data: { type: "candidate", candidate: "x" },
      });
    });
    expect(code).toBe("CHAT_NOT_JOINED");
    // والانضمامُ من جديد: الجوابُ نفسُه لغرفةٍ غيرِ موجودة.
    await expect(join(rider, DIRECT_ROOM)).rejects.toThrow("CHAT_NOT_FOUND");
    world.blocked = false;
  });

  it("الحضورُ في الغرفةِ المباشرةِ لا يُرحَّلُ ما لم تقبلْه القاعدة", async () => {
    world.blocked = false;
    const rider = client("1");
    const driver = client("2");
    await join(rider, DIRECT_ROOM);
    await join(driver, DIRECT_ROOM);
    const seen = collect(driver, ["chat:presence"]);
    world.blocked = true;
    rider.emit("chat:presence", { orderId: DIRECT_ROOM, active: true });
    await settle();
    expect(seen).toEqual([]);
    world.blocked = false;
  });

  /** بثُّ الخادم: `relayChatChanged`/`onPosted` (`publish`) وما يصلُ من النسخِ الأخرى (`publishCall`). */
  function serverBroadcast(orderId: string): void {
    channel.publish({ orderId, lastSeq: Number.MAX_SAFE_INTEGER });
    channel.publishCall({ type: "typing", orderId, fromRole: "rider" });
    channel.publishCall({ type: "presence", orderId, fromRole: "rider", active: true });
    channel.publishCall({
      type: "signal",
      orderId,
      callId: CALL_ID,
      fromRole: "rider",
      data: { type: "offer", sdp: "v=0" },
    });
  }
  const SERVER_EVENTS = ["chat:update", ...EVENTS] as const;

  it("بثُّ الخادمِ قبلَ الحظر (`relayChatChanged`): «جديد» و«يكتب…» والحضورُ والإشارةُ تصل", async () => {
    world.blocked = false;
    const driver = client("2");
    await join(driver, DIRECT_ROOM);
    const seen = collect(driver, SERVER_EVENTS);
    serverBroadcast(DIRECT_ROOM);
    await settle();
    expect(seen.sort()).toEqual(SERVER_EVENTS.map((e) => `${e}:${DIRECT_ROOM}`).sort());
  });

  it("بثُّ الخادمِ بعدَ الحظر: لا «جديد» ولا نشاطَ يصلُ المقبسَ القديم، و`call:state ended` وحدَه، ثمَّ يُخرَجُ بصمت", async () => {
    world.blocked = false;
    const driver = client("2");
    await join(driver, DIRECT_ROOM);
    // المقبسُ طرفٌ في المكالمةِ قبلَ الحظر: بلغَته حالتُها وهو عضو.
    channel.publishCall({ type: "state", orderId: DIRECT_ROOM, callId: CALL_ID, state: "ringing" });
    await settle();
    const seen = collect(driver, [...SERVER_EVENTS, "call:state", "chat:error"]);
    world.blocked = true;
    serverBroadcast(DIRECT_ROOM);
    channel.publishCall({ type: "state", orderId: DIRECT_ROOM, callId: CALL_ID, state: "ended" });
    await settle(400);
    expect(seen).toEqual([`call:state:${DIRECT_ROOM}`]);
    // أُخرِجَ: بثٌّ تالٍ لا يسألُ عنه ولا يصلُه، وإشارتُه ⇒ `CHAT_NOT_JOINED` كأيِّ غرفةٍ لم يدخلْها.
    const listBefore = world.listCalls;
    serverBroadcast(DIRECT_ROOM);
    await settle();
    expect(seen).toEqual([`call:state:${DIRECT_ROOM}`]);
    expect(world.listCalls).toBe(listBefore);
    const code = await new Promise<string>((resolve) => {
      driver.once("call:error", (e: { code: string }) => resolve(e.code));
      driver.emit("call:signal", {
        orderId: DIRECT_ROOM,
        callId: CALL_ID,
        data: { type: "candidate", candidate: "x" },
      });
    });
    expect(code).toBe("CHAT_NOT_JOINED");
    world.blocked = false;
  });

  const OTHER_CALL = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const callState = (orderId: string, callId: string, state: string) =>
    channel.publishCall({ type: "state", orderId, callId, state });
  /** يجمعُ `call:state` بحالتِها ومكالمتِها. */
  function collectStates(socket: ClientSocket): string[] {
    const seen: string[] = [];
    socket.on("call:state", (p: { orderId: string; callId: string; state: string }) =>
      seen.push(
        `${p.state}:${p.callId === CALL_ID ? "call" : "other"}:${p.orderId === DIRECT_ROOM ? "direct" : "order"}`,
      ),
    );
    return seen;
  }

  it("`call:state` في الغرفةِ المباشرةِ بعدَ الحظر: لا `ringing` ولا `active`، و`ended` لمكالمةِ الطرفِ وحدَها مرّةً واحدة", async () => {
    world.blocked = false;
    const rider = client("1");
    const driver = client("2");
    await join(rider, DIRECT_ROOM);
    await join(driver, DIRECT_ROOM);
    const riderSeen = collectStates(rider);
    const driverSeen = collectStates(driver);
    callState(DIRECT_ROOM, CALL_ID, "ringing");
    await settle();
    expect(riderSeen).toEqual(["ringing:call:direct"]);
    expect(driverSeen).toEqual(["ringing:call:direct"]);
    world.blocked = true;
    callState(DIRECT_ROOM, OTHER_CALL, "ringing");
    callState(DIRECT_ROOM, CALL_ID, "active");
    callState(DIRECT_ROOM, OTHER_CALL, "ended"); // مكالمةٌ لم يكنْ طرفًا فيها.
    callState(DIRECT_ROOM, CALL_ID, "ended"); // المكالمةُ التي قطعَها الحظر.
    callState(DIRECT_ROOM, CALL_ID, "ended"); // تكرارٌ لا يصل.
    callState(DIRECT_ROOM, OTHER_CALL, "active");
    await settle(400);
    expect(riderSeen).toEqual(["ringing:call:direct", "ended:call:direct"]);
    expect(driverSeen).toEqual(["ringing:call:direct", "ended:call:direct"]);
    world.blocked = false;
  });

  it("`ended` يبلغُ الطرفَ وإن أخرجَه حدثٌ سابقٌ من الغرفة، ولا حالةَ غيرُه", async () => {
    world.blocked = false;
    const driver = client("2");
    await join(driver, DIRECT_ROOM);
    const seen = collectStates(driver);
    callState(DIRECT_ROOM, CALL_ID, "active");
    await settle();
    world.blocked = true;
    callState(DIRECT_ROOM, CALL_ID, "active"); // يُخرِجُه ولا يصل.
    await settle();
    expect(seen).toEqual(["active:call:direct"]);
    const listBefore = world.listCalls;
    callState(DIRECT_ROOM, OTHER_CALL, "ringing");
    callState(DIRECT_ROOM, OTHER_CALL, "ended");
    callState(DIRECT_ROOM, CALL_ID, "ended");
    await settle();
    expect(seen).toEqual(["active:call:direct", "ended:call:direct"]);
    // خارجَ الغرفة: لا سؤالَ للمخزنِ عنه.
    expect(world.listCalls).toBe(listBefore);
    world.blocked = false;
  });

  it("`call:state` في غرفةِ الطلب كما كان: كلُّ الحالاتِ فورًا بلا سؤالٍ للمخزن", async () => {
    world.blocked = true; // لا أثرَ له على الطلب.
    const rider = client("1");
    const driver = client("2");
    await join(rider, ORDER_ROOM);
    await join(driver, ORDER_ROOM);
    const riderSeen = collectStates(rider);
    const driverSeen = collectStates(driver);
    const listBefore = world.listCalls;
    for (const state of ["ringing", "active", "ended"]) callState(ORDER_ROOM, CALL_ID, state);
    callState(ORDER_ROOM, OTHER_CALL, "ended");
    await settle();
    const all = [
      "ringing:call:order",
      "active:call:order",
      "ended:call:order",
      "ended:other:order",
    ];
    expect(riderSeen).toEqual(all);
    expect(driverSeen).toEqual(all);
    expect(world.listCalls).toBe(listBefore);
    world.blocked = false;
  });

  it("بثُّ الخادمِ لغرفةِ الطلب: يصلُ فورًا بلا سؤالٍ للمخزن", async () => {
    world.blocked = true;
    const driver = client("2");
    await join(driver, ORDER_ROOM);
    const seen = collect(driver, SERVER_EVENTS);
    const listBefore = world.listCalls;
    serverBroadcast(ORDER_ROOM);
    await settle();
    expect(seen.sort()).toEqual(SERVER_EVENTS.map((e) => `${e}:${ORDER_ROOM}`).sort());
    expect(world.listCalls).toBe(listBefore);
    world.blocked = false;
  });

  it("غرفةُ الطلبِ لا تُمَسّ: تُرحِّلُ فورًا بلا سؤالٍ إضافيٍّ للمخزن", async () => {
    world.blocked = true; // لا أثرَ له على الطلب.
    const rider = client("1");
    const driver = client("2");
    await join(rider, ORDER_ROOM);
    await join(driver, ORDER_ROOM);
    const seen = collect(driver, EVENTS);
    const listBefore = world.listCalls;
    chatter(rider, ORDER_ROOM);
    await settle();
    expect(seen.sort()).toEqual(
      [
        `call:signal:${ORDER_ROOM}`,
        `chat:presence:${ORDER_ROOM}`,
        `chat:typing:${ORDER_ROOM}`,
      ].sort(),
    );
    expect(world.listCalls).toBe(listBefore);
    world.blocked = false;
  });
});

// ── (2) بوّابةُ ACCOUNT_BLOCKED ─────────────────────────────────────────────────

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

function directHarness(account: ViewerAccount | null | "fail") {
  const calls: string[] = [];
  const reads: string[] = [];
  const accounts: ViewerAccountReader = {
    findByTelegramUserId: async (tg) => {
      reads.push(tg);
      return account === "fail" ? err({ reason: "READER_ERROR" } as never) : ok(account);
    },
  };
  const directViewer: ResolveViewerDeps = { sessions, accounts, now: () => NOW };
  const record =
    (op: string) =>
    async (..._: unknown[]) => {
      calls.push(op);
      return ok([]);
    };
  const directStore = {
    thread: record("thread"),
    setting: record("setting"),
    riderThreads: record("riderThreads"),
    driverClients: record("driverClients"),
    rideDrivers: record("rideDrivers"),
  } as unknown as DirectChatStore;
  const direct: DirectChatDeps = { sessions, store: directStore, now: () => NOW };
  const app = createDirectChatRoutes({ direct, directViewer });
  return { app, calls, reads };
}

const account = (isBlocked: boolean): ViewerAccount => ({
  role: "rider",
  isBlocked,
  languageCode: "ar",
});

describe("WR-72 — ACCOUNT_BLOCKED على /v1/direct/* وحدَه", () => {
  it("بلا رمز ⇒ 401 من المعالجِ قبلَ أيِّ قراءةٍ للحسابِ أو المخزن", async () => {
    const h = directHarness(account(true));
    const res = await h.app.request("/v1/direct/threads");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.reads).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("رمزٌ مرفوض ⇒ جوابُ المعالجِ نفسُه (401)، ولا قراءةَ للحساب", async () => {
    const h = directHarness(account(true));
    const res = await h.app.request("/v1/direct/threads", {
      headers: { authorization: "Bearer bad" },
    });
    expect(res.status).toBe(401);
    expect(h.reads).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("حسابٌ محجوبٌ على المنصّة ⇒ 403 ACCOUNT_BLOCKED لكلِّ مسار، ولا نداءَ للمخزن", async () => {
    const h = directHarness(account(true));
    for (const [method, path] of [
      ["GET", "/v1/direct/threads"],
      ["GET", "/v1/direct/clients"],
      ["GET", "/v1/direct/ride-drivers"],
      ["POST", "/v1/direct/open"],
      ["GET", `/v1/direct/${DIRECT_ROOM}/chat`],
      ["POST", `/v1/direct/${DIRECT_ROOM}/chat`],
      ["POST", `/v1/direct/${DIRECT_ROOM}/calls`],
    ] as const) {
      const res = await h.app.request(path, {
        method,
        headers: { authorization: "Bearer good", "content-type": "application/json" },
        ...(method === "POST" ? { body: "{}" } : {}),
      });
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ ok: false, error: "ACCOUNT_BLOCKED" });
    }
    expect(h.calls).toEqual([]);
  });

  it("تعذّرُ قراءةِ الحساب ⇒ 503 PROFILE_NOT_AVAILABLE (fail-closed)", async () => {
    const h = directHarness("fail");
    const res = await h.app.request("/v1/direct/threads", {
      headers: { authorization: "Bearer good" },
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "PROFILE_NOT_AVAILABLE" });
    expect(h.calls).toEqual([]);
  });

  it("حسابٌ غيرُ محجوب ⇒ يمرُّ إلى المعالجِ كما كان", async () => {
    const h = directHarness(account(false));
    const res = await h.app.request("/v1/direct/threads", {
      headers: { authorization: "Bearer good" },
    });
    expect(res.status).toBe(200);
    expect(h.calls).toEqual(["riderThreads"]);
  });

  it("البوّابةُ تُوصِّلُ قارئَ الحسابِ إلى المسارِ المباشر", () => {
    const source = readFileSync("apps/gateway/src/index.ts", "utf8");
    expect(source).toContain("{ directViewer: networkViewer }");
  });
});

// ── (3) خطّافُ ما بعدَ الحظر ─────────────────────────────────────────────────────

describe("WR-72 — خطّافُ ما بعدَ الحظرِ في شبكةِ الثقة", () => {
  const FRIEND_CODE = waslaCodeFromBytes(new Uint8Array([9, 8, 7, 6, 5]));

  function networkHarness(onBlocked: (userId: string) => void) {
    const accounts: ViewerAccountReader = {
      findByTelegramUserId: async () =>
        ok({
          role: "rider",
          isBlocked: false,
          languageCode: "ar",
          identity: {
            userId: USER_ID,
            waslaCode: waslaCodeFromBytes(new Uint8Array([1, 2, 3, 4, 5])),
            hasRiderProfile: true,
            hasVerifiedDriverProfile: false,
          },
        }),
    };
    const networkStore = {
      person: async () => ok({ found: false }),
      overview: async () => ok({}),
      circle: async () => ok({ found: false }),
      command: async () => ok({ ok: true }),
    } as unknown as TrustNetworkStore;
    return createTrustNetworkRoutes({
      network: {
        viewer: { sessions, accounts, now: () => NOW },
        store: networkStore,
        signer: () => null,
      },
      onBlocked,
    });
  }

  const send = (app: ReturnType<typeof networkHarness>, state: string) =>
    app.request("/v1/network/commands", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: JSON.stringify({ command: "relationship.set", wasla_code: FRIEND_CODE, state }),
    });

  it("يُنادى بعدَ حظرٍ ناجحٍ وحدَه، بمعرّفِ الحاظر", async () => {
    const seen: string[] = [];
    const app = networkHarness((id) => seen.push(id));
    for (const state of ["saved", "restricted", "none"]) {
      expect((await send(app, state)).status).toBe(200);
    }
    expect(seen).toEqual([]);
    expect((await send(app, "blocked")).status).toBe(200);
    expect(seen).toEqual([USER_ID]);
  });

  it("عطبُ الخطّافِ لا يُفسِدُ ردَّ الحظر", async () => {
    const app = networkHarness(() => {
      throw new Error("boom");
    });
    const res = await send(app, "blocked");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it("البوّابةُ تُوصِّلُ الخطّافَ ببثِّ `call:state ended` وحدَه (لا «جديد»)", () => {
    const source = readFileSync("apps/gateway/src/index.ts", "utf8");
    expect(source).toContain(
      "onBlocked: (userId: string) => void announceDirectBlockEndedCalls(userId)",
    );
    const body = source.slice(
      source.indexOf("async function announceDirectBlockEndedCalls"),
      source.indexOf("function relayChatChanged"),
    );
    expect(body).toContain('state: "ended"');
    expect(body).not.toContain("relayChatChanged");
  });
});

// ── (4) سياسةُ المحو ─────────────────────────────────────────────────────────────

describe("WR-72 — رسائلُ المحادثةِ المباشرةِ في التصدير", () => {
  it("جداولُ المحادثةِ المباشرةِ تُصدَّرُ في `directMessages`", () => {
    for (const table of ["direct_threads", "direct_messages", "direct_calls"]) {
      expect(TABLE_ERASURE[table]?.exportSection).toBe("directMessages");
    }
  });
});
