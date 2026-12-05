/**
 * الغرض: `WR-75` (ADR 0337) — إشارةُ `cards:changed` عبرَ تعدُّدِ النسخ على الآليّةِ الموزَّعةِ الحقيقيّة:
 *   ثلاثُ نسخٍ من البوّابة بتوصيلِ `apps/gateway/src/index.ts` نفسِه (`relayCardsChanged` = `publishCards` محلّيًّا +
 *   `/internal/realtime/chat-signal` بـ`cards: true` للنسخِ الأخرى).
 *   ــ (1) من نسخةٍ بلا عضوٍ محلّيّ: الطرفانِ على نسختينِ أخريَين يتسلّمُ كلٌّ منهما الإشارةَ مرّةً واحدةً بلا حمولة.
 *   ــ (2) المقبسُ المحظورُ (حجبُ المنصّة) على نسخةٍ أخرى لا يتسلّمُ شيئًا (حكمُ WR-72 لكلِّ مقبس).
 *   ــ (3) حظرُ أحدِ الطرفينِ للآخر ⇒ لا يتسلّمُها أحد.
 *   ــ (4) الإشارةُ لا تُحدِثُ `chat:update` ولا غيرَه، وغرفةُ الطلبِ لا تتسلّمُها.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`؛ الحكمُ من القاعدةِ الحقيقيّة (`direct_chat_party`).
 * ينتمي إلى: tests/integration
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as IoServer } from "socket.io";
import { type Socket as ClientSocket, io as connect } from "socket.io-client";
import {
  createChatChannel,
  type OrderCallEvent,
} from "../../apps/gateway/src/realtime/chat-channel.ts";
import { createPeerSignal, type PeerSignal } from "../../apps/gateway/src/realtime/peer-signal.ts";
import { createInternalOffersSignalRoutes } from "../../apps/gateway/src/routes/internal-offers-signal.ts";
import type { OrderChatStore } from "../../packages/application/messaging/order-chat.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createRoutingChatStore } from "../../packages/infrastructure/messaging/direct-chat-store.ts";
import {
  createOrderChatStore,
  DIRECT_CHAT_FUNCTIONS,
} from "../../packages/infrastructure/messaging/order-chat-store.ts";
import type { CityId } from "../../packages/shared/kernel/index.ts";
import { err, ok } from "../../packages/shared/result/index.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import { seedCapableDriver } from "../support/seed-capable-driver.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
const describeIf = DATABASE_URL === "" ? describe.skip : describe;

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = { reem: 991_752_001, fahd: 991_752_004 } as const;
type Who = keyof typeof TG;
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";
const SECRET = "wr75-multi-instance-test-secret";
const PEER_PATH = "/internal/realtime/chat-signal";
/** غرفةُ طلبٍ ثابتةٌ في المخزنِ البديل (لا تمرُّ بالقاعدة). */
const ORDER_ROOM = "a1b2c3d4-e5f6-4890-abcd-ef1234567890";
const ORDER_RIDER = "991752101";
const ORDER_DRIVER = "991752102";
const CALL_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const EVENTS = ["cards:changed", "chat:update", "call:state"];

let sql: Sql;
let city: ActiveCityHandle | undefined;
let cityId: CityId;
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;
let driverId = "";
let riderId = "";
let orderId = "";
let thread = "";

type Json = Record<string, unknown>;

/** غرفةُ الطلبِ الثابتةُ وحدَها؛ وغيرُها «لا محادثة» فيسألُ الموجِّهُ المخزنَ المباشرَ الحقيقيّ. */
const orderStore = {
  list: async (input: { telegramUserId: string; orderId: string }) => {
    if (input.orderId !== ORDER_ROOM) return err({ rejection: "CHAT_NOT_FOUND" });
    return ok({ myRole: input.telegramUserId === ORDER_RIDER ? "rider" : "driver", messages: [] });
  },
  touchPresence: async (input: { orderId: string }) =>
    input.orderId === ORDER_ROOM ? ok({ ok: true }) : err({ rejection: "CHAT_NOT_FOUND" }),
} as unknown as OrderChatStore;

/** نسخةُ بوّابة: Socket.IO + قناةُ المحادثة + مسارُ الإشارةِ الداخليّ + إشارةُ النسخ — بتوصيلِ `index.ts` نفسِه. */
interface Instance {
  readonly name: string;
  readonly ioUrl: string;
  readonly http: HttpServer;
  readonly io: IoServer;
  readonly api: ReturnType<typeof Bun.serve>;
  peer: PeerSignal;
  /** `relayChatChanged` في `index.ts`. */
  chatChanged: (room: string) => void;
  /** `relayCallState` في `index.ts`. */
  callState: (room: string, state: string) => void;
  /** `relayCardsChanged` في `index.ts`. */
  cardsChanged: (room: string) => void;
  /** حدثٌ نشأَ على هذه النسخة (ما يفعلُه `onCallRelayed` بعدَ الترحيلِ المحلّيّ). */
  relayed: (event: OrderCallEvent) => void;
}

const instances: Instance[] = [];
let A: Instance;
let B: Instance;
let C: Instance;

function peerBody(event: OrderCallEvent): Json {
  if (event.type === "state") {
    return { type: "state", call_id: event.callId, state: event.state };
  }
  if (event.type === "signal") {
    return { type: "signal", call_id: event.callId, from_role: event.fromRole, data: event.data };
  }
  return {
    type: event.type,
    from_role: event.fromRole,
    ...(event.type === "presence" ? { active: event.active } : {}),
  };
}

async function startInstances(count: number): Promise<Instance[]> {
  const directStore = createOrderChatStore(sql, DIRECT_CHAT_FUNCTIONS);
  const store = createRoutingChatStore(orderStore, directStore);
  const handlers: ((req: Request) => Response | Promise<Response>)[] = [];
  const made: Instance[] = [];
  for (let i = 0; i < count; i += 1) {
    const api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req) => handlers[i]?.(req) ?? new Response(null, { status: 503 }),
    });
    const http = createServer();
    const io = new IoServer(http);
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    made.push({
      name: String.fromCharCode(65 + i),
      ioUrl: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
      http,
      io,
      api,
      peer: undefined as unknown as PeerSignal,
      chatChanged: () => undefined,
      callState: () => undefined,
      cardsChanged: () => undefined,
      relayed: () => undefined,
    });
  }
  const targets = made.map((m) => `http://127.0.0.1:${m.api.port}`);
  made.forEach((m, i) => {
    // المهلةُ والمحرِّكُ كما في الإنتاج؛ `fetch` العامُّ لأنَّ بوّابةَ الخروجِ تمنعُ العنوانَ المحلّيَّ في الاختبار.
    const peer = createPeerSignal({
      targets,
      secret: SECRET,
      origin: crypto.randomUUID(),
      fetch: (url, init) => fetch(url, init),
    });
    m.peer = peer;
    const relayed = (event: OrderCallEvent) =>
      peer.send(PEER_PATH, { order_id: event.orderId, call: peerBody(event) });
    m.relayed = relayed;
    const channel = createChatChannel({
      io: m.io,
      sessions: { verify: async (token) => ({ telegramUserId: token }) },
      store,
      onCallRelayed: (event) => {
        if (event.type === "presence" || event.type === "typing" || event.type === "signal") {
          relayed(event);
        }
      },
    });
    channel.start();
    m.chatChanged = (room) => {
      channel.publish({ orderId: room, lastSeq: Number.MAX_SAFE_INTEGER });
      peer.send(PEER_PATH, { order_id: room, last_seq: Number.MAX_SAFE_INTEGER });
    };
    m.cardsChanged = (room) => {
      channel.publishCards(room);
      peer.send(PEER_PATH, { order_id: room, cards: true });
    };
    m.callState = (room, state) => {
      channel.publishCall({ type: "state", orderId: room, callId: CALL_ID, state });
      peer.send(PEER_PATH, {
        order_id: room,
        call: { type: "state", call_id: CALL_ID, state },
      });
    };
    const routes = createInternalOffersSignalRoutes({
      isDriverConnected: () => false,
      notifyDriver: () => undefined,
      secret: SECRET,
      origin: peer.origin,
      chat: {
        publish: (signal) => channel.publish(signal),
        publishCall: (event) => channel.publishCall(event),
        publishCards: (orderId) => channel.publishCards(orderId),
      },
    });
    handlers[i] = (req) => routes.fetch(req);
  });
  return made;
}

// ── المقابس ────────────────────────────────────────────────────────────────────

interface Probe {
  readonly socket: ClientSocket;
  readonly seen: string[];
}
const probes: Probe[] = [];

function wire(name: string, p: Json): string {
  if (name === "call:state") return `${name}:${String(p.state)}`;
  if (name === "call:signal") return `${name}:${String((p.data as Json | undefined)?.type)}`;
  if (name === "chat:presence") return `${name}:${String(p.from_role)}:${String(p.active)}`;
  if (name === "chat:typing") return `${name}:${String(p.from_role)}`;
  return name;
}

async function probe(on: Instance, telegramUserId: string, room: string): Promise<Probe> {
  const socket = connect(on.ioUrl, {
    auth: { sessionToken: telegramUserId },
    transports: ["websocket"],
    forceNew: true,
  });
  const seen: string[] = [];
  for (const name of EVENTS) {
    socket.on(name, (p: Json) => {
      if (p?.orderId === room) seen.push(wire(name, p));
    });
  }
  socket.on("chat:error", (p: Json) => seen.push(`chat:error:${String(p?.code)}`));
  await new Promise<void>((resolve, reject) => {
    socket.once("chat:joined", () => resolve());
    socket.once("chat:error", (e) => reject(new Error(JSON.stringify(e))));
    socket.emit("chat:join", { orderId: room });
  });
  const made = { socket, seen };
  probes.push(made);
  return made;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** ينتظرُ حتّى يبلغَ كلَّ مقبسٍ ما يُنتظَرُ له، ثمَّ مهلةً لِما قد يتأخّرُ (تكرارٌ أو تسرُّب). */
async function arrive(expected: readonly [Probe, number][], settleMs = 500): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (expected.every(([p, n]) => p.seen.length >= n)) break;
    await pause(20);
  }
  await pause(settleMs);
}

// ── القاعدة ────────────────────────────────────────────────────────────────────

async function net(who: Who, state: string, target: Who): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`
    select network_command(${ids[who]}::uuid, 'relationship.set',
      ${JSON.stringify({ wasla_code: codes[target], state })}::text::jsonb) as r`;
  return row?.r ?? {};
}

async function platformBlock(who: Who, blocked: boolean): Promise<void> {
  await sql`update users set is_blocked = ${blocked} where id = ${ids[who]}::uuid`;
}

async function reset(): Promise<void> {
  const everyone = Object.values(ids);
  await sql`delete from network_relationships where owner_user_id = any(${everyone}::uuid[])
              or counterpart_user_id = any(${everyone}::uuid[])`;
  await sql`update users set is_blocked = false where id = any(${everyone}::uuid[])`;
}

async function dropThreads(): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select id::text from direct_threads where driver_user_id = ${ids.fahd}::uuid`;
  const threads = rows.map((r) => r.id);
  if (threads.length === 0) return;
  await sql`delete from notification_outbox
             where kind = 'order_chat_message' and (payload ->> 'direct_thread_id') = any(${threads}::text[])`;
  await sql`delete from direct_calls where thread_id = any(${threads}::uuid[])`;
  await sql`delete from direct_messages where thread_id = any(${threads}::uuid[])`;
  await sql`delete from direct_threads where id = any(${threads}::uuid[])`;
}

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  sql = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  driverId = await seedCapableDriver({
    sql,
    cityId,
    service: "transport",
    telegramId: TG.fahd,
    name: "فهد السائق",
  });
  const [u] = await sql<{ user_id: string }[]>`
    select user_id from drivers where id = ${driverId}::uuid`;
  ids.fahd = u?.user_id ?? "";
  const [r] = await sql<{ id: string }[]>`
    insert into users (city_id, role, telegram_id, full_name, language_code)
    values (${cityId}::uuid, 'rider', ${TG.reem}, 'ريم الراكبة', 'ar')
    on conflict (telegram_id) do update set city_id = excluded.city_id returning id`;
  ids.reem = r?.id ?? "";
  for (const who of Object.keys(TG) as Who[]) {
    const [c] = await sql<{ c: string }[]>`
      select wasla_code as c from wasla_identities where user_id = ${ids[who]}::uuid`;
    codes[who] = c?.c ?? "";
  }
  await reset();
  await dropThreads();
  await sql`
    insert into driver_availability (city_id, driver_id, is_available, changed_at)
    values (${cityId}::uuid, ${driverId}::uuid, true, now())
    on conflict (driver_id) do update set is_available = true, changed_at = now()`;
  const [rider] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}::uuid, ${ids.reem}::uuid)
    on conflict (user_id) do update set user_id = excluded.user_id returning id`;
  riderId = rider?.id ?? "";
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since,
                        assigned_driver_id)
    values (${cityId}::uuid, ${riderId}::uuid, 'transport', 'completed'::order_status, ${PICKUP}::geography,
            0, now(), ${driverId}::uuid)
    returning id`;
  orderId = o?.id ?? "";
  const [opened] = await sql<{ r: Json }[]>`
    select rider_direct_thread(${TG.reem}::bigint, ${orderId}::uuid, null, 'favorite') as r`;
  if (opened?.r.ok !== true || typeof opened.r.thread_id !== "string") {
    throw new Error(`open: ${JSON.stringify(opened?.r)}`);
  }
  thread = opened.r.thread_id;
  instances.push(...(await startInstances(3)));
  [A, B, C] = instances as [Instance, Instance, Instance];
});

beforeEach(async () => {
  if (DATABASE_URL === "") return;
  await reset();
});

afterEach(async () => {
  for (const p of probes.splice(0)) p.socket.close();
  await pause(100);
});

afterAll(async () => {
  if (DATABASE_URL === "") return;
  for (const m of instances) {
    m.io.close();
    m.api.stop(true);
    await new Promise<void>((resolve) => m.http.close(() => resolve()));
  }
  await reset();
  await dropThreads();
  const everyone = Object.values(ids);
  await sql`delete from notification_outbox where recipient_user_id = any(${everyone}::uuid[])`;
  if (orderId !== "") {
    await sql`delete from notification_outbox where order_id = ${orderId}::uuid`;
    await sql`delete from orders where id = ${orderId}::uuid`;
  }
  await sql`delete from driver_availability where driver_id = ${driverId}::uuid`;
  await sql`delete from driver_capabilities where driver_id = ${driverId}::uuid`;
  await sql`delete from subscriptions where driver_id = ${driverId}::uuid`;
  await sql`delete from drivers where id = ${driverId}::uuid`;
  await sql`delete from audit_log where actor_user_id = any(${everyone}::uuid[])`;
  await sql`delete from riders where user_id = any(${everyone}::uuid[])`;
  await sql`delete from wasla_identities where user_id = any(${everyone}::uuid[])`;
  await sql`delete from users where id = any(${everyone}::uuid[])`;
  if (city !== undefined) await restoreCityBaseline(sql, city);
  await sql.end();
});

const T = 20_000;

/** الإشارةُ بلا حمولة: `{orderId}` وحدَه (لا بطاقةَ ولا حالةَ ولا فعل). */
const payloads: Json[] = [];

describeIf("WR-75 — `cards:changed` عبرَ تعدُّدِ النسخ", () => {
  it(
    "(1)(4) من نسخةٍ بلا عضوٍ محلّيّ: كلُّ طرفٍ على نسختِه يتسلّمُها مرّةً واحدةً بلا حمولة، ولا حدثَ آخر",
    async () => {
      const reemA = await probe(A, String(TG.reem), thread);
      const fahdB = await probe(B, String(TG.fahd), thread);
      reemA.socket.on("cards:changed", (p: Json) => payloads.push(p));
      C.cardsChanged(thread);
      await arrive([
        [reemA, 1],
        [fahdB, 1],
      ]);
      expect(reemA.seen).toEqual(["cards:changed"]);
      expect(fahdB.seen).toEqual(["cards:changed"]);
      expect(payloads).toEqual([{ orderId: thread }]);
      // ومن نسخةِ أحدِ الطرفين: محلّيٌّ وبعيدٌ مرّةً واحدة.
      reemA.seen.length = 0;
      fahdB.seen.length = 0;
      A.cardsChanged(thread);
      await arrive([
        [reemA, 1],
        [fahdB, 1],
      ]);
      expect(reemA.seen).toEqual(["cards:changed"]);
      expect(fahdB.seen).toEqual(["cards:changed"]);
    },
    T,
  );

  it(
    "(2) المقبسُ المحظورُ على نسخةٍ أخرى لا يتسلّمُ شيئًا، والمسموحُ يتسلّمُها",
    async () => {
      const reemA = await probe(A, String(TG.reem), thread);
      const fahdB = await probe(B, String(TG.fahd), thread);
      const reemC = await probe(C, String(TG.reem), thread);
      await platformBlock("fahd", true);
      C.cardsChanged(thread);
      await arrive([
        [reemA, 1],
        [reemC, 1],
      ]);
      expect(reemA.seen).toEqual(["cards:changed"]);
      expect(reemC.seen).toEqual(["cards:changed"]);
      expect(fahdB.seen).toEqual([]);
    },
    T,
  );

  it(
    "(3) حظرُ الطرفِ للطرف ⇒ لا يتسلّمُها أحدٌ على أيِّ نسخة",
    async () => {
      const reemA = await probe(A, String(TG.reem), thread);
      const fahdB = await probe(B, String(TG.fahd), thread);
      const blocked = await net("reem", "blocked", "fahd");
      expect(blocked.ok).toBe(true);
      for (const from of [A, B, C]) from.cardsChanged(thread);
      await arrive([], 900);
      expect(reemA.seen).toEqual([]);
      expect(fahdB.seen).toEqual([]);
    },
    T,
  );

  it(
    "(4) غرفةُ الطلبِ لا تتسلّمُ `cards:changed` (الإشارةُ للغرفِ المباشرةِ وحدَها)",
    async () => {
      const riderA = await probe(A, ORDER_RIDER, ORDER_ROOM);
      const driverB = await probe(B, ORDER_DRIVER, ORDER_ROOM);
      C.cardsChanged(ORDER_ROOM);
      A.cardsChanged(ORDER_ROOM);
      await arrive([], 900);
      expect(riderA.seen).toEqual([]);
      expect(driverB.seen).toEqual([]);
    },
    T,
  );
});
