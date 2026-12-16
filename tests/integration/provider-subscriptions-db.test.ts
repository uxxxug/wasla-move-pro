/**
 * الغرض: يثبتُ على PostgreSQL حقيقيٍّ نموذجَ اشتراكاتِ مقدّمي الخدمةِ لكلِّ الفئات (`WR-91`):
 *   الخطّةُ تولدُ مسودّةً غيرَ مفعّلةٍ وبلا سعر، ولا تُفعَّلُ قبلَ اعتمادٍ مكتملٍ بمرجعِ مالك؛
 *   ودورةُ الحياة (دفعٌ، فشلٌ وإعادةُ محاولة، تجربة، تجديد، إمهال، إيقافٌ واستئناف، إلغاء)؛
 *   وحدودُ الاستخدامِ تحتَ التزامن؛ واشتراكٌ حيٌّ واحدٌ تحتَ السباق؛ ولا-تكرارُ الدفعِ والبدء؛
 *   وخطّافُ دفترِ `move_pro`؛ وسجلُّ الإلحاق؛ وتوافقُ اشتراكِ السائقِ القائم؛ ومنعُ الأدوارِ العامّة.
 * الحالة: منفّذ فعلياً — يُشغَّلُ في CI على قاعدةِ PostgreSQL، ويُتخطّى محليًّا
 *   بلا `TEST_DATABASE_URL` (مُسجَّلٌ في `scripts/lib/skip-registry.ts`).
 * ينتمي إلى: tests/integration
 *
 * ## لا أسعار
 *   كلُّ قيمةٍ تجاريّةٍ هنا قيمةُ اختبار: العملةُ `XTS` (رمزُ ISO 4217 المحجوزُ للاختبار)
 *   والمبلغُ وحدةٌ صغرى واحدة. لا شيءَ منها يصلُ إلى الشيفرةِ أو الإنتاج.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const T0 = Date.UTC(2026, 11, 20, 8, 0, 0);
const at = (hours: number): Date => new Date(T0 + hours * HOUR_MS);

type Json = Record<string, unknown> & { ok: boolean; error?: string };

let sql: Sql;
let cityId = "";
const tag = crypto.randomUUID().slice(0, 8);
let seq = 0;
const code = (label: string): string => `t${tag}_${label}_${++seq}`;
const provider = (label: string): string => `provider:${label}-${crypto.randomUUID()}`;

function requiredUrl(): string {
  if (DATABASE_URL === undefined) throw new Error("TEST_DATABASE_URL missing");
  return DATABASE_URL;
}

async function call(query: Promise<{ r: Json }[]>): Promise<Json> {
  const rows = await query;
  const row = rows[0];
  if (row === undefined) throw new Error("no row");
  return row.r;
}

function sub(result: Json): Record<string, unknown> {
  return result.subscription as Record<string, unknown>;
}

async function definePlan(
  providerType: string,
  options: { entitlements?: object; limits?: object; interval?: string } = {},
): Promise<string> {
  const result = await call(sql<{ r: Json }[]>`
    select define_provider_plan(${cityId}::uuid, ${code("plan")}, ${providerType}, 'خطة اختبار',
      ${options.interval ?? "month"}, 1,
      ${sql.json((options.entitlements ?? { list_offerings: true }) as never)}::jsonb,
      ${sql.json((options.limits ?? { bookings: 5 }) as never)}::jsonb, 'test-operator') as r`);
  expect(result.ok).toBe(true);
  return (result.plan as { id: string }).id;
}

async function approve(
  planId: string,
  terms: { trialDays?: number; graceHours?: number; retries?: number; price?: number } = {},
): Promise<Json> {
  return call(sql<{ r: Json }[]>`
    select approve_provider_plan(${planId}::uuid, ${terms.price ?? 1}, 'XTS', ${terms.trialDays ?? 0},
      ${terms.graceHours ?? 24}, ${terms.retries ?? 2}, 6, null, 'owner-decision-test', 'owner') as r`);
}

async function livePlan(
  providerType: string,
  terms: Parameters<typeof approve>[1] = {},
  options: Parameters<typeof definePlan>[1] = {},
): Promise<string> {
  const planId = await definePlan(providerType, options);
  expect((await approve(planId, terms)).ok).toBe(true);
  const activated = await call(
    sql<{ r: Json }[]>`select set_provider_plan_active(${planId}::uuid, true, 'owner') as r`,
  );
  expect(activated.ok).toBe(true);
  return planId;
}

async function start(planId: string, providerRef: string, now: Date, key?: string): Promise<Json> {
  return call(sql<{ r: Json }[]>`
    select start_provider_subscription(${cityId}::uuid, ${providerRef}, ${planId}::uuid,
      ${key ?? crypto.randomUUID()}, ${now}) as r`);
}

async function pay(subscriptionId: string, ref: string, ok: boolean, now: Date): Promise<Json> {
  return call(sql<{ r: Json }[]>`
    select record_provider_subscription_payment(${subscriptionId}::uuid, ${ref}, ${ok}, ${now}) as r`);
}

async function change(subscriptionId: string, providerRef: string, action: string, now: Date) {
  return call(sql<{ r: Json }[]>`
    select change_provider_subscription(${subscriptionId}::uuid, ${providerRef}, ${action}, ${now}) as r`);
}

async function status(subscriptionId: string): Promise<string> {
  const rows = await sql<{ status: string }[]>`
    select status from provider_subscriptions where id = ${subscriptionId}::uuid`;
  return rows[0]?.status ?? "missing";
}

/** دورةُ الزمنِ مقصورةٌ على اشتراكِ الاختبار: يُقفَلُ غيرُه مؤقّتًا فلا تمسُّه (`skip locked`). */
async function cycle(now: Date): Promise<void> {
  const result = await call(
    sql<{ r: Json }[]>`select run_provider_subscription_cycle(${now}, 1000) as r`,
  );
  expect(result.ok).toBe(true);
}

async function activeSubscription(planId: string, providerRef: string, now: Date): Promise<string> {
  const started = await start(planId, providerRef, now);
  expect(started.ok).toBe(true);
  const id = sub(started).id as string;
  expect((await pay(id, `pay-${crypto.randomUUID()}`, true, now)).ok).toBe(true);
  return id;
}

/** يُشغِّلُ الاستعلامَ ويُعيدُ رسالةَ رفضِه، أو `null` إن نجح (الاستعلامُ كسولٌ — ADR 0122). */
async function refusal(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return String((error as Error).message);
  }
}

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL, max: 4 });
  const city = (await sql<{ id: string }[]>`select id from cities order by code limit 1`)[0];
  if (!city) throw new Error("city missing");
  cityId = city.id;
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

describeIf("WR-91 — اشتراكاتُ مقدّمي الخدمةِ على قاعدةٍ حقيقيّة", () => {
  it("تُزرَعُ فئاتُ المزوّدين الستُّ لكلِّ مدينة، ولمدينةٍ جديدةٍ بالمشغِّل، ولا تُزرَعُ خطّةٌ واحدة", async () => {
    const counts = await sql<{ cities: number; typed: number; seeded_plans: number }[]>`
      select (select count(*)::int from cities) as cities,
             (select count(distinct city_id)::int from provider_types) as typed,
             (select count(*)::int from provider_subscription_plans where code not like 't%') as seeded_plans`;
    expect(counts[0]?.typed).toBe(counts[0]?.cities);
    expect(counts[0]?.seeded_plans).toBe(0);
    const types = await sql<{ code: string }[]>`
      select code from provider_types where city_id = ${cityId}::uuid order by code`;
    expect(types.map((t) => t.code)).toEqual([
      "business_provider",
      "delivery_courier",
      "equipment_owner",
      "field_service_provider",
      "transport_driver",
      "vehicle_owner",
    ]);
    const probeCode = `zz${tag}`;
    const probe = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${probeCode}, 'مدينة اختبار', 'Probe', false) returning id`;
    const probeId = probe[0]?.id ?? "";
    try {
      const seeded = await sql<{ n: number }[]>`
        select count(*)::int as n from provider_types where city_id = ${probeId}::uuid`;
      expect(seeded[0]?.n).toBe(6);
    } finally {
      await sql`delete from cities where id = ${probeId}::uuid`;
    }
  });

  it("الخطّةُ تولدُ مسودّةً غيرَ مفعّلةٍ وكلُّ قيمِها التجاريّةِ فارغة، ولا تُفعَّلُ ولا يُشترَكُ فيها قبلَ الاعتماد", async () => {
    const planId = await definePlan("vehicle_owner");
    const rows = await sql<Record<string, unknown>[]>`
      select status, is_active, price_minor, currency, trial_days, grace_hours,
             max_payment_retries, retry_interval_hours, approval_ref
        from provider_subscription_plans where id = ${planId}::uuid`;
    expect(rows[0]).toEqual({
      status: "draft",
      is_active: false,
      price_minor: null,
      currency: null,
      trial_days: null,
      grace_hours: null,
      max_payment_retries: null,
      retry_interval_hours: null,
      approval_ref: null,
    });
    const activate = await call(
      sql<{ r: Json }[]>`select set_provider_plan_active(${planId}::uuid, true, 'owner') as r`,
    );
    expect(activate.error).toBe("PLAN_NOT_APPROVED");
    expect((await start(planId, provider("draft"), at(0))).error).toBe("PLAN_NOT_AVAILABLE");
    // الاعتمادُ بشروطٍ ناقصةٍ أو بلا مرجعِ موافقةٍ مرفوض.
    const incomplete = await call(sql<{ r: Json }[]>`
      select approve_provider_plan(${planId}::uuid, null, 'XTS', 0, 24, 2, 6, null, 'ref', 'owner') as r`);
    expect(incomplete.error).toBe("PLAN_TERMS_INCOMPLETE");
    const noRef = await call(sql<{ r: Json }[]>`
      select approve_provider_plan(${planId}::uuid, 1, 'XTS', 0, 24, 2, 6, null, '  ', 'owner') as r`);
    expect(noRef.error).toBe("PLAN_TERMS_INCOMPLETE");
    // والقيدُ يمنعُ الالتفافَ بكتابةٍ مباشرة.
    expect(
      await refusal(
        () =>
          sql`update provider_subscription_plans set is_active = true where id = ${planId}::uuid`,
      ),
    ).not.toBeNull();
    expect(
      await refusal(
        () =>
          sql`update provider_subscription_plans set status = 'approved' where id = ${planId}::uuid`,
      ),
    ).not.toBeNull();
    // المعتمَدُ غيرُ مفعَّلٍ حتّى يُفعَّلَ صراحةً.
    expect((await approve(planId)).ok).toBe(true);
    expect((await start(planId, provider("approved"), at(0))).error).toBe("PLAN_NOT_AVAILABLE");
  });

  it("شروطُ الامتيازاتِ والحدودِ لغةٌ مغلقة: الحدُّ عددٌ صحيحٌ غيرُ سالبٍ أو null، والامتيازُ true", async () => {
    for (const [entitlements, limits] of [
      [{ list_offerings: "yes" }, {}],
      [{}, { bookings: -1 }],
      [{}, { bookings: 1.5 }],
      [{ "Bad Key": true }, {}],
    ] as const) {
      const result = await call(sql<{ r: Json }[]>`
        select define_provider_plan(${cityId}::uuid, ${code("bad")}, 'vehicle_owner', 'x', 'month', 1,
          ${sql.json(entitlements as never)}::jsonb, ${sql.json(limits as never)}::jsonb, 'op') as r`);
      expect(result.error).toBe("INVALID_PLAN_TERMS");
    }
    const unknownType = await call(sql<{ r: Json }[]>`
      select define_provider_plan(${cityId}::uuid, ${code("bad")}, 'no_such_type', 'x', 'month', 1,
        '{}'::jsonb, '{}'::jsonb, 'op') as r`);
    expect(unknownType.ok).toBe(false);
  });

  it("دفعٌ ناجحٌ يفعّلُ ويكتبُ قيدًا مقصودًا واحدًا لدفترِ move_pro، والـwebhook المكرَّرُ لا يكرِّرُه", async () => {
    const planId = await livePlan("field_service_provider");
    const ref = provider("pay");
    const started = await start(planId, ref, at(0));
    expect(sub(started).status).toBe("pending_payment");
    const id = sub(started).id as string;
    const pending = await sql<{ e: boolean }[]>`
      select provider_subscription_entitled(${cityId}::uuid, ${ref}, 'field_service_provider', null, ${at(0)}) as e`;
    expect(pending[0]?.e).toBe(false);
    const paid = await pay(id, "pay-1", true, at(1));
    expect(sub(paid).status).toBe("active");
    const replay = await pay(id, "pay-1", true, at(1));
    expect(replay.replayed).toBe(true);
    const intents = await sql<Record<string, unknown>[]>`
      select book, kind, amount_minor::int as amount_minor, currency, status
        from provider_subscription_ledger_intents where subscription_id = ${id}::uuid`;
    expect([...intents]).toEqual([
      {
        book: "move_pro",
        kind: "subscription_charge",
        amount_minor: 1,
        currency: "XTS",
        status: "pending",
      },
    ]);
    const entitled = await sql<{ e: boolean; x: boolean }[]>`
      select provider_subscription_entitled(${cityId}::uuid, ${ref}, 'field_service_provider', 'list_offerings', ${at(2)}) as e,
             provider_subscription_entitled(${cityId}::uuid, ${ref}, 'field_service_provider', 'not_granted', ${at(2)}) as x`;
    expect(entitled[0]).toEqual({ e: true, x: false });
  });

  it("فشلُ الدفعِ يُعِدُّ إعادةَ محاولة، واستنفادُ المحاولاتِ يُنهي الاشتراك", async () => {
    const planId = await livePlan("equipment_owner", { retries: 2 });
    const id = sub(await start(planId, provider("fail"), at(0))).id as string;
    const first = await pay(id, "f-1", false, at(0));
    expect(sub(first).status).toBe("past_due");
    expect(sub(first).payment_attempts).toBe(1);
    expect(new Date(sub(first).next_retry_at as string).getTime()).toBe(at(6).getTime());
    expect(sub(await pay(id, "f-2", false, at(6))).status).toBe("past_due");
    expect(sub(await pay(id, "f-3", false, at(12))).status).toBe("expired");
    expect((await pay(id, "f-4", true, at(13))).error).toBe("PAYMENT_NOT_EXPECTED");
    const intents = await sql<{ n: number }[]>`
      select count(*)::int as n from provider_subscription_ledger_intents where subscription_id = ${id}::uuid`;
    expect(intents[0]?.n).toBe(0);
  });

  it("الدورة: التجربةُ تنتهي إلى انتظارِ الدفع، والفعّالُ يتأخّرُ ثمّ يُجدَّدُ من نهايةِ دورتِه، أو ينتهي بعدَ الإمهال", async () => {
    const trialPlan = await livePlan("delivery_courier", { trialDays: 3 });
    const trialRef = provider("trial");
    const trial = await start(trialPlan, trialRef, at(0));
    expect(sub(trial).status).toBe("trialing");
    const trialId = sub(trial).id as string;
    await cycle(at(3 * 24 + 1));
    expect(await status(trialId)).toBe("pending_payment");

    const planId = await livePlan("transport_driver", { graceHours: 24 });
    const renewRef = provider("renew");
    const renewId = await activeSubscription(planId, renewRef, at(0));
    const before = await sql<{ end: Date }[]>`
      select current_period_end as end from provider_subscriptions where id = ${renewId}::uuid`;
    const periodEnd = before[0]?.end ?? new Date(0);
    const afterEnd = new Date(periodEnd.getTime() + HOUR_MS);
    await cycle(afterEnd);
    expect(await status(renewId)).toBe("past_due");
    // داخلَ الإمهالِ يبقى مستحِقًّا (الإمهالُ قيمةٌ يعتمدُها المالك؛ صفرٌ يطابقُ افتراضَ CORE).
    const inGrace = await sql<{ e: boolean }[]>`
      select provider_subscription_entitled(${cityId}::uuid, ${renewRef}, 'transport_driver', null, ${afterEnd}) as e`;
    expect(inGrace[0]?.e).toBe(true);
    const renewed = await pay(
      renewId,
      "renew-1",
      true,
      new Date(periodEnd.getTime() + 2 * HOUR_MS),
    );
    expect(sub(renewed).status).toBe("active");
    expect(new Date(sub(renewed).current_period_start as string).getTime()).toBe(
      periodEnd.getTime(),
    );

    const lapseId = await activeSubscription(planId, provider("lapse"), at(0));
    const lapseEnd =
      (
        await sql<{ end: Date }[]>`
      select current_period_end as end from provider_subscriptions where id = ${lapseId}::uuid`
      )[0]?.end ?? new Date(0);
    await cycle(new Date(lapseEnd.getTime() + HOUR_MS));
    expect(await status(lapseId)).toBe("past_due");
    await cycle(new Date(lapseEnd.getTime() + 25 * HOUR_MS));
    expect(await status(lapseId)).toBe("expired");
  });

  it("الإلغاءُ عندَ نهايةِ الدورةِ يحفظُ الاستحقاقَ حتّى نهايتِها، والإيقافُ يحفظُ الباقي", async () => {
    const planId = await livePlan("business_provider");
    const ref = provider("cancel");
    const id = await activeSubscription(planId, ref, at(0));
    expect((await change(id, "provider:someone-else", "cancel_at_period_end", at(1))).error).toBe(
      "SUBSCRIPTION_NOT_FOUND",
    );
    expect((await change(id, ref, "cancel_at_period_end", at(1))).ok).toBe(true);
    expect(await status(id)).toBe("active");
    const end =
      (
        await sql<{ end: Date }[]>`
      select current_period_end as end from provider_subscriptions where id = ${id}::uuid`
      )[0]?.end ?? new Date(0);
    await cycle(new Date(end.getTime() + 1));
    expect(await status(id)).toBe("cancelled");

    const pref = provider("pause");
    const pid = await activeSubscription(planId, pref, at(0));
    const pend =
      (
        await sql<{ end: Date }[]>`
      select current_period_end as end from provider_subscriptions where id = ${pid}::uuid`
      )[0]?.end ?? new Date(0);
    const remaining = pend.getTime() - at(10).getTime();
    expect(sub(await change(pid, pref, "pause", at(10))).status).toBe("paused");
    const paused = await sql<{ e: boolean }[]>`
      select provider_subscription_entitled(${cityId}::uuid, ${pref}, 'business_provider', null, ${at(11)}) as e`;
    expect(paused[0]?.e).toBe(false);
    const resumeAt = new Date(at(10).getTime() + 40 * DAY_MS);
    const resumed = await change(pid, pref, "resume", resumeAt);
    expect(sub(resumed).status).toBe("active");
    expect(new Date(sub(resumed).current_period_end as string).getTime()).toBe(
      resumeAt.getTime() + remaining,
    );
    expect((await change(pid, pref, "cancel_now", resumeAt)).ok).toBe(true);
    expect((await change(pid, pref, "resume", resumeAt)).error).toBe("ILLEGAL_TRANSITION");
  });

  it("حدُّ الاستخدامِ لا يُتجاوزُ تحتَ التزامن، و null ممنوحٌ بلا عدّاد، و 0 لا شيء", async () => {
    const planId = await livePlan(
      "vehicle_owner",
      {},
      { limits: { bookings: 5, views: null, boosts: 0 } },
    );
    const id = await activeSubscription(planId, provider("usage"), at(0));
    const attempts = Array.from({ length: 20 }, async () => {
      const connection = createSql({ connectionString: requiredUrl(), max: 1 });
      try {
        const rows = await connection<{ r: Json }[]>`
          select consume_provider_usage(${id}::uuid, 'bookings', 1, ${at(1)}) as r`;
        return rows[0]?.r;
      } finally {
        await connection.end();
      }
    });
    const results = await Promise.all(attempts);
    expect(results.filter((r) => r?.ok).length).toBe(5);
    expect(results.filter((r) => r?.error === "USAGE_LIMIT_EXCEEDED").length).toBe(15);
    const used = await sql<{ used: number }[]>`
      select used::int from provider_subscription_usage where subscription_id = ${id}::uuid and metric = 'bookings'`;
    expect(used[0]?.used).toBe(5);
    const unmetered = await call(
      sql<{ r: Json }[]>`select consume_provider_usage(${id}::uuid, 'views', 1000, ${at(1)}) as r`,
    );
    expect(unmetered.ok).toBe(true);
    const none = await call(
      sql<{ r: Json }[]>`select consume_provider_usage(${id}::uuid, 'boosts', 1, ${at(1)}) as r`,
    );
    expect(none.error).toBe("USAGE_LIMIT_EXCEEDED");
    const missing = await call(
      sql<{ r: Json }[]>`select consume_provider_usage(${id}::uuid, 'other', 1, ${at(1)}) as r`,
    );
    expect(missing.error).toBe("METRIC_NOT_IN_PLAN");
  });

  it("بدءٌ متزامنٌ لمزوّدٍ واحدٍ في فئةٍ واحدة ⇒ اشتراكٌ حيٌّ واحد، والمفتاحُ نفسُه ⇒ صفٌّ واحد", async () => {
    const planId = await livePlan("vehicle_owner");
    const ref = provider("race");
    const racers = Array.from({ length: 8 }, async () => {
      const connection = createSql({ connectionString: requiredUrl(), max: 1 });
      try {
        const rows = await connection<{ r: Json }[]>`
          select start_provider_subscription(${cityId}::uuid, ${ref}, ${planId}::uuid,
            ${crypto.randomUUID()}, ${at(0)}) as r`;
        return rows[0]?.r;
      } finally {
        await connection.end();
      }
    });
    const results = await Promise.all(racers);
    expect(results.filter((r) => r?.ok).length).toBe(1);
    expect(results.filter((r) => r?.error === "ALREADY_SUBSCRIBED").length).toBe(7);

    const key = `idem-${crypto.randomUUID()}`;
    const ref2 = provider("idem");
    const same = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const connection = createSql({ connectionString: requiredUrl(), max: 1 });
        try {
          const rows = await connection<{ r: Json }[]>`
            select start_provider_subscription(${cityId}::uuid, ${ref2}, ${planId}::uuid, ${key}, ${at(0)}) as r`;
          return rows[0]?.r;
        } finally {
          await connection.end();
        }
      }),
    );
    expect(same.every((r) => r?.ok)).toBe(true);
    expect(same.filter((r) => r?.created === true).length).toBe(1);
    const rows = await sql<{ n: number }[]>`
      select count(*)::int as n from provider_subscriptions where idempotency_key = ${key}`;
    expect(rows[0]?.n).toBe(1);
    expect((await start(planId, provider("other"), at(0), key)).error).toBe("IDEMPOTENCY_CONFLICT");
  });

  // تتمّةُ WR-91: الفحصُ الاستبعاديُّ وحدَه كان ينتهي بجمودٍ (`40P01`) حينَ يُدرِجُ متسابقانِ معًا
  // (CI على main، التشغيل 49749142961). هذا الاختبارُ حتميٌّ: يمسكُ مفتاحَ القفلِ في معاملةٍ مفتوحة
  // ويثبتُ أنّ البدءَ **ينتظرُ القفلَ الاستشاريَّ** قبلَ الإدراج، لا أنّه يُدرِجُ ثمّ يتصادم.
  it("البدءُ يأخذُ القفلَ الاستشاريَّ لمفتاحِ (المدينة، المزوّد، الفئة) قبلَ الإدراج", async () => {
    const planId = await livePlan("vehicle_owner");
    const ref = provider("lock");
    const holder = createSql({ connectionString: requiredUrl(), max: 1 });
    const caller = createSql({ connectionString: requiredUrl(), max: 1 });
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      let locked: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holding = holder.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(
          provider_subscription_live_lock_key(${cityId}::uuid, ${ref}, 'vehicle_owner'))`;
        locked();
        await released;
      });
      await held;
      const callerPid = (await caller<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]?.pid;
      let settled = false;
      const pending = caller<{ r: Json }[]>`
        select start_provider_subscription(${cityId}::uuid, ${ref}, ${planId}::uuid,
          ${crypto.randomUUID()}, ${at(0)}) as r`.then((rows) => {
        settled = true;
        return rows[0]?.r;
      });
      let waiting = 0;
      for (let i = 0; i < 100 && waiting === 0; i++) {
        await Bun.sleep(20);
        const w = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_locks
           where pid = ${callerPid ?? -1} and locktype = 'advisory' and not granted`;
        waiting = w[0]?.n ?? 0;
      }
      expect(waiting).toBe(1);
      expect(settled).toBe(false);
      release();
      await holding;
      const result = await pending;
      expect(result?.ok).toBe(true);
      expect(result?.created).toBe(true);
    } finally {
      release();
      await holder.end();
      await caller.end();
    }
  });

  it("سباقُ البدءِ مكرَّرًا 50 جولة × 8 متسابقين ⇒ في كلِّ جولةٍ نجاحٌ واحدٌ و7 ALREADY_SUBSCRIBED، ولا جمود", async () => {
    const planId = await livePlan("vehicle_owner");
    const racers = Array.from({ length: 8 }, () =>
      createSql({ connectionString: requiredUrl(), max: 1 }),
    );
    try {
      await Promise.all(racers.map((c) => c`select 1`));
      const failures: string[] = [];
      for (let round = 0; round < 50; round++) {
        const ref = provider(`storm-${round}`);
        const settled = await Promise.allSettled(
          racers.map(
            (c) => c<{ r: Json }[]>`
              select start_provider_subscription(${cityId}::uuid, ${ref}, ${planId}::uuid,
                ${crypto.randomUUID()}, ${at(0)}) as r`,
          ),
        );
        const values = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value[0]?.r] : []));
        for (const s of settled) {
          if (s.status === "rejected") {
            const reason = s.reason as { code?: string; message?: string };
            failures.push(
              `round ${round}: ${reason.code ?? ""} ${reason.message ?? String(s.reason)}`,
            );
          }
        }
        const ok = values.filter((r) => r?.ok).length;
        const already = values.filter((r) => r?.error === "ALREADY_SUBSCRIBED").length;
        if (ok !== 1 || already !== 7) failures.push(`round ${round}: ok=${ok} already=${already}`);
      }
      expect(failures).toEqual([]);
    } finally {
      await Promise.all(racers.map((c) => c.end()));
    }
  }, 120_000);

  it("سجلُّ الأحداثِ للإلحاقِ فقط ويحملُ كلَّ انتقال", async () => {
    const planId = await livePlan("delivery_courier");
    const id = await activeSubscription(planId, provider("audit"), at(0));
    const events = await sql<{ action: string; to_status: string | null }[]>`
      select action, to_status from provider_subscription_events
       where subscription_id = ${id}::uuid order by id`;
    expect(events.map((e) => e.action)).toEqual(["subscription_started", "payment_succeeded"]);
    expect(
      await refusal(
        () =>
          sql`update provider_subscription_events set actor = 'x' where subscription_id = ${id}::uuid`,
      ),
    ).not.toBeNull();
    expect(
      await refusal(
        () => sql`delete from provider_subscription_events where subscription_id = ${id}::uuid`,
      ),
    ).not.toBeNull();
    expect(await refusal(() => sql`truncate provider_subscription_events`)).not.toBeNull();
  });

  it("اشتراكُ السائقِ القائمُ يبقى كما هو ويُقرأُ بالشكلِ العامّ ويستحقُّ فئتَيه", async () => {
    const telegramId = 9_100_000_000 + Math.floor(Math.random() * 1_000_000);
    const user = await sql<{ id: string }[]>`
      insert into users (city_id, telegram_id, role, full_name, phone)
      values (${cityId}::uuid, ${telegramId}, 'driver', 'سائق اختبار WR-91', ${`+9665${String(telegramId).slice(-8)}`})
      returning id`;
    const userId = user[0]?.id ?? "";
    try {
      const driver = await sql<{ id: string }[]>`
        insert into drivers (city_id, user_id, verification_status)
        values (${cityId}::uuid, ${userId}::uuid, 'verified'::verification_status) returning id`;
      const driverId = driver[0]?.id ?? "";
      await sql`
        insert into subscriptions (city_id, driver_id, plan, status, current_period_end)
        values (${cityId}::uuid, ${driverId}::uuid, 'both'::subscription_plan,
                'active'::subscription_status, ${at(24 * 30)})`;
      const ref = `driver:${driverId}`;
      const mapped = await sql<{ provider_type: string; status: string }[]>`
        select provider_type, status from provider_subscriptions_legacy_driver
         where provider_ref = ${ref} order by provider_type`;
      expect([...mapped]).toEqual([
        { provider_type: "delivery_courier", status: "active" },
        { provider_type: "transport_driver", status: "active" },
      ]);
      const entitled = await sql<{ t: boolean; v: boolean; named: boolean; late: boolean }[]>`
        select provider_subscription_entitled(${cityId}::uuid, ${ref}, 'transport_driver', null, ${at(1)}) as t,
               provider_subscription_entitled(${cityId}::uuid, ${ref}, 'vehicle_owner', null, ${at(1)}) as v,
               provider_subscription_entitled(${cityId}::uuid, ${ref}, 'transport_driver', 'list_offerings', ${at(1)}) as named,
               provider_subscription_entitled(${cityId}::uuid, ${ref}, 'transport_driver', null, ${at(24 * 31)}) as late`;
      expect(entitled[0]).toEqual({ t: true, v: false, named: false, late: false });
    } finally {
      await sql`delete from users where id = ${userId}::uuid`;
    }
  });

  it("الأدوارُ العامّةُ لا تصلُ إلى الجداولِ ولا الدوال", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const table of [
        "provider_types",
        "provider_subscription_plans",
        "provider_subscriptions",
        "provider_subscription_usage",
        "provider_subscription_payment_results",
        "provider_subscription_events",
        "provider_subscription_ledger_intents",
        "provider_subscriptions_legacy_driver",
      ]) {
        const rows = await sql<{ can: boolean }[]>`
          select has_table_privilege(${role}, ${table}, 'select') as can`;
        expect([role, table, rows[0]?.can]).toEqual([role, table, false]);
      }
      const fn = await sql<{ can: boolean }[]>`
        select has_function_privilege(${role},
          'start_provider_subscription(uuid, text, uuid, text, timestamptz)', 'execute') as can`;
      expect(fn[0]?.can).toBe(false);
    }
  });
});
