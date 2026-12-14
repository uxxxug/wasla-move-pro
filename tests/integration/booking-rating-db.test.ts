/**
 * الغرض: يُثبِتُ على PostgreSQL حقيقيٍّ تقييمَ الحجزِ (البند `WR-90` · الشريحة 2 ·
 *   `DEC-26`): عقدُ التكافؤِ نفسُه الذي يُشغَّلُ على الذاكرة، وما لا تُنمذِجُه
 *   الذاكرة: النافذةُ تُقرأُ فعلًا من `platform_settings` فتغييرُها مركزيًّا يُغيِّرُ
 *   الحكمَ بلا نشر، وغيابُها يُسقِطُ بلا بديلٍ صامت؛ وتقييمانِ أوّلانِ متزامنانِ
 *   من مقيِّمَينِ لا يُنتِجانِ إلّا صفًّا واحدًا؛ وسجلُّ التدقيقِ للإلحاقِ فقط.
 * الحالة: منفّذ فعلياً — يُشغَّلُ في CI على قاعدةِ PostgreSQL، ويُتخطّى محليًّا
 *   بلا `TEST_DATABASE_URL` (مُسجَّلٌ في `scripts/lib/skip-registry.ts`).
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  createPostgresBookingRatingRepository,
  createPostgresBookingRepository,
} from "../../packages/infrastructure/booking/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { defineBookingRatingContract } from "../support/booking-rating-contract.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
const HOUR_MS = 3_600_000;
/** WR-97: يومٌ قادمٌ دائمًا على رأسِ الساعة — طلبٌ بلغت بدايتُه ينتهي فلا يُؤكَّد، فالتاريخُ الثابتُ قنبلةٌ زمنيّة. */
const DAY_START = Math.ceil((Date.now() + 3 * 86_400_000) / 3_600_000) * 3_600_000;
const at = (hours: number): Date => new Date(DAY_START + hours * HOUR_MS);

let sql: Sql;
let cityId = "";
let windowHours = 0;

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL });
  const city = (await sql<{ id: string }[]>`select id from cities order by code limit 1`)[0];
  if (!city) throw new Error("city missing");
  cityId = city.id;
  const setting = (
    await sql<{ value: number }[]>`
      select (value)::text::int as value from platform_settings
       where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`
  )[0];
  if (!setting) throw new Error("booking_rating_edit_window_hours not seeded");
  windowHours = setting.value;
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

async function completedBooking(): Promise<string> {
  const bookings = createPostgresBookingRepository(sql);
  const ref = `rate-db-${crypto.randomUUID()}`;
  const window = await bookings.addAvailability({
    cityId,
    resourceRef: ref,
    startsAt: at(8),
    endsAt: at(18),
  });
  if (!window.ok) throw new Error(window.error.code);
  const created = await bookings.create({
    cityId,
    resourceRef: ref,
    startsAt: at(9),
    endsAt: at(10),
    idempotencyKey: crypto.randomUUID(),
  });
  if (!created.ok) throw new Error(created.error.code);
  await bookings.transition(created.value.booking.id, "confirmed");
  const done = await bookings.transition(created.value.booking.id, "completed");
  if (!done.ok) throw new Error(done.error.code);
  return created.value.booking.id;
}

describeIf("WR-90 — تقييمُ الحجزِ على قاعدةٍ حقيقيّة", () => {
  it("الإعدادُ المبذورُ هو قرارُ المالكِ 72 ساعةً لكلِّ مدينة وليسَ مؤقّتًا", async () => {
    const rows = await sql<{ cities: number; seeded: number; provisional: number }[]>`
      select (select count(*)::int from cities) as cities,
             count(*)::int as seeded,
             count(*) filter (where is_provisional)::int as provisional
        from platform_settings
       where key = 'booking_rating_edit_window_hours' and value = '72'::jsonb`;
    expect(rows[0]?.seeded).toBe(rows[0]?.cities);
    expect(rows[0]?.provisional).toBe(0);
  });

  defineBookingRatingContract({
    name: "عقد تقييم الحجز: PostgreSQL",
    make: () => ({
      bookings: createPostgresBookingRepository(sql),
      ratings: createPostgresBookingRatingRepository(sql),
    }),
    cityId: () => cityId,
    get windowHours() {
      return windowHours;
    },
    elapse: async (bookingId, hours) => {
      await sql`update bookings
                   set completed_at = completed_at - make_interval(hours => ${hours}::int)
                 where id = ${bookingId}::uuid`;
    },
    validReason: "abusive_content",
  });

  it("تغييرُ النافذةِ مركزيًّا يُغيِّرُ الحكمَ بلا نشر، وغيابُها يُسقِطُ بلا بديل", async () => {
    const id = await completedBooking();
    await sql`update bookings set completed_at = now() - interval '2 hours' where id = ${id}::uuid`;
    await sql
      .begin(async (tx) => {
        await tx`update platform_settings set value = '1'::jsonb
                where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
        const closed = await tx<{ result: { ok: boolean; error?: string } }[]>`
        select rate_booking(${id}::uuid, 'u1', 5) as result`;
        expect(closed[0]?.result).toEqual({ ok: false, error: "RATING_WINDOW_CLOSED" });

        await tx`update platform_settings set value = '3'::jsonb
                where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
        const open = await tx<{ result: { ok: boolean; created?: boolean } }[]>`
        select rate_booking(${id}::uuid, 'u1', 5) as result`;
        expect(open[0]?.result).toMatchObject({ ok: true, created: true });

        await tx`delete from platform_settings
                where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
        let message = "";
        try {
          await tx`savepoint s`;
          await tx`select rate_booking(${id}::uuid, 'u1', 4)`;
        } catch (error) {
          message = String((error as Error).message);
          await tx`rollback to savepoint s`;
        }
        expect(message).toContain("MISSING_SETTING");
        throw new Error("ROLLBACK_ON_PURPOSE");
      })
      .catch((error: unknown) => {
        if (String((error as Error).message) !== "ROLLBACK_ON_PURPOSE") throw error;
      });
    const restored = await sql<{ value: unknown }[]>`
      select value from platform_settings
       where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
    expect(restored[0]?.value).toBe(72);
  });

  it("نافذةٌ كسريّة: الإعدادُ يُقرأُ كما هوَ ولا يُقرَّبُ إلى ساعةٍ صحيحة (P4)", async () => {
    const id = await completedBooking();
    await sql`update bookings set completed_at = now() - interval '40 minutes' where id = ${id}::uuid`;
    await sql
      .begin(async (tx) => {
        // التقريبُ السابقُ (`::integer`) جعلَ 0.5 ساعةً واحدةً فبقيت النافذةُ مفتوحةً بعد 40 دقيقة.
        await tx`update platform_settings set value = '0.5'::jsonb
                where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
        const closed = await tx<{ result: { ok: boolean; error?: string } }[]>`
        select rate_booking(${id}::uuid, 'u1', 5) as result`;
        expect(closed[0]?.result).toEqual({ ok: false, error: "RATING_WINDOW_CLOSED" });

        // والتقريبُ نفسُه جعلَ 0.4 صفرًا فأغلقَها فورًا؛ 0.75 (45 دقيقة) تُبقيها مفتوحة.
        await tx`update platform_settings set value = '0.75'::jsonb
                where city_id = ${cityId}::uuid and key = 'booking_rating_edit_window_hours'`;
        const open = await tx<{ result: { ok: boolean; rating?: unknown } }[]>`
        select rate_booking(${id}::uuid, 'u1', 5) as result`;
        expect(open[0]?.result).toMatchObject({ ok: true, created: true });
        const exact = await tx<{ exact: boolean }[]>`
        select (find_booking_rating(${id}::uuid) -> 'rating' ->> 'edit_closes_at')::timestamptz
                 = b.completed_at + interval '45 minutes' as exact
          from bookings b where b.id = ${id}::uuid`;
        expect(exact[0]?.exact).toBe(true);
        throw new Error("ROLLBACK_ON_PURPOSE");
      })
      .catch((error: unknown) => {
        if (String((error as Error).message) !== "ROLLBACK_ON_PURPOSE") throw error;
      });
  });

  it("تقييمانِ أوّلانِ متزامنانِ من مقيِّمَينِ ⇒ صفٌّ واحدٌ وسطرُ إنشاءٍ واحد", async () => {
    const id = await completedBooking();
    const results = await Promise.all(
      ["u1", "u2", "u3", "u4"].map(async (rater) => {
        const connection = createSql({ connectionString: DATABASE_URL ?? "", max: 1 });
        try {
          return await createPostgresBookingRatingRepository(connection).rate({
            bookingId: id,
            raterRef: rater,
            score: 3,
          });
        } finally {
          await connection.end();
        }
      }),
    );
    expect(results.filter((r) => r.ok && r.value.created).length).toBe(1);
    expect(
      results
        .filter((r) => !r.ok)
        .map((r) => (r.ok ? "" : r.error.code))
        .sort(),
    ).toEqual(["RATING_RATER_MISMATCH", "RATING_RATER_MISMATCH", "RATING_RATER_MISMATCH"]);
    const rows = await sql<{ ratings: number; created: number }[]>`
      select (select count(*)::int from booking_ratings where booking_id = ${id}::uuid) as ratings,
             (select count(*)::int from booking_rating_audit
               where booking_id = ${id}::uuid and action = 'created') as created`;
    expect(rows[0]).toEqual({ ratings: 1, created: 1 });
  });

  it("سجلُّ التدقيقِ للإلحاقِ فقط: التعديلُ والحذفُ والتفريغُ مرفوضة، والإداريُّ بلا سببٍ مرفوض", async () => {
    const ratings = createPostgresBookingRatingRepository(sql);
    const id = await completedBooking();
    const rated = await ratings.rate({ bookingId: id, raterRef: "u1", score: 2 });
    if (!rated.ok) throw new Error(rated.error.code);
    const hidden = await ratings.moderate({
      bookingId: id,
      adminRef: "a1",
      reasonCode: "personal_data",
      hidden: true,
    });
    expect(hidden.ok).toBe(true);

    const audit = await sql<{ action: string; reason_code: string | null; actor_ref: string }[]>`
      select action, reason_code, actor_ref from booking_rating_audit
       where booking_id = ${id}::uuid order by id`;
    expect([...audit]).toEqual([
      { action: "created", reason_code: null, actor_ref: "u1" },
      { action: "admin_hidden", reason_code: "personal_data", actor_ref: "a1" },
    ]);

    for (const attempt of [
      () => sql`update booking_rating_audit set actor_ref = 'x' where booking_id = ${id}::uuid`,
      () => sql`delete from booking_rating_audit where booking_id = ${id}::uuid`,
      () => sql`truncate booking_rating_audit`,
    ]) {
      let message = "";
      try {
        await attempt();
      } catch (error) {
        message = String((error as Error).message);
      }
      expect(message).toContain("BOOKING_RATING_AUDIT_APPEND_ONLY");
    }

    let code = "";
    try {
      await sql`insert into booking_rating_audit (rating_id, booking_id, city_id, action, actor_ref)
                values (${rated.value.rating.id}::uuid, ${id}::uuid, ${cityId}::uuid, 'admin_hidden', 'a1')`;
    } catch (error) {
      code = String((error as { code?: string }).code);
    }
    expect(code).toBe("23514");
  });

  it("الأسبابُ القياسيّةُ لكلِّ مدينة (القاعدة 0.4): سببُ مدينةٍ أخرى مرفوض، والتدقيقُ يحملُ مدينةَ الحجز", async () => {
    // كلُّ مدينةٍ — قائمةً عندَ الهجرةِ أو منشأةً بعدَها — تحملُ الأسبابَ الخمسةَ القياسيّة.
    const standard = [
      "abusive_content",
      "fraud_suspected",
      "legal_request",
      "personal_data",
      "restore_after_review",
    ];
    const missing = await sql<{ n: number }[]>`
      select count(*)::int as n
        from cities c cross join unnest(${standard}::text[]) as s(code)
       where not exists (select 1 from booking_rating_admin_reasons r
                          where r.city_id = c.id and r.code = s.code)`;
    expect(missing[0]?.n).toBe(0);

    // مدينةٌ تُنشأُ بعدَ الهجرةِ تُبذَرُ لحظةَ الإنشاءِ بالمُنبِّه (كـplatform_settings).
    const probeCode = `ZR${crypto.randomUUID().replaceAll("-", "").slice(0, 4).toUpperCase()}`;
    const probe = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${probeCode}, 'مدينة اختبار', 'Probe city', false) returning id`;
    try {
      const probeReasons = await sql<{ code: string }[]>`
        select code from booking_rating_admin_reasons
         where city_id = ${probe[0]?.id ?? ""}::uuid order by code`;
      expect(probeReasons.map((r) => r.code)).toEqual(standard);
    } finally {
      await sql`delete from cities where id = ${probe[0]?.id ?? ""}::uuid`;
    }

    const other = (
      await sql<
        { id: string }[]
      >`select id from cities where id <> ${cityId}::uuid order by code limit 1`
    )[0];
    if (!other) throw new Error("second city missing");
    const foreignCode = `other_city_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    await sql`insert into booking_rating_admin_reasons (city_id, code, label_ar)
              values (${other.id}::uuid, ${foreignCode}, 'سبب مدينة أخرى')`;

    const ratings = createPostgresBookingRatingRepository(sql);
    const id = await completedBooking();
    const rated = await ratings.rate({ bookingId: id, raterRef: "u1", score: 4 });
    if (!rated.ok) throw new Error(rated.error.code);
    const foreign = await ratings.moderate({
      bookingId: id,
      adminRef: "a1",
      reasonCode: foreignCode,
      hidden: true,
    });
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) expect(foreign.error.code).toBe("INVALID_ADMIN_REASON");

    const local = await ratings.moderate({
      bookingId: id,
      adminRef: "a1",
      reasonCode: "legal_request",
      hidden: true,
    });
    expect(local.ok).toBe(true);
    const cities = await sql<{ city_id: string }[]>`
      select distinct city_id::text from booking_rating_audit where booking_id = ${id}::uuid`;
    expect(cities.map((r) => r.city_id)).toEqual([cityId]);

    let code = "";
    try {
      await sql`insert into booking_rating_audit (rating_id, booking_id, city_id, action, actor_ref, reason_code)
                values (${rated.value.rating.id}::uuid, ${id}::uuid, ${cityId}::uuid, 'admin_hidden', 'a1', ${foreignCode})`;
    } catch (error) {
      code = String((error as { code?: string }).code);
    }
    expect(code).toBe("23503");
  });

  it("قيدُ الاتّساق: completed_at لا يوجدُ إلّا للمكتمل", async () => {
    const id = await completedBooking();
    let code = "";
    try {
      await sql`update bookings set completed_at = null where id = ${id}::uuid`;
    } catch (error) {
      code = String((error as { code?: string }).code);
    }
    expect(code).toBe("23514");
  });
});
