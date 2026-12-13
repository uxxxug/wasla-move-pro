/**
 * الغرض: سوقُ Move عبرَ HTTP على قاعدةٍ حقيقيّة (`WR-89`/`WR-90`): خادمُ البوّابةِ الحقيقيّ، وجلسةٌ
 *   موقَّعةٌ حقيقيّة، وقارئُ الحسابِ الحقيقيّ، ومخزنُ `move_*` الحقيقيّ — لا بديلَ في الطريق.
 *   يُثبِتُ: عزلَ الأطراف (غيرُ الطرفِ ⇒ 404)، والعميلَ يُلغي وحدَه، والمزوّدَ يقبلُ ويُكمِل،
 *   والتقييمَ للعميلِ وحدَه بعدَ الإكمال، وتعارضَ مفتاحِ اللا-تكرارِ بينَ حسابَين، ومنعَ التداخلِ
 *   تحتَ التزامنِ عبرَ HTTP، وإعادةَ الجدولةِ بربطِ الحجزِ الجديد، وأقسامَ التصدير، والمحوَ الذي
 *   يُلغي ويؤرشفُ ويقطعُ الربط.
 * الحالة: اختبار فعلي — يتطلّب `TEST_DATABASE_URL` بقاعدةٍ هُجِّرَت حتى `20261215150100`.
 * ينتمي إلى: tests/integration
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
async function startedAlready(bookingId: string): Promise<void> {
  await sql`update bookings set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'
             where id = ${bookingId}`;
}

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

describeIf("WR-89/WR-90 — سوقُ Move عبرَ HTTP على قاعدةٍ حقيقيّة", () => {
  it("الكتالوجُ مدينةُ الحساب: مجالاتٌ وأنواعٌ مفعَّلةٌ بمواصفاتِها", async () => {
    const res = await as("customer", "GET", "/v1/move/catalog");
    expect(res.status).toBe(200);
    expect(res.json.domains.length).toBeGreaterThan(0);
    const car = res.json.kinds.find((k: { code: string }) => k.code === "car");
    expect(car.attribute_spec.seats.type).toBe("integer");
  });

  it("دورةُ حياةٍ كاملة: إنشاءٌ ← نشرٌ ← استكشافٌ ← حجزٌ ← قبولٌ ← إكمالٌ ← تقييم", async () => {
    const offeringId = await publishedOffering();

    const explore = await as("customer", "GET", "/v1/move/explore?kind=car&limit=50");
    expect(explore.status).toBe(200);
    const listed = explore.json.items.find((i: { id: string }) => i.id === offeringId);
    expect(listed).toBeDefined();
    expect(listed.provider_ref).toBeUndefined();

    const detail = await as("customer", "GET", `/v1/move/offerings/${offeringId}`);
    expect(detail.status).toBe(200);
    expect(detail.json.offering.mine).toBe(false);
    expect(detail.json.availability).toEqual([
      { starts_at: expect.any(String), ends_at: expect.any(String) },
    ]);

    const booked = await book("customer", offeringId, 9, 10);
    expect(booked.status).toBe(200);
    expect(booked.json.created).toBe(true);
    const bookingId = booked.json.booking.id as string;
    expect(booked.json.booking).toMatchObject({
      status: "requested",
      role: "customer",
      offering_id: offeringId,
    });
    expect(booked.json.booking.idempotency_key).toBeUndefined();

    // الفترةُ صارت مشغولةً في التفصيل — وقتٌ فقط، بلا هويّة.
    const busy = await as("stranger", "GET", `/v1/move/offerings/${offeringId}`);
    expect(busy.json.busy).toEqual([
      { starts_at: expect.any(String), ends_at: expect.any(String) },
    ]);

    // العميلُ لا يقبلُ حجزَه، ولا يُقيِّمُ قبلَ الإكمال.
    expect(
      (await command("customer", { type: "transition_booking", bookingId, to: "confirmed" })).json,
    ).toEqual({ ok: false, error: "NOT_ALLOWED" });
    expect((await command("customer", { type: "rate_booking", bookingId, score: 5 })).json).toEqual(
      {
        ok: false,
        error: "BOOKING_NOT_COMPLETED",
      },
    );

    const confirmed = await command("provider", {
      type: "transition_booking",
      bookingId,
      to: "confirmed",
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.booking).toMatchObject({ status: "confirmed", role: "provider" });
    // مراجعةُ PR #61: لا إكمالَ قبلَ بدءِ الوقت — وإلّا فُتِحَت نافذةُ التقييمِ لخدمةٍ لم تقع.
    expect(
      await command("provider", { type: "transition_booking", bookingId, to: "completed" }),
    ).toEqual({ status: 409, json: { ok: false, error: "BOOKING_NOT_STARTED" } });
    await startedAlready(bookingId);
    const completed = await command("provider", {
      type: "transition_booking",
      bookingId,
      to: "completed",
    });
    expect(completed.json.booking.status).toBe("completed");

    // المزوّدُ لا يُقيِّم؛ العميلُ يُقيِّمُ ويُعدِّلُ في النافذة.
    const providerRate = await command("provider", { type: "rate_booking", bookingId, score: 1 });
    expect(providerRate).toEqual({ status: 403, json: { ok: false, error: "NOT_ALLOWED" } });
    const rated = await command("customer", { type: "rate_booking", bookingId, score: 4 });
    expect(rated.status).toBe(200);
    expect(rated.json).toMatchObject({ created: true, changed: true, rating: { score: 4 } });
    expect(rated.json.rating.rater_ref).toBeUndefined();
    const edited = await command("customer", { type: "rate_booking", bookingId, score: 5 });
    expect(edited.json).toMatchObject({
      created: false,
      changed: true,
      rating: { score: 5, edit_count: 1 },
    });

    // الطرفانِ يريانِ الحجزَ بدورَيهما، والتقييمُ معه.
    const mine = await as("customer", "GET", `/v1/move/bookings/${bookingId}`);
    expect(mine.json.booking.role).toBe("customer");
    expect(mine.json.rating.score).toBe(5);
    const theirs = await as("provider", "GET", `/v1/move/bookings/${bookingId}`);
    expect(theirs.json.booking.role).toBe("provider");

    const overview = await as("provider", "GET", "/v1/move/me");
    expect(overview.json.offerings.some((o: { id: string }) => o.id === offeringId)).toBe(true);
    expect(overview.json.incoming.some((b: { id: string }) => b.id === bookingId)).toBe(true);
    const customerView = await as("customer", "GET", "/v1/move/me");
    expect(customerView.json.bookings.some((b: { id: string }) => b.id === bookingId)).toBe(true);
    expect(customerView.json.incoming).toEqual([]);
  });

  it("عزلُ الأطراف: غيرُ الطرفِ يلقى 404 كالمعدومِ في القراءةِ وكلِّ أمر", async () => {
    const offeringId = await publishedOffering();
    const booked = await book("customer", offeringId, 11, 12);
    const bookingId = booked.json.booking.id as string;
    const missing = crypto.randomUUID();

    const probe = await as("stranger", "GET", `/v1/move/bookings/${bookingId}`);
    const absent = await as("stranger", "GET", `/v1/move/bookings/${missing}`);
    expect(probe).toEqual({ status: 404, json: { ok: false, error: "BOOKING_NOT_FOUND" } });
    expect(absent).toEqual(probe);

    for (const to of ["confirmed", "rejected", "cancelled", "completed"]) {
      expect(
        (await command("stranger", { type: "transition_booking", bookingId, to })).status,
      ).toBe(404);
    }
    expect((await command("stranger", { type: "rate_booking", bookingId, score: 1 })).status).toBe(
      404,
    );
    expect(
      (
        await command("stranger", {
          type: "reschedule_booking",
          bookingId,
          startsAt: at(13),
          endsAt: at(14),
          idempotencyKey: crypto.randomUUID(),
        })
      ).status,
    ).toBe(404);
    // عرضُ غيرِه لا يُدارُ: لا نشرَ ولا نافذةَ ولا أرشفة.
    expect(
      (await command("stranger", { type: "set_offering_status", offeringId, to: "archived" })).json,
    ).toEqual({ ok: false, error: "OFFERING_NOT_FOUND" });
    expect(
      (
        await command("stranger", {
          type: "add_availability",
          offeringId,
          startsAt: at(1),
          endsAt: at(2),
        })
      ).status,
    ).toBe(404);
    // والحجزُ باقٍ كما كان.
    const still = await as("customer", "GET", `/v1/move/bookings/${bookingId}`);
    expect(still.json.booking.status).toBe("requested");
  });

  it("العرضُ غيرُ المنشورِ لا يُرى إلّا لمزوّدِه، ولا يحجزُ مزوّدٌ عرضَه", async () => {
    const draft = await command("provider", {
      type: "create_offering",
      kindCode: "car",
      attributes: { seats: 2 },
    });
    const draftId = draft.json.offering.id as string;
    expect((await as("customer", "GET", `/v1/move/offerings/${draftId}`)).status).toBe(404);
    const own = await as("provider", "GET", `/v1/move/offerings/${draftId}`);
    expect(own.json.offering).toMatchObject({ status: "draft", mine: true });

    const offeringId = await publishedOffering();
    expect((await book("provider", offeringId, 9, 10)).json).toEqual({
      ok: false,
      error: "SELF_BOOKING",
    });
  });

  it("مراجعةُ PR #61: عرضٌ بلا مزوّدٍ مربوطٍ لا يُستكشَفُ ولا يُفصَّلُ ولا يُحجَزُ عبرَ الشبكة", async () => {
    const [made] = await sql<{ r: { offering: { id: string } } }[]>`
      select create_service_offering(${cityId}::uuid, 'opaque-unlinked', 'car', '{"seats": 4}'::jsonb) as r`;
    const id = made?.r.offering.id as string;
    await sql`select set_service_offering_status(${id}::uuid, 'opaque-unlinked', 'published')`;
    const explore = await as("customer", "GET", "/v1/move/explore?kind=car&limit=50");
    expect(explore.status).toBe(200);
    expect(explore.json.items.some((i: { id: string }) => i.id === id)).toBe(false);
    expect(explore.json.items.every((i: { city_id?: string }) => i.city_id === undefined)).toBe(
      true,
    );
    expect(await as("customer", "GET", `/v1/move/offerings/${id}`)).toEqual({
      status: 404,
      json: { ok: false, error: "OFFERING_NOT_FOUND" },
    });
    expect(await book("customer", id, 9, 10)).toEqual({
      status: 404,
      json: { ok: false, error: "OFFERING_NOT_FOUND" },
    });
    // والمؤشّرُ على عرضٍ غيرِ مربوطٍ مرفوضٌ كالمجهول.
    expect((await as("customer", "GET", `/v1/move/explore?after=${id}`)).status).toBe(400);
  });

  it("العميلُ يُلغي وحدَه، والمزوّدُ يرفضُ، والانتقالُ غيرُ القانونيِّ 409", async () => {
    const offeringId = await publishedOffering();
    const a = (await book("customer", offeringId, 9, 10)).json.booking.id as string;
    const cancelled = await command("customer", {
      type: "transition_booking",
      bookingId: a,
      to: "cancelled",
    });
    expect(cancelled.json.booking.status).toBe("cancelled");
    expect(
      (await command("provider", { type: "transition_booking", bookingId: a, to: "confirmed" }))
        .json,
    ).toEqual({ ok: false, error: "ILLEGAL_TRANSITION" });

    const b = (await book("customer", offeringId, 9, 10)).json.booking.id as string;
    const rejectedRes = await command("provider", {
      type: "transition_booking",
      bookingId: b,
      to: "rejected",
    });
    expect(rejectedRes.json.booking.status).toBe("rejected");
  });

  it("مفتاحُ اللا-تكرار: إعادةُ الطلبِ نفسِه تُعيدُ الحجزَ نفسَه، ومن حسابٍ آخرَ ⇒ 409 بلا كشف", async () => {
    const offeringId = await publishedOffering();
    const key = crypto.randomUUID();
    const first = await book("customer", offeringId, 14, 15, key);
    const replay = await book("customer", offeringId, 14, 15, key);
    expect(replay.status).toBe(200);
    expect(replay.json.created).toBe(false);
    expect(replay.json.booking.id).toBe(first.json.booking.id);

    const stolen = await book("stranger", offeringId, 14, 15, key);
    expect(stolen).toEqual({ status: 409, json: { ok: false, error: "IDEMPOTENCY_CONFLICT" } });
    const [links] = await sql<{ n: number }[]>`
      select count(*)::int as n from move_booking_customers where booking_id = ${first.json.booking.id}::uuid`;
    expect(links?.n).toBe(1);
  });

  it("منعُ التداخلِ تحتَ التزامنِ عبرَ HTTP: ثمانيةُ حسابات، فترةٌ واحدة ⇒ حجزٌ واحد", async () => {
    const offeringId = await publishedOffering();
    const racers: number[] = [];
    for (let i = 0; i < 8; i++) racers.push((await insertUser()).telegramId);
    const results = await Promise.all(racers.map((who) => book(who, offeringId, 16, 17)));
    const created = results.filter((r) => r.status === 200);
    expect(created.length).toBe(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r).toEqual({ status: 409, json: { ok: false, error: "BOOKING_OVERLAP" } });
    }
    const [active] = await sql<{ n: number; links: number }[]>`
      select count(*)::int as n,
             (select count(*)::int from move_booking_customers c
                join bookings b on b.id = c.booking_id
               where b.offering_id = ${offeringId}::uuid) as links
        from bookings where offering_id = ${offeringId}::uuid and status in ('requested', 'confirmed')`;
    expect(active).toEqual({ n: 1, links: 1 });
  });

  it("إعادةُ الجدولة: للعميلِ وحدَه، والحجزُ الجديدُ مربوطٌ به، والقديمُ مُلغًى", async () => {
    const offeringId = await publishedOffering();
    const bookingId = (await book("customer", offeringId, 9, 10)).json.booking.id as string;
    const move = {
      type: "reschedule_booking",
      bookingId,
      startsAt: at(12),
      endsAt: at(13),
      idempotencyKey: crypto.randomUUID(),
    };
    expect((await command("provider", move)).json).toEqual({ ok: false, error: "NOT_ALLOWED" });
    const moved = await command("customer", move);
    expect(moved.status).toBe(200);
    expect(moved.json.previous.status).toBe("cancelled");
    expect(moved.json.booking).toMatchObject({ status: "requested", rebooked_from: bookingId });
    const fresh = moved.json.booking.id as string;
    expect((await as("customer", "GET", `/v1/move/bookings/${fresh}`)).json.booking.role).toBe(
      "customer",
    );
    expect((await as("provider", "GET", `/v1/move/bookings/${fresh}`)).json.booking.role).toBe(
      "provider",
    );
    expect((await as("stranger", "GET", `/v1/move/bookings/${fresh}`)).status).toBe(404);
    const replay = await command("customer", move);
    expect(replay.json).toMatchObject({ created: false, booking: { id: fresh } });
    // خارجَ نافذةِ التوفّرِ ⇒ 409، والقديمُ باقٍ.
    const outside = await command("customer", {
      ...move,
      bookingId: fresh,
      startsAt: at(20),
      endsAt: at(21),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(outside.json).toEqual({ ok: false, error: "OUTSIDE_AVAILABILITY" });
  });

  it("التصديرُ يحملُ moveOfferings وmoveBookings، والمحوُ يُلغي ويؤرشفُ ويقطعُ الربط", async () => {
    const provider = await insertUser();
    const customer = await insertUser();
    const offeringId = await publishedOffering(provider.telegramId);
    const done = (await book(customer.telegramId, offeringId, 9, 10)).json.booking.id as string;
    await command(provider.telegramId, {
      type: "transition_booking",
      bookingId: done,
      to: "confirmed",
    });
    await startedAlready(done);
    await command(provider.telegramId, {
      type: "transition_booking",
      bookingId: done,
      to: "completed",
    });
    await command(customer.telegramId, { type: "rate_booking", bookingId: done, score: 3 });
    const open = (await book(customer.telegramId, offeringId, 11, 12)).json.booking.id as string;

    const [exported] = await sql<{ r: { sections: Record<string, unknown[]> } }[]>`
      select export_my_data(${customer.telegramId}::bigint) as r`;
    const bookings = exported?.r.sections.moveBookings as {
      status: string;
      rating: number | null;
    }[];
    expect(bookings.map((b) => [b.status, b.rating]).sort()).toEqual([
      ["completed", 3],
      ["requested", null],
    ]);
    expect(exported?.r.sections.moveOfferings).toEqual([]);
    const [providerExport] = await sql<{ r: { sections: Record<string, unknown[]> } }[]>`
      select export_my_data(${provider.telegramId}::bigint) as r`;
    expect(providerExport?.r.sections.moveOfferings).toEqual([
      expect.objectContaining({ kind_code: "car", status: "published", bookings: 2 }),
    ]);

    // محوُ المزوّد: عرضُه يُؤرشَفُ والحجزُ النشطُ عليه يُلغى، فلا يبقى العميلُ معلَّقًا.
    const [erased] = await sql<
      { r: { ok: boolean; receipt: Record<string, Record<string, number>> } }[]
    >`
      select erase_my_account(${provider.telegramId}::bigint) as r`;
    expect(erased?.r.ok).toBe(true);
    expect(erased?.r.receipt.erased?.moveOfferings).toBe(1);
    expect(erased?.r.receipt.anonymized?.moveOfferingsArchived).toBe(1);
    expect(erased?.r.receipt.anonymized?.moveBookingsCancelled).toBe(1);
    const afterProvider = await as(customer.telegramId, "GET", `/v1/move/bookings/${open}`);
    expect(afterProvider.json.booking.status).toBe("cancelled");
    expect((await as(customer.telegramId, "GET", `/v1/move/offerings/${offeringId}`)).status).toBe(
      404,
    );
    expect((await book(customer.telegramId, offeringId, 13, 14)).status).toBe(404);

    // محوُ العميل: يزولُ ربطُه، ويبقى الحجزُ والتقييمُ بلا إنسان.
    const [erasedCustomer] = await sql<
      { r: { ok: boolean; receipt: Record<string, Record<string, number>> } }[]
    >`
      select erase_my_account(${customer.telegramId}::bigint) as r`;
    expect(erasedCustomer?.r.receipt.erased?.moveBookings).toBe(2);
    const [left] = await sql<{ links: number; providerLinks: number; ratings: number }[]>`
      select (select count(*)::int from move_booking_customers where user_id = ${customer.id}::uuid) as links,
             (select count(*)::int from move_offering_providers where user_id = ${provider.id}::uuid)
               as "providerLinks",
             (select count(*)::int from booking_ratings where booking_id = ${done}::uuid) as ratings`;
    expect(left).toEqual({ links: 0, providerLinks: 0, ratings: 1 });
    // والحسابُ الممحوُّ لا جلسةَ له: قارئُ الحسابِ لا يجدُ `telegram_id`.
    expect((await as(customer.telegramId, "GET", "/v1/move/me")).status).toBe(404);
  });

  it("حسابٌ محظورٌ ⇒ 403 قبلَ القاعدة، والدالّةُ نفسُها ترفضُ الممحوَّ والمحظورَ (ACCOUNT_NOT_FOUND)", async () => {
    await sql`update users set is_blocked = true where id = ${ids.other}::uuid`;
    expect((await as("other", "GET", "/v1/move/me")).status).toBe(403);
    const [direct] = await sql<{ r: unknown }[]>`select move_overview(${ids.other}::uuid) as r`;
    expect(direct?.r).toEqual({ ok: false, error: "ACCOUNT_NOT_FOUND" });
    const [unknown] = await sql<
      { r: unknown }[]
    >`select move_catalog(${crypto.randomUUID()}::uuid) as r`;
    expect(unknown?.r).toEqual({ ok: false, error: "ACCOUNT_NOT_FOUND" });
  });

  it("الدوالُّ والجداولُ مُغلقةٌ أمامَ anon وauthenticated", async () => {
    const rows = await sql<{ name: string; anon: boolean; auth: boolean }[]>`
      select p.proname as name,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'move\\_%'`;
    expect(rows.length).toBeGreaterThanOrEqual(15);
    expect(rows.filter((r) => r.anon || r.auth)).toEqual([]);
    const tables = await sql<{ t: string; anon: boolean; rls: boolean }[]>`
      select c.relname as t, has_table_privilege('anon', c.oid, 'select') as anon, c.relrowsecurity as rls
        from pg_class c where c.relname in ('move_offering_providers', 'move_booking_customers')`;
    expect(tables.map((t) => [t.t, t.anon, t.rls]).sort()).toEqual([
      ["move_booking_customers", false, true],
      ["move_offering_providers", false, true],
    ]);
  });
});
