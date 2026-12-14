/**
 * WR-96 — الحجزُ على الموردِ الحقيقيّ لا على مرجعِ العرض.
 *
 * عرضانِ يستعملانِ المركبةَ نفسَها لا يُحجَزانِ في وقتٍ متداخل، ومهلةُ التجهيزِ بينَ حجزين
 * تُحترَم، والإلغاءُ يحرّرُ الموردَ، والسباقُ بينَ عرضينِ على موردٍ واحدٍ يفوزُ فيه حجزٌ واحد.
 * يعملُ على قاعدةٍ حقيقيّةٍ مُرحَّلةٍ بالكامل (TEST_DATABASE_URL).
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

describeIf("WR-96 — مواردُ حقيقيّةٌ تمنعُ الحجزَ المزدوجَ عبرَ العروض", () => {
  it("عرضانِ على المركبةِ نفسِها: الحجزُ المتداخلُ الثاني مرفوضٌ بـRESOURCE_CONFLICT", async () => {
    const { a, b } = await sharedVehicle();
    expect((await book("customer", a, 9, 11)).status).toBe(200);
    const second = await book("other", b, 10, 12);
    expect(second).toEqual({ status: 409, json: { ok: false, error: "RESOURCE_CONFLICT" } });
    // متجاورٌ بلا تداخلٍ ولا مهلة ⇒ مقبول.
    expect((await book("other", b, 11, 12)).status).toBe(200);
    // وفي التفصيل يظهرُ إشغالُ الموردِ على العرضِ الآخرِ وقتاً بلا هويّة.
    const detail = await as("stranger", "GET", `/v1/move/offerings/${b}`);
    expect(detail.json.busy.length).toBeGreaterThanOrEqual(2);
    for (const slot of detail.json.busy) {
      expect(Object.keys(slot).sort()).toEqual(["ends_at", "starts_at"]);
    }
  });

  it("مهلةُ التجهيز: حجزٌ يبدأُ قبلَ انقضائها مرفوض، وبعدَها مقبول", async () => {
    const { a, b } = await sharedVehicle(60);
    expect((await book("customer", a, 9, 10)).status).toBe(200);
    expect((await book("other", b, 10, 11)).json).toEqual({
      ok: false,
      error: "RESOURCE_CONFLICT",
    });
    expect((await book("other", b, 11, 12)).status).toBe(200);
  });

  it("الإلغاءُ والرفضُ يحرّرانِ المورد", async () => {
    const { a, b } = await sharedVehicle();
    const first = await book("customer", a, 9, 10);
    const bookingId = first.json.booking.id as string;
    expect((await book("other", b, 9, 10)).json.error).toBe("RESOURCE_CONFLICT");
    const cancelled = await command("customer", {
      type: "transition_booking",
      bookingId,
      to: "cancelled",
    });
    expect(cancelled.status).toBe(200);
    const [claims] = await sql<{ n: number }[]>`
      select count(*)::int as n from move_resource_claims where booking_id = ${bookingId}::uuid`;
    expect(claims?.n).toBe(0);
    expect((await book("other", b, 9, 10)).status).toBe(200);
  });

  it("إعادةُ الجدولةِ تنقلُ الإشغال، ولا تُعادُ إلى وقتٍ يشغلُه عرضٌ آخر", async () => {
    const { a, b } = await sharedVehicle();
    const mine = (await book("customer", a, 9, 10)).json.booking.id as string;
    expect((await book("other", b, 12, 13)).status).toBe(200);
    const blocked = await command("customer", {
      type: "reschedule_booking",
      bookingId: mine,
      startsAt: at(12),
      endsAt: at(13),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(blocked).toEqual({ status: 409, json: { ok: false, error: "RESOURCE_CONFLICT" } });
    // الحجزُ الأصليُّ باقٍ بإشغالِه بعدَ الرفض (التراجعُ ذرّيّ).
    const [kept] = await sql<{ status: string; claims: number }[]>`
      select b.status, (select count(*)::int from move_resource_claims c where c.booking_id = b.id) as claims
        from bookings b where b.id = ${mine}::uuid`;
    expect(kept).toEqual({ status: "requested", claims: 1 });
    const moved = await command("customer", {
      type: "reschedule_booking",
      bookingId: mine,
      startsAt: at(14),
      endsAt: at(15),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(moved.status).toBe(200);
    expect((await book("other", b, 9, 10)).status).toBe(200);
  });

  it("سباقٌ متزامنٌ بينَ عرضينِ على موردٍ واحد: حجزٌ واحدٌ فقط ينجح", async () => {
    const { a, b } = await sharedVehicle();
    const racers = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        book(i % 2 === 0 ? "customer" : "other", i % 2 === 0 ? a : b, 15, 16),
      ),
    );
    const won = racers.filter((r) => r.status === 200);
    expect(won.length).toBe(1);
    for (const lost of racers.filter((r) => r.status !== 200)) {
      expect(lost.status).toBe(409);
      expect(["RESOURCE_CONFLICT", "BOOKING_OVERLAP"]).toContain(lost.json.error);
    }
  });

  it("ربطُ موردٍ بعرضٍ له حجوزٌ مستقبليّةٌ متعارضة مرفوض", async () => {
    const a = await publishedOffering();
    const b = await publishedOffering();
    expect((await book("customer", a, 9, 10)).status).toBe(200);
    expect((await book("other", b, 9, 10)).status).toBe(200);
    const vehicle = (await resource("provider", "vehicle", uniqueRef("plate"))).json.resource
      .id as string;
    expect((await link("provider", a, vehicle)).status).toBe(200);
    expect(await link("provider", b, vehicle)).toEqual({
      status: 409,
      json: { ok: false, error: "RESOURCE_CONFLICT" },
    });
  });

  it("فكُّ الربطِ والتقاعدُ ممنوعانِ ما دامَ للموردِ حجزٌ نشط", async () => {
    const { a, vehicle } = await sharedVehicle();
    const bookingId = (await book("customer", a, 9, 10)).json.booking.id as string;
    expect(
      await command("provider", { type: "unlink_resource", offeringId: a, resourceId: vehicle }),
    ).toEqual({ status: 409, json: { ok: false, error: "RESOURCE_IN_USE" } });
    expect(await command("provider", { type: "retire_resource", resourceId: vehicle })).toEqual({
      status: 409,
      json: { ok: false, error: "RESOURCE_IN_USE" },
    });
    await command("customer", { type: "transition_booking", bookingId, to: "cancelled" });
    expect(
      (await command("provider", { type: "retire_resource", resourceId: vehicle })).json.resource
        .status,
    ).toBe("retired");
    // لا يُربَطُ موردٌ متقاعد.
    const c = await publishedOffering();
    expect((await link("provider", c, vehicle)).json.error).toBe("RESOURCE_RETIRED");
  });

  it("المرجعُ الثابتُ لمالكٍ آخر: RESOURCE_TAKEN، ولا يرى غيرُ المالكِ الموردَ ولا يربطُه", async () => {
    const ref = uniqueRef("plate");
    const mine = await resource("provider", "vehicle", ref);
    expect(mine.status).toBe(200);
    const again = await resource("provider", "vehicle", ref);
    expect(again.json).toMatchObject({ ok: true, created: false });
    expect(await resource("stranger", "vehicle", ref)).toEqual({
      status: 409,
      json: { ok: false, error: "RESOURCE_TAKEN" },
    });
    const strangerOffering = await publishedOffering("stranger");
    expect((await link("stranger", strangerOffering, mine.json.resource.id)).json.error).toBe(
      "RESOURCE_NOT_FOUND",
    );
    const listed = await as("stranger", "GET", "/v1/move/resources");
    expect(listed.json.resources.some((r: { id: string }) => r.id === mine.json.resource.id)).toBe(
      false,
    );
    const own = await as("provider", "GET", "/v1/move/resources");
    expect(own.status).toBe(200);
    expect(own.json.resources.some((r: { id: string }) => r.id === mine.json.resource.id)).toBe(
      true,
    );
  });

  it("الطلبُ الخاطئُ يُرفَضُ قبلَ القاعدة: نوعٌ مجهول، مهلةٌ خارجَ الحدّ، مرجعٌ محجوز", async () => {
    expect((await resource("provider", "spaceship", uniqueRef("x"))).status).toBe(400);
    expect((await resource("provider", "vehicle", uniqueRef("x"), 1441)).status).toBe(400);
    expect((await resource("provider", "vehicle", "erased:abc")).status).toBe(400);
  });

  it("التنزيلُ يحملُ قسمَ moveResources، والمحوُ يتقاعدُ الموردَ ويُغفِلُ مرجعَه ويحذفُ الملكيّة", async () => {
    const owner = await insertUser();
    const ref = uniqueRef("plate");
    const created = await resource(owner.telegramId, "vehicle", ref, 15);
    const resourceId = created.json.resource.id as string;
    const [exported] = await sql<
      { r: { sections: { moveResources: { subject_ref: string }[] } } }[]
    >`
      select export_my_data(${owner.telegramId}::bigint) as r`;
    expect(exported?.r.sections.moveResources.map((m) => m.subject_ref)).toEqual([ref]);
    const [erased] = await sql<{ r: { receipt: { erased: { moveResources: number } } } }[]>`
      select erase_my_account(${owner.telegramId}::bigint) as r`;
    expect(erased?.r.receipt.erased.moveResources).toBe(1);
    const [after] = await sql<{ status: string; subject_ref: string; owners: number }[]>`
      select m.status, m.subject_ref,
             (select count(*)::int from move_resource_owners o where o.resource_id = m.id) as owners
        from move_resources m where m.id = ${resourceId}::uuid`;
    expect(after).toEqual({ status: "retired", subject_ref: `erased:${resourceId}`, owners: 0 });
  });

  it("anon وauthenticated لا يقرآنِ الجداولَ ولا ينفّذانِ الدوال", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const table of [
        "move_resources",
        "move_resource_owners",
        "move_offering_resources",
        "move_resource_claims",
      ]) {
        const [row] = await sql<{ ok: boolean }[]>`
          select has_table_privilege(${role}, ${table}, 'select') as ok`;
        expect(row?.ok).toBe(false);
      }
      for (const fn of [
        "move_register_resource(uuid,text,text,integer)",
        "move_my_resources(uuid)",
        "move_retire_resource(uuid,uuid)",
      ]) {
        const [row] = await sql<{ ok: boolean }[]>`
          select has_function_privilege(${role}, ${fn}, 'execute') as ok`;
        expect(row?.ok).toBe(false);
      }
    }
  });
});
