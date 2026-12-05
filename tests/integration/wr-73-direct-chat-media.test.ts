/**
 * الغرض: `WR-73` (ADR 0335) — وسائطُ المحادثةِ المباشرة (صورٌ وصوتٌ وفيديو ≤ 30 ثانية) على **قاعدةٍ حقيقيّة**:
 *   رفعٌ عبرَ مسارِ البوّابة ← فحصُ النوعِ من المحتوى وتنظيفُ EXIF/GPS/XMP ← حجزٌ في `direct_chat_attachments`
 *   ← كتابةٌ في دلوٍ خاصٍّ منفصل ← رسالةٌ مربوطة ← رابطٌ قصيرٌ من البوّابة (قدرةٌ لحاملِها ≤ 120 ث، يحملُ
 *   الطرفَ الذي صدرَ له) ← فتحٌ يُعيدُ تفويضَ ذلك الطرف — ولا يعرفُ هويّةَ الفاتح (حدٌّ معلَنٌ مُختبَر).
 *   ومعَه: غيرُ الطرف، والحجبُ (قبلَ الرفعِ وأثناءَه وبعدَ إصدارِ الرابط)، والحدود، وانتهاءُ الثلاثينَ يومًا
 *   بلا تمديدٍ بالفتح، والحذفُ الفعليُّ وإعادةُ المحاولةِ بعدَ فشلِه، وحذفُ الرسالة، ومحوُ الحساب.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 *
 * ## ما هو حقيقيٌّ وما هو محاكًى
 *   - حقيقيّ: PostgreSQL والهجراتُ والدوالّ والحجبُ في شبكةِ الثقة (`network_command`)، ومسارُ البوّابة
 *     (`createDirectChatRoutes`) وحالاتُ الاستخدام، وعميلُ المخزن `HttpDirectChatMediaObjectStore` بطلباتِ
 *     HTTP فعليّة، ومفتاحُ الروابط، وعاملُ المكنسة، ومحوُ الحسابِ (`erase_my_account` + `purgeErasureChatMedia`).
 *   - محاكًى: خادمُ `storage-api` — `Bun.serve` بالعقدِ الذي يناديه العميل (`POST /object/<bucket>/<path>` ·
 *     `DELETE /object/<bucket>` · `GET /object/authenticated/<bucket>/<path>` معَ `Range`)، ويرفضُ كلَّ
 *     قراءةٍ بلا مفتاحِ الخدمة ولا يعرفُ `/object/sign/` لهذا الدلوِ أصلًا. لا Supabase Storage حيٌّ في CI.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { createDirectChatRoutes } from "../../apps/gateway/src/routes/direct-chat.ts";
import {
  createDirectChatMediaSweepStore,
  sweepDirectChatMedia,
} from "../../apps/workers/src/jobs/sweep-direct-chat-media.ts";
import type { MiniAppSessionReader } from "../../packages/application/identity/ports.ts";
import { DIRECT_CHAT_MEDIA_POLICY } from "../../packages/application/messaging/direct-chat-media.ts";
import type { OrderChatDeps } from "../../packages/application/messaging/order-chat.ts";
import { purgeErasureChatMedia } from "../../packages/application/privacy/erasure-media-purge.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createDirectChatMediaLinks } from "../../packages/infrastructure/messaging/direct-chat-media-link.ts";
import {
  createOrderChatMediaStore,
  createOrderChatStore,
  DIRECT_CHAT_FUNCTIONS,
  DIRECT_CHAT_MEDIA_FUNCTIONS,
} from "../../packages/infrastructure/messaging/order-chat-store.ts";
import {
  combineErasureChatMediaPurge,
  createErasureChatMediaPurgeSqlStore,
  createErasureDirectChatMediaPurgeSqlStore,
} from "../../packages/infrastructure/privacy/erasure-media-purge-store.ts";
import { HttpDirectChatMediaObjectStore } from "../../packages/infrastructure/storage/direct-chat-media-object-store.ts";
import type { CityId } from "../../packages/shared/kernel/index.ts";
import { err, ok } from "../../packages/shared/result/index.ts";
import { mp4, oggOpus, webm } from "../helpers/synthetic-media.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import { seedCapableDriver } from "../support/seed-capable-driver.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
const describeIf = DATABASE_URL === "" ? describe.skip : describe;

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفّ. */
const TG = {
  reem: 991_730_001, // راكبةٌ جمعَها بفهدٍ طلبٌ مكتمل
  lina: 991_730_002, // راكبةٌ ثانيةٌ لفهد (غرفةٌ أخرى)
  zaid: 991_730_003, // غريبٌ لا غرفةَ له
  fahd: 991_730_004, // السائق
  sara: 991_730_005, // راكبةٌ ثالثةٌ لفهد — للمحوِ المتزامنِ معَ لينا
} as const;
type Who = keyof typeof TG;
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";
const BUCKET = "direct-chat-media";
const SERVICE_KEY = "test-service-key-wr73";
const LINK_SECRET = "test-miniapp-session-secret-wr73-xxxxxxxxxxxx";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/chat-media/${name}`, import.meta.url)));
const has = (bytes: Uint8Array, needle: string) =>
  Buffer.from(bytes).includes(Buffer.from(needle, "latin1"));

// ── خادمُ storage-api محاكًى بالعقد ──────────────────────────────────────────────
const objects = new Map<string, { bytes: Uint8Array; type: string }>();
let failDeletes = 0;
let storageRequests: string[] = [];
let storage: ReturnType<typeof Bun.serve> | undefined;

function startStorage() {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      storageRequests.push(`${request.method} ${url.pathname}`);
      if (request.headers.get("authorization") !== `Bearer ${SERVICE_KEY}`) {
        return new Response("unauthorized", { status: 403 });
      }
      const prefix = "/storage/v1/object/";
      if (!url.pathname.startsWith(prefix)) return new Response("no", { status: 404 });
      let rest = url.pathname.slice(prefix.length);
      const authenticatedRead = rest.startsWith("authenticated/");
      if (authenticatedRead) rest = rest.slice("authenticated/".length);
      const [bucket, ...parts] = rest.split("/");
      if (bucket !== BUCKET) return new Response("bucket", { status: 400 });
      const path = parts.map(decodeURIComponent).join("/");
      if (authenticatedRead && request.method === "GET") {
        const stored = objects.get(path);
        if (stored === undefined) return Response.json({ error: "not_found" }, { status: 400 });
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
        if (range !== null) {
          const start = Number(range[1]);
          const end = range[2] === "" ? stored.bytes.length - 1 : Number(range[2]);
          const slice = stored.bytes.slice(start, end + 1);
          return new Response(slice, {
            status: 206,
            headers: {
              "content-type": stored.type,
              "content-length": String(slice.length),
              "content-range": `bytes ${start}-${end}/${stored.bytes.length}`,
            },
          });
        }
        return new Response(stored.bytes, {
          headers: { "content-type": stored.type, "content-length": String(stored.bytes.length) },
        });
      }
      if (request.method === "POST" && parts.length > 0) {
        objects.set(path, {
          bytes: new Uint8Array(await request.arrayBuffer()),
          type: request.headers.get("content-type") ?? "",
        });
        return Response.json({ Key: `${bucket}/${path}` });
      }
      if (request.method === "DELETE" && parts.length === 0) {
        if (failDeletes > 0) {
          failDeletes -= 1;
          return new Response("boom", { status: 503 });
        }
        const { prefixes } = (await request.json()) as { prefixes: string[] };
        for (const p of prefixes) objects.delete(p);
        return Response.json(prefixes.map((name) => ({ name })));
      }
      return new Response("private bucket", { status: 400 });
    },
  });
}

// ── القاعدة ─────────────────────────────────────────────────────────────────────
let sql: Sql;
let sql2: Sql;
let cityId: CityId;
let city: ActiveCityHandle | undefined;
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;
const riderRow = {} as Partial<Record<Who, string>>;
let driverId = "";
let orderReem = "";
let orderLina = "";
let orderSara = "";
const orders: string[] = [];
type Json = Record<string, unknown>;

const sessions = {
  read: async (token: string) => {
    if (token.startsWith("expired-")) return err({ code: "SESSION_REJECTED", reason: "EXPIRED" });
    const tg = token.startsWith("tok-") ? token.slice(4) : null;
    return tg === null
      ? err({ code: "SESSION_REJECTED", reason: "BAD_SIGNATURE" })
      : ok({
          telegramUserId: tg,
          bot: "rider",
          sessionId: `s-${tg}`,
          issuedAtSeconds: 0,
          expiresAtSeconds: 9_999_999_999,
        });
  },
} as unknown as MiniAppSessionReader;

let mediaObjects: HttpDirectChatMediaObjectStore;
const links = createDirectChatMediaLinks({ secret: LINK_SECRET });
/** خطّافٌ يُنادى بعدَ كتابةِ الملفِّ وقبلَ ربطِه — لسباقِ الحجبِ معَ الرفع. */
let afterPut: (() => Promise<void>) | null = null;

function chatDeps(): OrderChatDeps {
  return {
    sessions,
    store: createOrderChatStore(sql, DIRECT_CHAT_FUNCTIONS),
    media: {
      enabled: true,
      store: createOrderChatMediaStore(sql, DIRECT_CHAT_MEDIA_FUNCTIONS),
      policy: DIRECT_CHAT_MEDIA_POLICY,
      objects: {
        put: async (input) => {
          const r = await mediaObjects.put(input);
          if (afterPut !== null) await afterPut();
          return r;
        },
        remove: (paths) => mediaObjects.remove(paths),
        signRead: async (input) => {
          if (input.readerTelegramUserId === undefined) return err("LINK_UNAVAILABLE");
          const link = links.issue({
            objectPath: input.objectPath,
            readerTelegramUserId: input.readerTelegramUserId,
            ttlSeconds: input.ttlSeconds,
          });
          return link === null ? err("LINK_UNAVAILABLE") : ok(link);
        },
      },
    },
    now: () => new Date(),
  };
}

let app: ReturnType<typeof createDirectChatRoutes>;

async function upload(
  who: Who,
  thread: string,
  kind: "image" | "voice" | "video",
  bytes: Uint8Array,
  options: { clientId?: string; durationMs?: number; contentType?: string } = {},
) {
  const query = new URLSearchParams({
    kind,
    client_message_id: options.clientId ?? crypto.randomUUID(),
  });
  if (options.durationMs !== undefined) query.set("duration_ms", String(options.durationMs));
  const response = await app.request(`/v1/direct/${thread}/chat/media?${query.toString()}`, {
    method: "POST",
    headers: {
      authorization: `Bearer tok-${String(TG[who])}`,
      "content-type": options.contentType ?? "application/octet-stream",
    },
    body: bytes,
  });
  return { status: response.status, body: (await response.json()) as Json };
}

async function linkFor(who: Who, thread: string, attachmentId: string) {
  const response = await app.request(`/v1/direct/${thread}/chat/attachments/${attachmentId}`, {
    headers: { authorization: `Bearer tok-${String(TG[who])}` },
  });
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Json,
  };
}

/**
 * فتحُ الرابطِ كما تفعلُ الواجهةُ (الخيار «أ»): بجلسةِ الطرفِ الذي صدرَ له (افتراضًا `fahd`)،
 * أو بترويسةٍ صريحة (`authorization`)، أو بلا جلسةٍ (`as: null`) كمَن نسخَ الرابطَ وحدَه.
 */
async function openLink(
  url: string,
  options: {
    readonly range?: string;
    readonly as?: Who | null;
    readonly authorization?: string;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.range !== undefined) headers.range = options.range;
  if (options.authorization !== undefined) headers.authorization = options.authorization;
  else if (options.as !== null)
    headers.authorization = `Bearer tok-${String(TG[options.as ?? "fahd"])}`;
  const response = await app.request(url, { headers });
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, bytes };
}

async function threadView(who: Who, thread: string) {
  const response = await app.request(`/v1/direct/${thread}/chat?tail=1`, {
    headers: { authorization: `Bearer tok-${String(TG[who])}` },
  });
  const body = (await response.json()) as Json;
  return { status: response.status, body, messages: (body.messages ?? []) as Json[] };
}

async function q(text: string, params: readonly unknown[], db: Sql = sql): Promise<Json> {
  const rows = await db.unsafe(text, params as never[]);
  return (rows[0]?.r ?? {}) as Json;
}

async function net(who: Who, state: string, target: Who, db: Sql = sql): Promise<Json> {
  const [row] = await db<{ r: Json }[]>`
    select network_command(${ids[who]}::uuid, 'relationship.set',
      ${JSON.stringify({ wasla_code: codes[target], state })}::text::jsonb) as r`;
  return row?.r ?? {};
}
const block = (who: Who, target: Who, db?: Sql) => net(who, "blocked", target, db);
const unblock = (who: Who, target: Who) => net(who, "none", target);

async function rider(who: Who): Promise<string> {
  const existing = riderRow[who];
  if (existing !== undefined) return existing;
  const [r] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}::uuid, ${ids[who]}::uuid)
    on conflict (user_id) do update set user_id = excluded.user_id returning id`;
  if (r === undefined) throw new Error("riders");
  riderRow[who] = r.id;
  return r.id;
}

async function insertOrder(who: Who): Promise<string> {
  const riderId = await rider(who);
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since,
                        assigned_driver_id)
    values (${cityId}::uuid, ${riderId}::uuid, 'transport', 'completed'::order_status, ${PICKUP}::geography,
            0, now(), ${driverId}::uuid)
    returning id`;
  if (o === undefined) throw new Error("orders");
  orders.push(o.id);
  return o.id;
}

async function ourThreads(): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select id::text from direct_threads where driver_user_id = ${ids.fahd}::uuid`;
  return rows.map((r) => r.id);
}

async function reset() {
  const everyone = Object.values(ids);
  await sql`delete from network_relationships where owner_user_id = any(${everyone}::uuid[])
              or counterpart_user_id = any(${everyone}::uuid[])`;
  await sql`delete from direct_chat_attachments
             where uploader_user_id = any(${everyone}::uuid[])
                or rider_user_id = any(${everyone}::uuid[]) or driver_user_id = any(${everyone}::uuid[])`;
  const threads = await ourThreads();
  if (threads.length > 0) {
    await sql`delete from notification_outbox
               where kind = 'order_chat_message' and (payload ->> 'direct_thread_id') = any(${threads}::text[])`;
    await sql`delete from direct_calls where thread_id = any(${threads}::uuid[])`;
    await sql`delete from direct_messages where thread_id = any(${threads}::uuid[])`;
    await sql`delete from direct_threads where id = any(${threads}::uuid[])`;
  }
  objects.clear();
  storageRequests = [];
  failDeletes = 0;
  afterPut = null;
  app = createDirectChatRoutes({
    chat: chatDeps(),
    directMediaOpen: {
      sessions,
      now: () => new Date(),
      links,
      store: createOrderChatMediaStore(sql, DIRECT_CHAT_MEDIA_FUNCTIONS),
      objects: mediaObjects,
    },
  });
}

/** غرفةٌ بدأتها الراكبةُ برسالة — فصارت قابلةً للكتابةِ للطرفين. */
async function startedThread(who: "reem" | "lina" | "sara" = "reem"): Promise<string> {
  const order = who === "reem" ? orderReem : who === "lina" ? orderLina : orderSara;
  const opened = await q(
    "select rider_direct_thread($1::bigint, $2::uuid, null, 'favorite') as r",
    [TG[who], order],
  );
  if (opened.ok !== true || typeof opened.thread_id !== "string") {
    throw new Error(`open: ${JSON.stringify(opened)}`);
  }
  const first = await q("select post_direct_message($1::bigint, $2::uuid, $3::uuid, $4) as r", [
    TG[who],
    opened.thread_id,
    crypto.randomUUID(),
    "مرحبا",
  ]);
  if (first.ok !== true) throw new Error(`post: ${JSON.stringify(first)}`);
  return opened.thread_id;
}

async function rowsOf(thread: string) {
  return sql<
    {
      id: string;
      status: string;
      message_id: string | null;
      object_path: string;
      ready_at: Date | null;
      expires_at: Date | null;
      purge_attempts: number;
    }[]
  >`
    select id::text, status, message_id::text, object_path, ready_at, expires_at, purge_attempts
      from direct_chat_attachments where object_path like ${`direct/${thread}/%`} order by created_at`;
}

const objectsOf = (thread: string) =>
  [...objects.keys()].filter((key) => key.startsWith(`direct/${thread}/`));

/** يُرجِعُ الملفَّ إلى ما قبلَ 30 يومًا (القيدُ يُلزِمُ `expires_at = ready_at + 30 يومًا`). */
async function age(attachmentId: string, days: number) {
  await sql`
    update direct_chat_attachments
       set created_at = created_at - make_interval(days => ${days}),
           ready_at = ready_at - make_interval(days => ${days}),
           expires_at = expires_at - make_interval(days => ${days})
     where id = ${attachmentId}::uuid`;
}

const sweep = () =>
  sweepDirectChatMedia({
    ...createDirectChatMediaSweepStore(sql),
    remove: (paths) => mediaObjects.remove(paths),
  });

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  storage = startStorage();
  mediaObjects = new HttpDirectChatMediaObjectStore({
    baseUrl: `http://127.0.0.1:${String(storage.port)}`,
    secretKey: SERVICE_KEY,
    bucket: BUCKET,
    fetch: (input, init) => fetch(input, init),
  });
  sql = createSql({ connectionString: DATABASE_URL });
  sql2 = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  driverId = await seedCapableDriver({
    sql,
    cityId,
    service: "transport",
    telegramId: TG.fahd,
    name: "فهد السائق",
  });
  const [u] = await sql<
    { user_id: string }[]
  >`select user_id from drivers where id = ${driverId}::uuid`;
  ids.fahd = u?.user_id ?? "";
  for (const who of ["reem", "lina", "zaid", "sara"] as Who[]) {
    const [row] = await sql<{ id: string }[]>`
      insert into users (city_id, role, telegram_id, full_name, language_code)
      values (${cityId}::uuid, 'rider', ${TG[who]}, ${`${who} الراكبة`}, 'ar')
      on conflict (telegram_id) do update set city_id = excluded.city_id returning id`;
    ids[who] = row?.id ?? "";
  }
  for (const who of Object.keys(TG) as Who[]) {
    const [c] = await sql<{ c: string }[]>`
      select wasla_code as c from wasla_identities where user_id = ${ids[who]}::uuid`;
    codes[who] = c?.c ?? "";
  }
  await sql`
    insert into driver_availability (city_id, driver_id, is_available, changed_at)
    values (${cityId}::uuid, ${driverId}::uuid, true, now())
    on conflict (driver_id) do update set is_available = true, changed_at = now()`;
  await reset();
  orderReem = await insertOrder("reem");
  orderLina = await insertOrder("lina");
  orderSara = await insertOrder("sara");
});

afterAll(async () => {
  if (DATABASE_URL === "") return;
  await reset();
  const everyone = Object.values(ids);
  await sql`delete from notification_outbox where recipient_user_id = any(${everyone}::uuid[])`;
  if (orders.length > 0) {
    await sql`delete from order_chat_attachments where order_id = any(${orders}::uuid[])`;
    await sql`delete from notification_outbox where order_id = any(${orders}::uuid[])`;
    await sql`delete from orders where id = any(${orders}::uuid[])`;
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
  await sql2.end();
  storage?.stop(true);
});

describeIf("WR-73 — وسائطُ المحادثةِ المباشرة على قاعدةٍ حقيقيّة", () => {
  it("صورةٌ من الراكبة: تُنظَّفُ من EXIF/GPS/XMP، وتُخزَّنُ في دلوِها، وتُقرأُ برابطٍ قصيرٍ من البوّابة", async () => {
    await reset();
    const thread = await startedThread();
    const original = fixture("photo-gps.jpg");
    expect(has(original, "Exif")).toBe(true);
    expect(has(original, "http://ns.adobe.com/xap")).toBe(true);

    const sent = await upload("reem", thread, "image", original, { contentType: "image/jpeg" });
    expect(sent.status).toBe(201);
    const message = sent.body.message as Json;
    const attachment = message.attachment as Json;
    expect(message.kind).toBe("image");
    expect(attachment.mime_type).toBe("image/jpeg");
    expect(attachment.available).toBe(true);

    // كائنٌ واحدٌ بمسارِ المباشرةِ وحدَها — لا شيءَ تحتَ `orders/`.
    const stored = objectsOf(thread);
    expect(stored).toEqual([`direct/${thread}/${String(attachment.id)}`]);
    expect([...objects.keys()].some((k) => k.startsWith("orders/"))).toBe(false);
    const bytes = objects.get(stored[0] ?? "")?.bytes ?? new Uint8Array();
    expect(Buffer.from(bytes).includes(Buffer.from([0xff, 0xe1]))).toBe(false);
    for (const secret of ["Exif", "http://ns.adobe.com/xap", "Secret-Model-X", "WaslaTestPhone"]) {
      expect(has(bytes, secret)).toBe(false);
    }

    // الصفُّ: جاهزٌ، مربوطٌ بالرسالة، وموعدُ انتهائِه 30 يومًا من الرفعِ بالضبط.
    const [row] = await rowsOf(thread);
    expect(row?.status).toBe("ready");
    expect(row?.message_id).toBe(String(message.id));
    const ttl = (row?.expires_at?.getTime() ?? 0) - (row?.ready_at?.getTime() ?? 0);
    expect(ttl).toBe(30 * 86_400_000);

    // السائقُ يطلبُ رابطًا: مسارُ البوّابةِ نفسِها، لا رابطَ مخزن، ولا تخزين.
    const link = await linkFor("fahd", thread, String(attachment.id));
    expect(link.status).toBe(200);
    expect(link.headers.get("cache-control")).toBe("no-store");
    const url = String(link.body.url);
    expect(url.startsWith("/v1/direct/media/")).toBe(true);
    expect(url).not.toContain(BUCKET);
    expect(url).not.toContain("storage");
    const lifetime = Date.parse(String(link.body.expires_at)) - Date.now();
    expect(lifetime).toBeLessThanOrEqual(120_000);
    expect(lifetime).toBeGreaterThan(60_000);

    const opened = await openLink(url);
    expect(opened.status).toBe(200);
    expect(Buffer.from(opened.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(opened.headers.get("content-type")).toBe("image/jpeg");
    expect(opened.headers.get("cache-control")).toBe("no-store");
    expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
    expect(opened.headers.get("content-security-policy")).toContain("sandbox");
    // لا طلبَ توقيعٍ للمخزنِ إطلاقًا.
    expect(storageRequests.some((r) => r.includes("/object/sign/"))).toBe(false);
  });

  it("PNG وWebP يُنظَّفانِ من بياناتِهما الوصفيّة، والصوتُ والفيديو القصيرُ يُقبَلانِ في الاتّجاهَين", async () => {
    await reset();
    const thread = await startedThread();
    const png = await upload("fahd", thread, "image", fixture("photo-meta.png"));
    expect(png.status).toBe(201);
    const webp = await upload("reem", thread, "image", fixture("photo-exif.webp"));
    expect(webp.status).toBe(201);
    for (const path of objectsOf(thread)) {
      const bytes = objects.get(path)?.bytes ?? new Uint8Array();
      expect(has(bytes, "Secret")).toBe(false);
      expect(has(bytes, "Exif")).toBe(false);
    }

    const voice = await upload("fahd", thread, "voice", fixture("voice.webm"), {
      durationMs: 2000,
    });
    expect(voice.status).toBe(201);
    const clip = fixture("clip-gps.mp4");
    expect(has(clip, "+21.5433")).toBe(true);
    const video = await upload("reem", thread, "video", clip, {
      durationMs: 1500,
      contentType: "video/mp4",
    });
    expect(video.status).toBe(201);
    const videoAttachment = (video.body.message as Json).attachment as Json;
    const videoBytes = objects.get(`direct/${thread}/${String(videoAttachment.id)}`)?.bytes;
    expect(has(videoBytes ?? new Uint8Array(), "+21.5433")).toBe(false);

    // الفيديو يُقرأُ بنطاقٍ (`Range`) دونَ تحميلِه كلِّه.
    const link = await linkFor("fahd", thread, String(videoAttachment.id));
    const partial = await openLink(String(link.body.url), { range: "bytes=0-99" });
    expect(partial.status).toBe(206);
    expect(partial.bytes.length).toBe(100);
    expect(partial.headers.get("content-range")).toMatch(/^bytes 0-99\/\d+$/);
  });

  it("النوعُ من المحتوى لا من الترويسة: صورةٌ مُدّعاةٌ صوتًا، ونصٌّ مُدّعًى صورة، ومستندٌ — كلُّها تُرفَضُ بلا أثر", async () => {
    await reset();
    const thread = await startedThread();
    const lie = await upload("reem", thread, "voice", fixture("photo-gps.jpg"), {
      durationMs: 2000,
      contentType: "audio/webm",
    });
    expect(lie.status).toBe(415);
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect((await upload("reem", thread, "image", html, { contentType: "image/png" })).status).toBe(
      415,
    );
    const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF");
    expect(
      (await upload("reem", thread, "image", pdf, { contentType: "application/pdf" })).status,
    ).toBe(415);
    // «مستند» ليس نوعًا مقبولًا أصلًا.
    const doc = await app.request(
      `/v1/direct/${thread}/chat/media?kind=document&client_message_id=${crypto.randomUUID()}`,
      { method: "POST", headers: { authorization: `Bearer tok-${String(TG.reem)}` }, body: pdf },
    );
    expect(doc.status).toBe(422);
    expect(await rowsOf(thread)).toHaveLength(0);
    expect(objectsOf(thread)).toHaveLength(0);
  });

  it("المدّةُ من المحتوى لا من التصريح: MP4 مجزّأٌ وWebM بلا Duration فوقَ 30 ث، وWebM آخرُ إطارِه بلا نهايةٍ مُثبَتة، والعميلُ يصرّحُ بـ30 ث ⇒ 422 بلا أثر", async () => {
    await reset();
    const thread = await startedThread();
    const fragmented = mp4({
      fragments: Array.from({ length: 40 }, () => ({ samples: 1, duration: 1000 })),
    });
    const noDuration = webm({
      clusters: Array.from({ length: 9 }, (_, i) => ({ at: i * 5000, blocks: [0, 2500] })),
      defaultDurationMs: 40,
    });
    // آخرُ إطارٍ يبدأُ عندَ 29.9 ث بلا `BlockDuration` ولا `DefaultDuration`: نهايتُه غيرُ مُثبَتة.
    const lastFrameUnproven = webm({
      clusters: [
        { at: 0, blocks: [0, 10_000, 20_000] },
        { at: 29_000, blocks: [0, 900] },
      ],
      declaredDurationMs: 29_950,
    });
    const unmeasurable = mp4({ fragments: [{ samples: 5, duration: 1000 }], durationIn: "none" });
    for (const [bytes, contentType] of [
      [fragmented, "video/mp4"],
      [noDuration, "video/webm"],
      [lastFrameUnproven, "video/webm"],
      [unmeasurable, "video/mp4"],
    ] as const) {
      const r = await upload("reem", thread, "video", bytes, { durationMs: 30_000, contentType });
      expect(r.status).toBe(422);
      expect(r.body.error).toBe("MEDIA_DURATION_INVALID");
    }
    // صوتٌ Ogg/Opus بـ130 ث من الحِزَم و`granule` مزوَّرٍ والعميلُ يصرّحُ بـ60 ث.
    const voice = await upload(
      "reem",
      thread,
      "voice",
      oggOpus({ packets: 6500, granule: 48_000 }),
      {
        durationMs: 60_000,
      },
    );
    expect(voice.status).toBe(422);
    expect(voice.body.error).toBe("MEDIA_DURATION_INVALID");
    expect(await rowsOf(thread)).toHaveLength(0);
    expect(objectsOf(thread)).toHaveLength(0);
    // ومقطعٌ مجزّأٌ 20 ث يُقبَلُ بمدّتِه المُقاسة، لا بالتصريحِ المخالف.
    const ok20 = await upload(
      "reem",
      thread,
      "video",
      mp4({ fragments: Array.from({ length: 20 }, () => ({ samples: 1, duration: 1000 })) }),
      { durationMs: 3_000, contentType: "video/mp4" },
    );
    expect(ok20.status).toBe(201);
    expect(((ok20.body.message as Json).attachment as Json).duration_ms).toBe(20_000);
  });

  it("الحدود: فيديو أطولُ من 30 ثانية (مقبولٌ في محادثةِ الطلب) يُرفَض، والحجمُ والحصّةُ في القاعدة", async () => {
    await reset();
    const thread = await startedThread();
    const longer = await upload("reem", thread, "video", fixture("clip-40s.mp4"), {
      durationMs: 29_000,
      contentType: "video/mp4",
    });
    expect(longer.status).toBe(422);
    expect(longer.body.error).toBe("MEDIA_DURATION_INVALID");

    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(fixture("photo-gps.jpg").slice(0, 64));
    expect((await upload("reem", thread, "image", big)).status).toBe(413);
    const hugeVideo = new Uint8Array(20 * 1024 * 1024 + 1);
    expect((await upload("reem", thread, "video", hugeVideo, { durationMs: 2000 })).status).toBe(
      413,
    );
    expect(await rowsOf(thread)).toHaveLength(0);

    // الحصّة: 30 في 24 ساعة لكلِّ مرسِلٍ في الغرفة (تُزرَعُ في القاعدةِ لا بثلاثينَ رفعًا).
    await sql`
      insert into direct_chat_attachments (id, thread_id, city_id, uploader_user_id, rider_user_id, driver_user_id,
                                           client_message_id, kind, mime_type, byte_size, width, height, object_path)
      select g.id, t.id, t.city_id, ${ids.reem}::uuid, t.rider_user_id, t.driver_user_id, gen_random_uuid(),
             'image', 'image/jpeg', 10, 1, 1, 'direct/' || t.id::text || '/' || g.id::text
        from direct_threads t, (select gen_random_uuid() as id from generate_series(1, 30)) g
       where t.id = ${thread}::uuid`;
    const over = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    expect(over.status).toBe(429);
    expect(over.body.error).toBe("MEDIA_QUOTA");
    // الحصّةُ لكلِّ مرسِل: السائقُ ما زالَ يرفع.
    expect((await upload("fahd", thread, "image", fixture("photo-gps.jpg"))).status).toBe(201);
  });

  it("غيرُ الطرفِ والغرفةُ الأخرى: رفضٌ موحَّدٌ لا يُميِّزُ الموجودَ من المعدوم", async () => {
    await reset();
    const thread = await startedThread();
    const other = await startedThread("lina");
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    const ghost = crypto.randomUUID();

    const stranger = await linkFor("zaid", thread, attachmentId);
    const missing = await linkFor("zaid", thread, ghost);
    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual(missing.body);
    // لينا طرفٌ في غرفةٍ أخرى مع السائقِ نفسِه.
    const lina = await linkFor("lina", thread, attachmentId);
    expect(lina.status).toBe(404);
    expect(lina.body).toEqual(missing.body);
    // المعرّفُ نفسُه عبرَ غرفةٍ أخرى للسائق.
    const crossed = await linkFor("fahd", other, attachmentId);
    expect(crossed.status).toBe(404);
    expect(crossed.body).toEqual((await linkFor("fahd", other, ghost)).body);
    // الرفعُ من غيرِ الطرف.
    const strangerUpload = await upload("zaid", thread, "image", fixture("photo-gps.jpg"));
    expect(strangerUpload.status).toBe(404);
    expect((await rowsOf(thread)).filter((r) => r.status === "pending")).toHaveLength(0);
    // بلا جلسة.
    const anonymous = await app.request(`/v1/direct/${thread}/chat/attachments/${attachmentId}`);
    expect(anonymous.status).toBe(401);
  });

  it("ربطُ الجلسة (الخيار «أ»): الرابطُ وحدَه لا يفتح — بلا جلسةٍ 401، وجلسةُ غيرِ صاحبِه 404، والحظرُ والانتهاءُ يغلبانِ الجلسة", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    const link = await linkFor("fahd", thread, attachmentId);
    const url = String(link.body.url);
    const reads = () => storageRequests.filter((r) => r.startsWith("GET ")).length;
    const before = reads();

    // مَن نسخَ الرابطَ وحدَه: لا ترويسة، أو ترويسةٌ تالفة، أو جلسةٌ منتهية ⇒ 401 بلا قراءةٍ من المخزن.
    const copied = await openLink(url, { as: null });
    expect(copied.status).toBe(401);
    expect(JSON.parse(Buffer.from(copied.bytes).toString("utf8"))).toEqual({
      ok: false,
      error: "SESSION_REQUIRED",
    });
    expect((await openLink(url, { authorization: "Bearer forged" })).status).toBe(401);
    const stale = await openLink(url, { authorization: `Bearer expired-${String(TG.fahd)}` });
    expect(stale.status).toBe(401);
    expect(JSON.parse(Buffer.from(stale.bytes).toString("utf8")).error).toBe("SESSION_EXPIRED");
    expect((await openLink(url, { authorization: `Basic tok-${String(TG.fahd)}` })).status).toBe(
      401,
    );

    // جلسةٌ صالحةٌ لغيرِ مَن صدرَ له الرابط — حتّى الطرفُ الآخرُ في الغرفةِ نفسِها — ردٌّ واحدٌ 404.
    const ghost = await openLink("/v1/direct/media/not-a-token", { as: "zaid" });
    for (const other of ["zaid", "reem", "lina"] as const) {
      const r = await openLink(url, { as: other });
      expect({ other, status: r.status }).toEqual({ other, status: 404 });
      expect(Buffer.from(r.bytes).equals(Buffer.from(ghost.bytes))).toBe(true);
    }
    expect(reads()).toBe(before);

    // صاحبُه بجلستِه يفتحُه.
    const own = await openLink(url);
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toContain("no-store");
    expect(reads()).toBe(before + 1);

    // الحظرُ يُفحَصُ عندَ كلِّ طلبٍ ولو بالجلسةِ الصحيحة.
    await block("reem", "fahd");
    expect((await openLink(url)).status).toBe(404);
    expect(reads()).toBe(before + 1);
    await unblock("reem", "fahd");
    expect((await openLink(url)).status).toBe(200);

    // انتهاءُ الرابط: موقَّعٌ صحيحًا لصاحبِ الجلسة لكنَّ عمرَه انقضى ⇒ 404.
    const expired = createDirectChatMediaLinks({
      secret: LINK_SECRET,
      now: () => Date.now() - 200_000,
    }).issue({
      objectPath: `direct/${thread}/${attachmentId}`,
      readerTelegramUserId: String(TG.fahd),
      ttlSeconds: 120,
    });
    expect(expired).not.toBeNull();
    expect((await openLink(expired?.url ?? "")).status).toBe(404);
  });

  it("الرابطُ يحملُ طرفَه وملفَّه وتوقيعَه: التزويرُ وتبديلُ الطرفِ والشكلُ الخاطئُ ردٌّ واحد", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    const link = await linkFor("fahd", thread, attachmentId);
    const url = String(link.body.url);
    const token = url.slice("/v1/direct/media/".length);
    const [payload, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8")) as Json;
    expect(claims.u).toBe(String(TG.fahd));

    const swapped = Buffer.from(JSON.stringify({ ...claims, u: String(TG.zaid) })).toString(
      "base64url",
    );
    const extended = Buffer.from(
      JSON.stringify({ ...claims, e: Date.now() + 86_400_000 }),
    ).toString("base64url");
    const refusals = [
      `/v1/direct/media/${swapped}.${signature}`,
      `/v1/direct/media/${extended}.${signature}`,
      `/v1/direct/media/${payload}.${"A".repeat(43)}`,
      "/v1/direct/media/not-a-token",
    ];
    for (const bad of refusals) {
      const r = await openLink(bad);
      expect({ bad, status: r.status }).toEqual({ bad, status: 404 });
      expect(JSON.parse(Buffer.from(r.bytes).toString("utf8"))).toEqual({
        ok: false,
        error: "ATTACHMENT_NOT_FOUND",
      });
    }
    // مفتاحٌ آخرُ (بيئةٌ أخرى) لا يُقبَلُ توقيعُه.
    const foreign = createDirectChatMediaLinks({
      secret: "another-secret-entirely-xxxxxxxxxxxxxxxx",
    }).issue({
      objectPath: `direct/${thread}/${attachmentId}`,
      readerTelegramUserId: String(TG.fahd),
      ttlSeconds: 60,
    });
    expect((await openLink(foreign?.url ?? "")).status).toBe(404);
    // الرابطُ الأصليُّ يعمل.
    expect((await openLink(url)).status).toBe(200);
  });

  it("الحجبُ في أيِّ اتّجاه: لا رفعَ ولا رابطَ جديد، والرابطُ القديمُ لا يتجاوزُه — والرفعُ يُعيدُ القراءة", async () => {
    for (const [blocker, blocked] of [
      ["fahd", "reem"],
      ["reem", "fahd"],
    ] as const) {
      await reset();
      const thread = await startedThread();
      const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
      const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
      const oldLink = await linkFor("fahd", thread, attachmentId);
      const riderLink = await linkFor("reem", thread, attachmentId);
      expect(oldLink.status).toBe(200);

      expect(await block(blocker, blocked)).toMatchObject({ ok: true });
      const ghost = crypto.randomUUID();
      for (const who of ["reem", "fahd"] as const) {
        const denied = await linkFor(who, thread, attachmentId);
        expect(denied.status).toBe(404);
        expect(denied.body).toEqual((await linkFor(who, thread, ghost)).body);
        const up = await upload(who, thread, "image", fixture("photo-gps.jpg"));
        expect(up.status).toBe(404);
      }
      for (const [url, as] of [
        [String(oldLink.body.url), "fahd"],
        [String(riderLink.body.url), "reem"],
      ] as const) {
        const reopened = await openLink(url, { as });
        expect(reopened.status).toBe(404);
        expect(reopened.bytes.length).toBeLessThan(100);
      }
      // لا صفَّ معلَّقًا ولا ملفَّ إضافيًّا من محاولاتِ الرفع.
      expect((await rowsOf(thread)).map((r) => r.status)).toEqual(["ready"]);
      expect(objectsOf(thread)).toHaveLength(1);

      expect(await unblock(blocker, blocked)).toMatchObject({ ok: true });
      expect((await openLink(String(oldLink.body.url))).status).toBe(200);
    }
  });

  it("سباقُ الحجبِ معَ الرفع: حجبٌ التزمَ بعدَ كتابةِ الملفِّ وقبلَ ربطِه يغلب — لا رسالةَ ولا ملفّ", async () => {
    await reset();
    const thread = await startedThread();
    const before = await threadView("fahd", thread);
    afterPut = async () => {
      afterPut = null;
      expect(await block("fahd", "reem", sql2)).toMatchObject({ ok: true });
    };
    const raced = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    expect(raced.status).toBe(404);
    expect(await rowsOf(thread)).toHaveLength(0);
    expect(objectsOf(thread)).toHaveLength(0);
    expect(await unblock("fahd", "reem")).toMatchObject({ ok: true });
    const after = await threadView("fahd", thread);
    expect(after.messages.length).toBe(before.messages.length);
  });

  it("سباقُ الحجبِ معَ إصدارِ الرابط: الحجبُ في معاملةٍ مفتوحة ثمَّ التزام ⇒ الرابطُ الصادرُ قبلَه لا يُفتَح", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let inside: () => void = () => {};
    const entered = new Promise<void>((r) => {
      inside = r;
    });
    const blocking = sql2.begin(async (tx) => {
      const r = await block("fahd", "reem", tx as unknown as Sql);
      inside();
      await gate;
      return r;
    });
    await entered;
    // الإصدارُ أثناءَ المعاملة يرى ما قبلَها (عزلُ القراءةِ الملتزَمة).
    const issued = await linkFor("fahd", thread, attachmentId);
    expect(issued.status).toBe(200);
    release();
    expect(await blocking).toMatchObject({ ok: true });
    expect((await openLink(String(issued.body.url))).status).toBe(404);
    expect((await linkFor("fahd", thread, attachmentId)).status).toBe(404);
  });

  it("30 يومًا من الرفع: الفتحُ لا يمدّد، وبعدَها عنصرٌ نائبٌ «منتهٍ» بلا رابط، والملفُّ يُحذَفُ فعلًا", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    const [before] = await rowsOf(thread);
    // فتحٌ متكرّرٌ لا يمسُّ `expires_at`.
    for (let i = 0; i < 3; i += 1) {
      const link = await linkFor("fahd", thread, attachmentId);
      expect((await openLink(String(link.body.url))).status).toBe(200);
    }
    const [opened] = await rowsOf(thread);
    expect(opened?.expires_at?.getTime()).toBe(before?.expires_at?.getTime());

    // يومٌ قبلَ الموعد: ما زالَ متاحًا، والمكنسةُ لا تلمسُه.
    await age(attachmentId, 29);
    expect((await sweep()).ok).toBe(true);
    expect(objectsOf(thread)).toHaveLength(1);
    const stillLink = await linkFor("fahd", thread, attachmentId);
    expect(stillLink.status).toBe(200);

    // تجاوزَ الثلاثين: الرابطُ الصادرُ قبلَ لحظةٍ لا يُفتَح، ولا رابطَ جديد، والرسالةُ تبقى «منتهية».
    await age(attachmentId, 2);
    expect((await openLink(String(stillLink.body.url))).status).toBe(404);
    expect((await linkFor("fahd", thread, attachmentId)).status).toBe(404);
    const view = await threadView("fahd", thread);
    const placeholder = view.messages.find(
      (m) => (m.attachment as Json | null)?.id === attachmentId,
    );
    expect(placeholder?.kind).toBe("image");
    expect((placeholder?.attachment as Json | undefined)?.available).toBe(false);

    // المكنسة: يُحذَفُ الملفُّ من الدلوِ ويصيرُ الصفُّ `deleted` (أثرٌ بلا ملفّ).
    const report = await sweep();
    expect(report.ok && report.value.byReason.retention).toBe(1);
    expect(objectsOf(thread)).toHaveLength(0);
    const [after] = await rowsOf(thread);
    expect(after?.status).toBe("deleted");
    const again = await threadView("reem", thread);
    const kept = again.messages.find((m) => (m.attachment as Json | null)?.id === attachmentId);
    expect((kept?.attachment as Json | undefined)?.available).toBe(false);
    // لا يُعادُ التقاطُه.
    const idle = await sweep();
    expect(idle.ok && idle.value.claimed).toBe(0);
  });

  it("فشلُ الحذفِ ثمَّ نجاحُه: يُؤجَّلُ ويُعَدُّ، ولا يُعلَّمُ محذوفًا وهو في المخزن، ثمَّ يُحذَفُ في المحاولةِ التالية", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const attachmentId = String(((sent.body.message as Json).attachment as Json).id);
    await age(attachmentId, 31);

    failDeletes = 1;
    const failed = await sweep();
    expect(failed.ok && failed.value.failed).toBe(1);
    expect(objectsOf(thread)).toHaveLength(1);
    const [deferred] = await rowsOf(thread);
    expect(deferred?.status).toBe("ready");
    expect(deferred?.purge_attempts).toBe(1);
    // قبلَ موعدِ الإعادة: لا يُلتقَط.
    const early = await sweep();
    expect(early.ok && early.value.claimed).toBe(0);
    // موعدُ الإعادةِ حلّ.
    await sql`update direct_chat_attachments set next_purge_at = now() - interval '1 second'
               where id = ${attachmentId}::uuid`;
    const retried = await sweep();
    expect(retried.ok && retried.value.removed).toBe(1);
    expect(objectsOf(thread)).toHaveLength(0);
    expect((await rowsOf(thread))[0]?.status).toBe("deleted");
  });

  it("حذفُ الرسالة: الملفُّ غيرُ مقروءٍ فورًا (ولا برابطٍ قديم)، والمكنسةُ تحذفُه فعليًّا", async () => {
    await reset();
    const thread = await startedThread();
    const sent = await upload("reem", thread, "voice", fixture("voice.webm"), { durationMs: 2000 });
    const message = sent.body.message as Json;
    const attachmentId = String((message.attachment as Json).id);
    const oldLink = await linkFor("fahd", thread, attachmentId);
    const deleted = await app.request(`/v1/direct/${thread}/chat/messages/${String(message.id)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer tok-${String(TG.reem)}` },
    });
    expect(deleted.status).toBe(200);
    expect((await openLink(String(oldLink.body.url))).status).toBe(404);
    expect((await linkFor("fahd", thread, attachmentId)).status).toBe(404);
    const report = await sweep();
    expect(report.ok && report.value.byReason.message_gone).toBe(1);
    expect(objectsOf(thread)).toHaveLength(0);
  });

  it("المعلَّقُ اليتيم (رفعٌ لم يكتمل) يُكنَسُ بعدَ 15 دقيقة", async () => {
    await reset();
    const thread = await startedThread();
    const reserved = await q(
      "select reserve_direct_chat_attachment($1::bigint, $2::uuid, $3::uuid, 'image', 'image/jpeg', 10, 1, 1, null) as r",
      [TG.reem, thread, crypto.randomUUID()],
    );
    expect(reserved.status).toBe("reserved");
    objects.set(String(reserved.object_path), { bytes: new Uint8Array([1]), type: "image/jpeg" });
    expect((await sweep()).ok).toBe(true);
    expect(objectsOf(thread)).toHaveLength(1);
    await sql`update direct_chat_attachments set created_at = now() - interval '16 minutes'
               where id = ${String(reserved.attachment_id)}::uuid`;
    const report = await sweep();
    expect(report.ok && report.value.byReason.orphan_pending).toBe(1);
    expect(objectsOf(thread)).toHaveLength(0);
    expect(await rowsOf(thread)).toHaveLength(0);
  });

  it("محوُ الحساب: ملفّاتُ الممحوِّ وملفّاتُ الطرفِ الآخرِ في غرفتِه الزائلةِ تُحذَفُ فعلًا، ولا يُمَسُّ غيرُها", async () => {
    await reset();
    const thread = await startedThread();
    const witness = await startedThread("lina");
    const mine = await upload("reem", thread, "image", fixture("photo-gps.jpg"));
    const theirs = await upload("fahd", thread, "voice", fixture("voice.webm"), {
      durationMs: 2000,
    });
    const untouched = await upload("lina", witness, "image", fixture("photo-gps.jpg"));
    expect([mine.status, theirs.status, untouched.status]).toEqual([201, 201, 201]);
    const theirLink = await linkFor(
      "fahd",
      thread,
      String(((theirs.body.message as Json).attachment as Json).id),
    );

    const erased = await q("select erase_my_account($1::bigint) as r", [TG.reem]);
    expect(erased.ok).toBe(true);
    // الغرفةُ زالت ⇒ الرابطُ الصادرُ قبلَ المحوِ لا يُفتَح، حتّى قبلَ حذفِ الملفّ.
    expect((await openLink(String(theirLink.body.url))).status).toBe(404);

    const purge = combineErasureChatMediaPurge([
      { ...createErasureDirectChatMediaPurgeSqlStore(sql), remove: (p) => mediaObjects.remove(p) },
    ]);
    // فشلُ المخزنِ أوّلًا ⇒ مؤجَّلٌ بلا إتمام.
    failDeletes = 1;
    const deferred = await purgeErasureChatMedia(purge, ids.reem);
    expect(deferred.ok && deferred.value.deferred).toBe(true);
    expect(objectsOf(thread)).toHaveLength(2);
    // الإعادة تنجح.
    const done = await purgeErasureChatMedia(purge, ids.reem);
    expect(done.ok && done.value).toEqual({ purged: 2, deferred: false });
    expect(objectsOf(thread)).toHaveLength(0);
    expect(objectsOf(witness)).toHaveLength(1);
    const left = await sql<{ status: string }[]>`
      select status from direct_chat_attachments where object_path like ${`direct/${thread}/%`}`;
    expect(left.map((r) => r.status)).toEqual(["deleted", "deleted"]);
    // محوُ الطرفِ الآخرِ لا يلتقطُ ملفَّ غرفةٍ لا يكونُ فيها.
    const foreign = await createErasureDirectChatMediaPurgeSqlStore(sql).claim(ids.zaid, 50);
    expect(foreign).toEqual([]);
  });
  it("محوانِ متزامنانِ بمنفذٍ مدمجٍ واحد: كلٌّ يحذفُ ملفّاتِ صاحبِه من الدلوَين ويُتِمُّ دفعتَه هو، ولا يمسُّ غيرَه", async () => {
    await reset();
    // ملفّاتٌ مباشرةٌ حقيقيّةٌ عبرَ مسارِ الرفع: لكلٍّ من لينا وسارة غرفةٌ معَ فهد.
    const linaThread = await startedThread("lina");
    const saraThread = await startedThread("sara");
    const uploads = await Promise.all([
      upload("lina", linaThread, "image", fixture("photo-gps.jpg")),
      upload("lina", linaThread, "voice", fixture("voice.webm")),
      upload("sara", saraThread, "image", fixture("photo-gps.jpg")),
      upload("fahd", saraThread, "image", fixture("photo-gps.jpg")),
    ]);
    expect(uploads.map((u) => u.status)).toEqual([201, 201, 201, 201]);

    // ملفّاتُ محادثةِ الطلبِ في دلوِها (مخزنٌ منفصل) — ولفهدٍ ملفٌّ شاهدٌ لا يُمَسّ.
    const orderObjects = new Map<string, string>();
    async function seedOrderFile(orderId: string, owner: string) {
      const [row] = await sql<{ id: string; object_path: string }[]>`
        with new_id as (select gen_random_uuid() as id)
        insert into order_chat_attachments
          (id, order_id, city_id, uploader_user_id, client_message_id, kind, mime_type,
           byte_size, width, height, object_path, status)
        select id, ${orderId}::uuid, ${cityId}::uuid, ${owner}::uuid, gen_random_uuid(),
               'image', 'image/jpeg', 1000, 10, 10, 'orders/' || ${orderId} || '/' || id, 'pending'
          from new_id
        returning id::text, object_path`;
      if (row === undefined) throw new Error("seed order file");
      orderObjects.set(row.object_path, owner);
      return row.object_path;
    }
    const linaOrderFiles = [
      await seedOrderFile(orderLina, ids.lina),
      await seedOrderFile(orderLina, ids.lina),
    ];
    const saraOrderFile = await seedOrderFile(orderSara, ids.sara);
    const witnessOrderFile = await seedOrderFile(orderLina, ids.fahd);

    for (const who of ["lina", "sara"] as const) {
      expect((await q("select erase_my_account($1::bigint) as r", [TG[who]])).ok).toBe(true);
    }

    // كلُّ حذفٍ من أيِّ دلوٍ يُسجَّلُ مع مَن طلبَه؛ وحاجزٌ يُجبرُ التشابكَ الذي كانَ يكسرُ «آخرَ دفعة»:
    // لا يحذفُ أيٌّ من المحوَين قبلَ أن يلتقطَ كلاهما دفعتَه الأولى.
    const removed: { bucket: string; path: string }[] = [];
    let claims = 0;
    let release: () => void = () => {};
    const bothClaimed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const orderPart = {
      ...createErasureChatMediaPurgeSqlStore(sql),
      remove: async (paths: readonly string[]) => {
        await bothClaimed;
        for (const path of paths) {
          removed.push({ bucket: "order", path });
          orderObjects.delete(path);
        }
        return ok(undefined);
      },
    };
    const directPart = {
      ...createErasureDirectChatMediaPurgeSqlStore(sql),
      remove: async (paths: readonly string[]) => {
        await bothClaimed;
        for (const path of paths) removed.push({ bucket: "direct", path });
        return mediaObjects.remove(paths);
      },
    };
    const shared = combineErasureChatMediaPurge([orderPart, directPart]);
    const counted = {
      ...shared,
      claim: async (userId: string, limit: number) => {
        const items = await shared.claim(userId, limit);
        claims += 1;
        if (claims >= 2) release();
        return items;
      },
    };

    const [lina, sara] = await Promise.all([
      purgeErasureChatMedia(counted, ids.lina),
      purgeErasureChatMedia(counted, ids.sara),
    ]);
    // لا BATCH_MISMATCH ولا تأجيل: كلٌّ أتمَّ دفعاتِه هو.
    expect(lina).toEqual(ok({ purged: 4, deferred: false }));
    expect(sara).toEqual(ok({ purged: 3, deferred: false }));

    // دلوُ الطلب: ملفّاتُ لينا وسارة حُذفت، وشاهدُ فهدٍ باقٍ وصفُّه لم يُمَسّ.
    expect([...orderObjects.keys()]).toEqual([witnessOrderFile]);
    const orderRemoved = removed
      .filter((r) => r.bucket === "order")
      .map((r) => r.path)
      .sort();
    expect(orderRemoved).toEqual([...linaOrderFiles, saraOrderFile].sort());
    const [witnessRow] = await sql<{ status: string }[]>`
      select status from order_chat_attachments where object_path = ${witnessOrderFile}`;
    expect(witnessRow?.status).toBe("pending");
    const leftOrder = await sql<{ n: string }[]>`
      select count(*)::text as n from order_chat_attachments
       where uploader_user_id = any(${[ids.lina, ids.sara]}::uuid[]) and status in ('pending', 'ready')`;
    expect(leftOrder[0]?.n).toBe("0");

    // دلوُ المباشرة: كلُّ غرفةٍ زالت ⇒ ملفّاتُها (ومنها ملفُّ فهدٍ في غرفةِ سارة) حُذفت، ولا شيءَ غيرُها.
    expect(objectsOf(linaThread)).toHaveLength(0);
    expect(objectsOf(saraThread)).toHaveLength(0);
    const directRemoved = removed.filter((r) => r.bucket === "direct").map((r) => r.path);
    expect(directRemoved).toHaveLength(4);
    expect(
      directRemoved.every(
        (p) => p.startsWith(`direct/${linaThread}/`) || p.startsWith(`direct/${saraThread}/`),
      ),
    ).toBe(true);
    // ولا مسارَ حُذِفَ مرّتين ولا مسارَ خرجَ إلى الدلوِ الآخر.
    expect(new Set(removed.map((r) => r.path)).size).toBe(removed.length);
    expect(removed.some((r) => r.bucket === "order" && r.path.startsWith("direct/"))).toBe(false);
    expect(removed.some((r) => r.bucket === "direct" && r.path.startsWith("orders/"))).toBe(false);

    // كلُّ سجلٍّ أُتِمَّ في دفعتِه: لا معلَّقَ ولا جاهزَ في الغرفتَين.
    const directRows = await sql<{ status: string }[]>`
      select status from direct_chat_attachments
       where object_path like ${`direct/${linaThread}/%`} or object_path like ${`direct/${saraThread}/%`}`;
    expect(directRows.map((r) => r.status).sort()).toEqual([
      "deleted",
      "deleted",
      "deleted",
      "deleted",
    ]);
    // ولا شيءَ يلتقطُه أيٌّ منهما بعد ذلك.
    expect(await shared.claim(ids.lina, 50)).toEqual([]);
    expect(await shared.claim(ids.sara, 50)).toEqual([]);
  });
});
