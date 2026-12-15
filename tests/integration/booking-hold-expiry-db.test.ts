/**
 * WR-97 — انتهاءُ مهلةِ الحجزِ المعلَّق (`requested`) وتحريرُ موردِه.
 *
 * المهلةُ تُضبَطُ بدايةَ الوقت؛ طلبٌ انقضت مهلتُه لا يُؤكَّدُ ولا يُعادُ جدولتُه (`HOLD_EXPIRED`)،
 * ولا يحجبُ حجزًا جديدًا على الموردِ نفسِه، والكانسُ يختمُه ويحرّرُه، والسباقُ بينَ تأكيدٍ وكانسٍ
 * يُحسَمُ بقفلِ الصفّ. لانقضاءِ المهلةِ يُرجِعُ الاختبارُ `hold_expires_at` إلى الماضي مباشرةً
 * (لا انتظارَ لوقتٍ حقيقيّ). يعملُ على قاعدةٍ حقيقيّةٍ مُرحَّلةٍ بالكامل (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createServer } from "../../apps/gateway/src/server.ts";
import { createPostgresMoveMarketStore } from "../../packages/infrastructure/catalog/postgres-move-market-store.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createViewerAccountReader } from "../../packages/infrastructure/identity/viewer-account.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
const SESSION_SECRET = "integration-only-session-secret-0123456789abcdef";
const WEBHOOK_SECRET = "integration-secret";
const HOUR = 3_600_000;
/** بدايةُ يومٍ قادمٍ على رأسِ الساعة — النوافذُ والحجوزُ مستقبليّةٌ دائمًا. */
const DAY = Math.ceil((Date.now() + 3 * 24 * HOUR) / HOUR) * HOUR;
const at = (hours: number) => new Date(DAY + hours * HOUR).toISOString();

type Who = "provider" | "customer" | "stranger" | "other";

let sql: Sql;
let cityId = "";
let app: ReturnType<typeof createServer>;
const tg = {} as Record<Who, number>;
const ids = {} as Record<Who, string>;
const base = 7_000_000_000 + Math.floor(Math.random() * 1_000_000) * 100;
let seq = 0;

async function insertUser(): Promise<{ id: string; telegramId: number }> {
  const telegramId = base + ++seq;
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, 'rider', ${`move-${telegramId}`}, 'ar')
    returning id`;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return { id: row.id, telegramId };
}

function bearer(telegramId: number): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    {
      telegramUserId: String(telegramId),
      bot: "rider",
      authDateSeconds: Math.floor(Date.now() / 1000),
    },
    Date.now(),
  );
  if (!issued.ok) throw new Error("إصدارٌ فاشل");
  return issued.value.accessToken;
}

interface Reply {
  readonly status: number;
  // biome-ignore lint/suspicious/noExplicitAny: جوابُ JSON يُقرأُ بمساراتِه في الاختبار.
  readonly json: any;
}

async function as(
  who: Who | number,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Reply> {
  const telegramId = typeof who === "number" ? who : tg[who];
  const headers: Record<string, string> = { authorization: `Bearer ${bearer(telegramId)}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: res.status, json: await res.json() };
}

const command = (who: Who | number, body: Record<string, unknown>) =>
  as(who, "POST", "/v1/move/commands", body);

async function publishedOffering(owner: Who | number = "provider"): Promise<string> {
  const created = await command(owner, {
    type: "create_offering",
    kindCode: "car",
    attributes: { seats: 4 },
  });
  expect(created.status).toBe(200);
  const id = created.json.offering.id as string;
  expect(
    (await command(owner, { type: "set_offering_status", offeringId: id, to: "published" })).status,
  ).toBe(200);
  const window = await command(owner, {
    type: "add_availability",
    offeringId: id,
    startsAt: at(8),
    endsAt: at(18),
  });
  expect(window.status).toBe(200);
  return id;
}

/** يُعيدُ وقتَ الحجزِ إلى الماضي (ساعتانِ قبلَ الآنَ) ليصيرَ إكمالُه قانونيًّا — بلا تغييرٍ في الحالة. */
const book = (who: Who | number, offeringId: string, from: number, to: number, key?: string) =>
  command(who, {
    type: "book_offering",
    offeringId,
    startsAt: at(from),
    endsAt: at(to),
    idempotencyKey: key ?? crypto.randomUUID(),
  });

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL });
  const [city] = await sql<{ id: string }[]>`
    select c.id from cities c
     where exists (select 1 from service_kinds k where k.city_id = c.id and k.code = 'car' and k.is_active)
     order by c.code limit 1`;
  if (city === undefined) throw new Error("لا مدينةَ بكتالوجٍ مبذور");
  cityId = city.id;
  for (const who of ["provider", "customer", "stranger", "other"] as const) {
    const user = await insertUser();
    tg[who] = user.telegramId;
    ids[who] = user.id;
  }
  app = createServer({
    health: { now: () => new Date(), startedAt: new Date(), env: {} },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    moveMarket: {
      viewer: {
        sessions: createMiniAppSessionReader(SESSION_SECRET),
        accounts: createViewerAccountReader(sql),
        now: () => new Date(),
      },
      store: createPostgresMoveMarketStore(sql),
    },
  });
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

const resource = async (
  owner: Who | number,
  kind: string,
  subjectRef: string,
  turnaroundMinutes = 0,
): Promise<Reply> =>
  command(owner, { type: "register_resource", kind, subjectRef, turnaroundMinutes });

const link = (owner: Who | number, offeringId: string, resourceId: string) =>
  command(owner, { type: "link_resource", offeringId, resourceId });

const uniqueRef = (label: string) => `${label}-${crypto.randomUUID().slice(0, 8)}`;

async function sharedVehicle(turnaround = 0): Promise<{ a: string; b: string; vehicle: string }> {
  const a = await publishedOffering();
  const b = await publishedOffering();
  const created = await resource("provider", "vehicle", uniqueRef("plate"), turnaround);
  expect(created.status).toBe(200);
  expect(created.json.created).toBe(true);
  const vehicle = created.json.resource.id as string;
  expect((await link("provider", a, vehicle)).status).toBe(200);
  expect((await link("provider", b, vehicle)).status).toBe(200);
  return { a, b, vehicle };
}

/** يجعلُ مهلةَ الطلبِ منقضيةً الآن — وحدَه ما يُغيَّرُ مباشرةً في القاعدة. */
async function lapse(bookingId: string): Promise<void> {
  await sql`update bookings set hold_expires_at = now() - interval '1 second' where id = ${bookingId}::uuid`;
}

async function statusOf(bookingId: string): Promise<{ status: string; claims: number }> {
  const [row] = await sql<{ status: string; claims: number }[]>`
    select b.status, (select count(*)::int from move_resource_claims c where c.booking_id = b.id) as claims
      from bookings b where b.id = ${bookingId}::uuid`;
  if (row === undefined) throw new Error("حجزٌ مفقود");
  return row;
}

describeIf("WR-97 — مهلةُ الحجزِ المعلَّقِ تُحرِّرُ المورد", () => {
  it("المهلةُ تُضبَطُ بدايةَ الوقتِ عندَ الإنشاء", async () => {
    const { a } = await sharedVehicle();
    const id = (await book("customer", a, 9, 10)).json.booking.id as string;
    const [row] = await sql<{ same: boolean }[]>`
      select hold_expires_at = starts_at as same from bookings where id = ${id}::uuid`;
    expect(row?.same).toBe(true);
  });

  it("تأكيدُ طلبٍ انقضت مهلتُه مرفوضٌ بـHOLD_EXPIRED ويُختَمُ expired ويُحرَّرُ الإشغال", async () => {
    const { a } = await sharedVehicle();
    const id = (await book("customer", a, 9, 10)).json.booking.id as string;
    await lapse(id);
    const confirmed = await command("provider", {
      type: "transition_booking",
      bookingId: id,
      to: "confirmed",
    });
    expect(confirmed).toEqual({ status: 409, json: { ok: false, error: "HOLD_EXPIRED" } });
    expect(await statusOf(id)).toEqual({ status: "expired", claims: 0 });
    // والتكرارُ بعدَ الختمِ الجوابُ نفسُه، ولا إلغاءَ ولا إعادةَ جدولة.
    expect(
      (await command("customer", { type: "transition_booking", bookingId: id, to: "cancelled" }))
        .json.error,
    ).toBe("HOLD_EXPIRED");
    const moved = await command("customer", {
      type: "reschedule_booking",
      bookingId: id,
      startsAt: at(11),
      endsAt: at(12),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(moved.json.error).toBe("HOLD_EXPIRED");
  });

  it("طلبٌ ميّتٌ لا يحجبُ حجزًا جديدًا على الموردِ نفسِه عبرَ عرضٍ آخر", async () => {
    const { a, b } = await sharedVehicle();
    const stale = (await book("customer", a, 9, 10)).json.booking.id as string;
    expect((await book("other", b, 9, 10)).json.error).toBe("RESOURCE_CONFLICT");
    await lapse(stale);
    expect((await book("other", b, 9, 10)).status).toBe(200);
    expect(await statusOf(stale)).toEqual({ status: "expired", claims: 0 });
  });

  it("طلبٌ ميّتٌ لا يحجبُ حجزًا جديدًا على العرضِ نفسِه (قيدُ resource_ref)", async () => {
    const a = await publishedOffering();
    const stale = (await book("customer", a, 9, 10)).json.booking.id as string;
    expect((await book("other", a, 9, 10)).json.error).toBe("BOOKING_OVERLAP");
    await lapse(stale);
    expect((await book("other", a, 9, 10)).status).toBe(200);
    expect((await statusOf(stale)).status).toBe("expired");
  });

  it("طلبٌ ميّتٌ لا يظهرُ مشغولًا في قراءةِ العرضِ قبلَ مرورِ الكانس (على العرضِ نفسِه وعبرَ المورد)", async () => {
    const { a, b } = await sharedVehicle();
    const stale = (await book("customer", a, 9, 10)).json.booking.id as string;
    const slot = { starts_at: at(9), ends_at: at(10) };
    const busyOf = async (offeringId: string) => {
      const read = await as("stranger", "GET", `/v1/move/offerings/${offeringId}`);
      expect(read.status).toBe(200);
      return (read.json.busy as { starts_at: string; ends_at: string }[]).map((x) => ({
        starts_at: new Date(x.starts_at).toISOString(),
        ends_at: new Date(x.ends_at).toISOString(),
      }));
    };
    expect(await busyOf(a)).toContainEqual(slot);
    expect(await busyOf(b)).toContainEqual(slot);
    await lapse(stale);
    // لا كانسَ ولا كتابةَ بعدُ: الطلبُ ما زالَ `requested` بإشغالِه، لكنّ مهلتَه انقضت.
    expect(await statusOf(stale)).toEqual({ status: "requested", claims: 1 });
    expect(await busyOf(a)).not.toContainEqual(slot);
    expect(await busyOf(b)).not.toContainEqual(slot);
  });

  it("المؤكَّدُ لا ينتهي ولا يُختَمُ ولو مضت مهلتُه السابقة", async () => {
    const { a, b } = await sharedVehicle();
    const id = (await book("customer", a, 9, 10)).json.booking.id as string;
    expect(
      (await command("provider", { type: "transition_booking", bookingId: id, to: "confirmed" }))
        .status,
    ).toBe(200);
    await lapse(id);
    const [swept] = await sql<
      { r: { expired_bookings: number } }[]
    >`select expire_booking_holds(5000) as r`;
    expect(swept?.r.expired_bookings).toBeGreaterThanOrEqual(0);
    expect(await statusOf(id)).toEqual({ status: "confirmed", claims: 1 });
    expect((await book("other", b, 9, 10)).json.error).toBe("RESOURCE_CONFLICT");
  });

  it("الكانسُ يختمُ المنقضيَ وحدَه ويُحرِّرُ إشغالَه", async () => {
    const { a } = await sharedVehicle();
    const dead = (await book("customer", a, 9, 10)).json.booking.id as string;
    const alive = (await book("customer", a, 11, 12)).json.booking.id as string;
    await lapse(dead);
    const [swept] = await sql<
      { r: { expired_bookings: number } }[]
    >`select expire_booking_holds(5000) as r`;
    expect(swept?.r.expired_bookings).toBeGreaterThanOrEqual(1);
    expect(await statusOf(dead)).toEqual({ status: "expired", claims: 0 });
    expect(await statusOf(alive)).toEqual({ status: "requested", claims: 1 });
  });

  it("سباقُ تأكيدٍ وكانس: نتيجةٌ واحدةٌ متّسقة، لا مؤكَّدٌ بلا إشغالٍ ولا منتهٍ بإشغال", async () => {
    for (let round = 0; round < 6; round++) {
      const { a } = await sharedVehicle();
      const id = (await book("customer", a, 9, 10)).json.booking.id as string;
      await lapse(id);
      const [confirm] = await Promise.all([
        command("provider", { type: "transition_booking", bookingId: id, to: "confirmed" }),
        sql`select expire_booking_holds(5000)`,
      ]);
      const after = await statusOf(id);
      expect(after).toEqual({ status: "expired", claims: 0 });
      // الانتقالُ والكانسُ يقفلانِ الصفَّ نفسَه: أيُّهما سبقَ فالجوابُ HOLD_EXPIRED.
      expect(confirm).toEqual({ status: 409, json: { ok: false, error: "HOLD_EXPIRED" } });
    }
  });

  it("سباقُ حجزَين على موردٍ يشغلُه طلبٌ ميّت: يفوزُ واحدٌ فقط", async () => {
    for (let round = 0; round < 6; round++) {
      const { a, b } = await sharedVehicle();
      const stale = (await book("customer", a, 9, 10)).json.booking.id as string;
      await lapse(stale);
      const results = await Promise.all([book("other", b, 9, 10), book("stranger", a, 9, 10)]);
      const won = results.filter((r) => r.status === 200).length;
      expect(won).toBe(1);
      // الخاسرُ يُرفَضُ بتعارضٍ صريح (409) لا بخطأِ تخزين: جمودُ أقفالٍ (40P01) كانَ يظهرُ هنا 503.
      const lost = results.find((r) => r.status !== 200);
      expect(lost?.status).toBe(409);
      expect((await statusOf(stale)).status).toBe("expired");
    }
  });
});
