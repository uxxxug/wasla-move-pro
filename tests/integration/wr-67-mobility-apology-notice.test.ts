/**
 * الغرض: إخطارُ مالكِ الجدولِ باعتذارِ السائقِ الطارئ على قاعدةٍ حقيقيّة (`WR-67` · ADR 0329):
 *   ــ المُطلِّقُ يودِعُ صفًّا واحدًا لليومِ عندَ الانتقالِ إلى `HANDED_OFF_TO_MOVE` (مستقبِلُه المالكُ صراحةً،
 *      وحمولتُه `day_id` وحدَه)، ولا يودِعُ لغيرِه من الانتقالات، ولا يُكرِّرُ لليومِ نفسِه.
 *   ــ الرتبةُ ٢ تحتَ الاستغاثة (١) والسياسةُ `critical`، والقيدُ مُثبَّت.
 *   ــ الالتقاطُ يُغني الحمولةَ حيًّا (المحادثةُ واللغةُ والدورُ والاسمُ وحالُ اليوم)، ويطوي يومًا محذوفًا
 *      أو مالكًا ممحوًّا بلا إرسال. كلُّ التقاطٍ في معاملةٍ تُرجَعُ فلا يُمَسُّ صندوقُ غيرِه.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type MobilityCommand,
  readMobilityOverview,
  runMobilityCommand,
} from "../../packages/application/network/mobility-routine.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createMobilityStore } from "../../packages/infrastructure/network/mobility-adapters.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const CITY_CODE = "wr67c";

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفِّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  amal: 991_670_001,
  khalid: 991_670_002,
  badr: 991_670_003,
  omar: 991_670_004,
} as const;
type Who = keyof typeof TG;

let sql: Sql;
let cityId = "";
let circleId = "";
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;

async function insertUser(telegramId: number, role: string, fullName: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, ${role}, ${fullName}, 'ar')
    returning id
  `;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return row.id;
}

async function codeOf(userId: string): Promise<string> {
  const [row] = await sql<
    { c: string }[]
  >`select wasla_code as c from wasla_identities where user_id = ${userId}`;
  if (row === undefined) throw new Error("لا هويّةَ للمستخدم");
  return row.c;
}

const store = () => createMobilityStore(sql);

async function run(who: Who, command: MobilityCommand["command"], args: Record<string, unknown>) {
  const result = await runMobilityCommand(store(), ids[who], { command, args });
  return result.ok ? result.value : { error: result.error };
}

async function overview(who: Who) {
  const result = await readMobilityOverview(store(), ids[who]);
  if (!result.ok) throw new Error(result.error);
  return result.value as {
    dependents: { dependent_id: string; first_name: string }[];
    routines: Record<string, unknown>[];
    watching: Record<string, unknown>[];
  };
}

function routineArgs(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    circle_id: circleId,
    label: "مدرسة سارة",
    pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
    dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
    weekdays: 127,
    pickup_time: "06:45",
    window_minutes: 30,
    driver_code: codes.khalid,
    passengers: [{ wasla_code: codes.badr }],
    ...extra,
  };
}

async function createRoutine(extra: Record<string, unknown> = {}): Promise<string> {
  const created = await run("amal", "routine.create", routineArgs(extra));
  if (!("routine_id" in created) || typeof created.routine_id !== "string") {
    throw new Error(`تعذّرَ إنشاءُ الجدول: ${JSON.stringify(created)}`);
  }
  return created.routine_id;
}

/** يومُ اليومِ لجدولٍ مُهيّأً بنافذةٍ تبدأُ بعدَ `startInMinutes` وحالةٍ معلومة — بذرٌ لا يمرُّ بالمنتج. */
async function seedToday(routineId: string, startInMinutes: number, state = "CHECKIN_OPEN") {
  await overview("amal");
  const [row] = await sql<{ id: string }[]>`
    update mobility_routine_days
       set window_start = now() + make_interval(mins => ${startInMinutes}),
           window_end = now() + make_interval(mins => ${startInMinutes + 30}),
           state = ${state}, present = null, reason = null, move_order_id = null
     where routine_id = ${routineId} and service_date = (now() at time zone 'Asia/Riyadh')::date
    returning id
  `;
  if (row === undefined) throw new Error("لا يومَ لليوم");
  return row.id;
}

async function cleanup(): Promise<void> {
  if (cityId === "") return;
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from circle_consent_log where city_id = ${cityId}`;
  });
  await sql`delete from notification_outbox where city_id = ${cityId}`;
  await sql`delete from trip_status_viewers where city_id = ${cityId}`;
  await sql`delete from mobility_routine_days where city_id = ${cityId}`;
  await sql`delete from mobility_routine_passengers where city_id = ${cityId}`;
  await sql`delete from mobility_routines where city_id = ${cityId}`;
  await sql`delete from managed_dependents where city_id = ${cityId}`;
  await sql`delete from circle_members where city_id = ${cityId}`;
  await sql`delete from circles where city_id = ${cityId}`;
  await sql`delete from network_relationships where city_id = ${cityId}`;
  const rows = await sql<{ id: string }[]>`select id from users where city_id = ${cityId}`;
  for (const { id } of rows) {
    await sql`delete from user_consents where user_id = ${id}`;
    await sql`delete from audit_log where actor_user_id = ${id}`;
    await sql`delete from drivers where user_id = ${id}`;
    await sql`delete from riders where user_id = ${id}`;
    await sql`delete from wasla_identities where user_id = ${id}`;
    await sql`delete from users where id = ${id}`;
  }
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

async function addMember(who: Who) {
  await sql`
    insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
    values (${circleId}, ${ids[who]}, ${cityId}, 'active', now())
    on conflict (circle_id, member_user_id) do update set status = 'active', joined_at = now(), expires_at = null
  `;
}

/** يُنهي كلَّ جدولٍ قائمٍ للمالك — بذرٌ لا يمرُّ بالمنتج. */
async function endAllRoutines() {
  await sql`update mobility_routines set status = 'ended', ended_reason = 'OWNER' where owner_user_id = ${ids.amal} and status <> 'ended'`;
}

async function apologyRows(dayId: string) {
  return sql<
    {
      recipient_user_id: string | null;
      payload: Record<string, unknown>;
      status: string;
      dedup_key: string;
      priority: number;
    }[]
  >`
    select recipient_user_id, payload, status, dedup_key, notification_kind_priority(kind)::int as priority
      from notification_outbox
     where kind = 'mobility_driver_apology' and payload->>'day_id' = ${dayId}
  `;
}

type Claim = {
  readonly ok: boolean;
  readonly delivery?: { readonly kind: string; readonly payload: Record<string, unknown> } | null;
  readonly undeliverable?: string;
  readonly reason?: string;
};

class Rollback extends Error {}

/**
 * التقاطُ صفِّ هذا اليومِ وحدَه في معاملةٍ تُرجَع: يُؤجَّلُ كلُّ صفٍّ معلَّقٍ آخرَ داخلَ المعاملةِ ثمَّ
 * تُنادى الدالّةُ الحقيقيّة. `before` يُنفَّذُ أوّلًا داخلَ المعاملةِ نفسِها (محوٌ أو حذفٌ مؤقّت).
 */
async function claimInRollback(
  dayId: string,
  before?: (tx: Sql) => Promise<unknown>,
): Promise<{ claim: Claim; status: string | null }> {
  let captured: { claim: Claim; status: string | null } | null = null;
  try {
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      await t`
        update notification_outbox set next_attempt_at = now() + interval '1 day'
         where status = 'pending'
           and not (kind = 'mobility_driver_apology' and payload->>'day_id' = ${dayId})
      `;
      if (before !== undefined) await before(t);
      const [row] = await t<{ c: Claim }[]>`select claim_notification_delivery() as c`;
      const [after] = await t<{ status: string }[]>`
        select status from notification_outbox
         where kind = 'mobility_driver_apology' and payload->>'day_id' = ${dayId}
      `;
      captured = { claim: row?.c as Claim, status: after?.status ?? null };
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  if (captured === null) throw new Error("لم يُلتقَط شيء");
  return captured;
}

async function apologizedDay(): Promise<{ routineId: string; dayId: string }> {
  await endAllRoutines();
  const routineId = await createRoutine({ pickup_time: "19:00" });
  const dayId = await seedToday(routineId, 20, "CHECKIN_OPEN");
  await sql`update mobility_routine_days set present = true where id = ${dayId}`;
  expect(await run("khalid", "day.apologize", { day_id: dayId, reason: "عطلٌ في السيارة" })).toEqual(
    { ok: true },
  );
  return { routineId, dayId };
}

describeIf("إخطارُ المالكِ باعتذارِ السائق على قاعدةٍ حقيقيّة (WR-67)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${CITY_CODE}, 'مدينة اختبار WR-67', 'WR-67 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    await cleanup();
    ids.amal = await insertUser(TG.amal, "rider", "أمل السالم");
    ids.khalid = await insertUser(TG.khalid, "driver", "خالد العتيبي");
    ids.badr = await insertUser(TG.badr, "rider", "بدر");
    ids.omar = await insertUser(TG.omar, "driver", "عمر");
    for (const who of Object.keys(TG) as Who[]) codes[who] = await codeOf(ids[who]);
    const [circle] = await sql<{ id: string }[]>`
      insert into circles (owner_user_id, city_id, name) values (${ids.amal}, ${cityId}, 'العائلة')
      returning id
    `;
    circleId = circle?.id ?? "";
    for (const who of ["khalid", "badr"] as Who[]) await addMember(who);
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = ${CITY_CODE}`;
    await sql.end();
  });

  it("الاعتذارُ يودِعُ صفًّا واحدًا للمالكِ بحمولةٍ لا نصَّ شخصيًّا فيها، ورتبتُه تحتَ الاستغاثة", async () => {
    const { dayId } = await apologizedDay();
    const rows = await apologyRows(dayId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.recipient_user_id).toBe(ids.amal);
    expect(rows[0]?.payload).toEqual({ day_id: dayId });
    expect(rows[0]?.status).toBe("pending");
    expect(rows[0]?.dedup_key).toBe(`mobility_apology:${dayId}`);
    expect(rows[0]?.priority).toBe(2);
    const [sos] = await sql<{ p: number }[]>`
      select notification_kind_priority('safety_incident')::int as p
    `;
    expect(sos?.p).toBe(1);
  });

  it("لا تكرارَ لليومِ نفسِه ولو عادَ إلى التسليمِ مرّةً أخرى", async () => {
    const { dayId } = await apologizedDay();
    await sql`update mobility_routine_days set state = 'DRIVER_CONFIRMED' where id = ${dayId}`;
    await sql`update mobility_routine_days set state = 'HANDED_OFF_TO_MOVE' where id = ${dayId}`;
    expect(await apologyRows(dayId)).toHaveLength(1);
  });

  it("الانتقالاتُ الأخرى (التأكيدُ والإكمالُ والإلغاء) لا تودِعُ شيئًا", async () => {
    await endAllRoutines();
    const routineId = await createRoutine({ pickup_time: "19:00" });
    const dayId = await seedToday(routineId, 20, "CHECKIN_OPEN");
    await sql`update mobility_routine_days set present = true where id = ${dayId}`;
    expect(await run("khalid", "day.confirm", { day_id: dayId })).toEqual({ ok: true });
    expect(await run("khalid", "day.complete", { day_id: dayId })).toEqual({ ok: true });
    const other = await seedToday(routineId, 20, "SCHEDULED");
    expect(await run("amal", "day.cancel", { day_id: other, reason: "إجازة" })).toEqual({
      ok: true,
    });
    expect(await apologyRows(dayId)).toHaveLength(0);
    expect(await apologyRows(other)).toHaveLength(0);
  });

  it("السياسةُ `critical` للمدينة، والقيدُ مُثبَّتٌ ويرفضُ نوعًا مجهولًا", async () => {
    // كلُّ مدينةٍ قائمةٍ وقتَ الهجرةِ بُذِرَت `critical`؛ ومدينةُ الاختبارِ الحديثةُ بلا صفٍّ فتقعُ على
    // الافتراضِ نفسِه (`critical`) — والتقاطُها يُرسَلُ فعلًا في الحالةِ التالية.
    const [seeded] = await sql<{ missing: number; other: number }[]>`
      select count(*) filter (where p.city_id is null)::int as missing,
             count(*) filter (where p.channel is distinct from 'critical' and p.city_id is not null)::int as other
        from cities c
        left join notification_kind_policy p on p.city_id = c.id and p.kind = 'mobility_driver_apology'
       where c.id <> ${cityId}
    `;
    expect(seeded).toEqual({ missing: 0, other: 0 });
    const [constraint] = await sql<{ validated: boolean }[]>`
      select convalidated as validated from pg_constraint
       where conrelid = 'notification_outbox'::regclass and conname = 'notification_outbox_kind_check'
    `;
    expect(constraint?.validated).toBe(true);
    let rejected = false;
    try {
      await sql`
        insert into notification_outbox (city_id, kind, dedup_key, payload)
        values (${cityId}, 'mobility_driver_unknown', ${`wr67:${Date.now()}`}, '{}'::jsonb)
      `;
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  it("الالتقاطُ يُغني الحمولةَ حيًّا: محادثةُ المالكِ ولغتُه ودورُه واسمُ الجدولِ وحالُ اليوم", async () => {
    const { dayId } = await apologizedDay();
    const { claim } = await claimInRollback(dayId);
    expect(claim.ok).toBe(true);
    expect(claim.delivery?.kind).toBe("mobility_driver_apology");
    expect(claim.delivery?.payload).toMatchObject({
      day_id: dayId,
      chat_id: String(TG.amal),
      language: "ar",
      recipient_role: "rider",
      label: "مدرسة سارة",
      day_state: "HANDED_OFF_TO_MOVE",
    });
  });

  it("يومٌ أكملَه المالكُ قبلَ الإرسال ⇒ الحالُ الحيُّ يصلُ والمعالجُ يطويه", async () => {
    const { dayId } = await apologizedDay();
    expect(await run("amal", "day.complete", { day_id: dayId })).toEqual({ ok: true });
    const { claim } = await claimInRollback(dayId);
    expect(claim.delivery?.payload).toMatchObject({ day_state: "COMPLETED" });
  });

  it("يومٌ محذوفٌ أو مالكٌ ممحوٌّ ⇒ لا محادثة ⇒ يُطوى بلا إرسال", async () => {
    const { dayId } = await apologizedDay();
    const gone = await claimInRollback(
      dayId,
      (tx) => tx`delete from mobility_routine_days where id = ${dayId}`,
    );
    expect(gone.claim.delivery ?? null).toBeNull();
    expect(gone.status).toBe("undeliverable");
    const erased = await claimInRollback(
      dayId,
      (tx) =>
        tx`update users set erased_at = now(), telegram_id = null, full_name = null, phone = null where id = ${ids.amal}`,
    );
    expect(erased.claim.delivery ?? null).toBeNull();
    expect(erased.status).toBe("undeliverable");
    // المعاملتانِ رُجِعتا: الصفُّ ما زالَ معلَّقًا واليومُ قائمًا.
    expect((await apologyRows(dayId))[0]?.status).toBe("pending");
  });
});
