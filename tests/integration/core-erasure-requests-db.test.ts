/**
 * الغرض: `WR-87` — مسارُ المحوِ المستقلُّ عندَ CORE على قاعدةٍ حقيقيّة (20261227100000):
 *   ــ `erase_my_account` يُودِعُ طلبَين (`account_link` و`legacy_identity`) في معاملتِه، والإيصالُ
 *      يقولُ `coreErasure.state = pending` لا «مكتمل».
 *   ــ الحجزُ بـ`skip locked` ومهلةِ إيجار: عاملان متزامنان لا يأخذان الطلبَ نفسَه.
 *   ــ كلُّ انتقالٍ مسجَّلٌ في سجلٍّ إلحاقيّ لا يُعدَّلُ ولا يُحذَف.
 *   ــ `complete` يُصفِّرُ المفتاح، و`retained` يُعادُ فحصُه، والحالةُ النهائيّةُ لا يُكتَبُ فوقَها.
 *   ــ المحوُ مرّتين لا يودِعُ ثالثًا.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`. لا شبكةَ ولا CORE: الإرسالُ مقيسٌ في
 *   `tests/unit/core-erasure-{client,dispatch}.test.ts`.
 * ينتمي إلى: tests/integration · `WR-87` · CORE ADR 0035.
 *
 * التنظيف: سجلُّ الانتقالاتِ يرفضُ الحذفَ المباشر — وهوَ المقيسُ — ويُحذَفُ تتابعًا مع طلبِه، فتُحذَفُ
 * طلباتُ مدينةِ الملفِّ في الختام. والمدينةُ تبقى (`is_active = false`، يحرسُها صفُّ المستخدمِ المُجهَّل).
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createPostgresCoreErasureStore } from "../../packages/infrastructure/privacy/postgres-core-erasure-store.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
if (DATABASE_URL === undefined) {
  console.warn(
    "⚠️  اختبارات التكامل مُتخطّاة: عيّن TEST_DATABASE_URL لقاعدة PostgreSQL بها الهجرات مطبَّقة.",
  );
}

let sql: Sql;
let sql2: Sql;
let cityId = "";
/** زمنٌ قديمٌ معزول: لا يحجزُ الاختبارُ إلّا ما وضعَه هوَ عندَه. */
const T0 = new Date("2001-01-01T00:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);

interface Req {
  id: string;
  operation: string;
  subject_key: string | null;
  state: string;
  attempts: number;
  next_attempt_at: Date;
  completed_at: Date | null;
  legacy_released: boolean | null;
  erased_links: number;
  retained_links: unknown;
  last_http_status: number | null;
  last_error_code: string | null;
}

/** رسالةُ الرفضِ أو `null` — وعدٌ منطلقٌ بـ`await` لا وسمُ قالبٍ مُرجَأ (ADR 0122). */
async function failure(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function requestsFor(key: string): Promise<Req[]> {
  return sql<
    Req[]
  >`select * from move_core_erasure_requests where subject_key = ${key} order by operation`;
}
async function eventsOf(id: string) {
  return [
    ...(await sql<
      {
        from_state: string | null;
        to_state: string;
        http_status: number | null;
        error_code: string | null;
      }[]
    >`
    select from_state, to_state, http_status, error_code from move_core_erasure_events
     where request_id = ${id} order by id`),
  ];
}
/** يودعُ طلبَين لمفتاحٍ جديد ويضعُهما عندَ `T0` المعزول. */
async function seedPair(): Promise<{ key: string; link: string; legacy: string }> {
  const key = randomUUID();
  await sql`select move_core_erasure_enqueue(${key}::uuid, ${cityId}::uuid)`;
  await sql`update move_core_erasure_requests set next_attempt_at = ${T0} where subject_key = ${key}`;
  const rows = await requestsFor(key);
  const link = rows.find((r) => r.operation === "account_link")?.id ?? "";
  const legacy = rows.find((r) => r.operation === "legacy_identity")?.id ?? "";
  return { key, link, legacy };
}

describeIf("WR-87 — طلباتُ المحوِ عندَ CORE على قاعدةٍ حقيقيّة", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    sql2 = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values ('wr87e', 'مدينة اختبار WR-87 محو', 'WR-87 Erasure Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id`;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    // بقايا تشغيلٍ سابقٍ في مدينةِ الملفّ: تُبعَدُ عن النافذةِ المعزولةِ لا تُحذَف.
    await sql`update move_core_erasure_requests set next_attempt_at = '2999-01-01'
               where city_id = ${cityId} and state in ('pending', 'retained')`;
  });

  afterAll(async () => {
    await sql`delete from move_core_erasure_requests where city_id = ${cityId}`;
    // مدينةُ الملفّ تُحذَفُ أيضًا: إدراجُها يبذرُ إعداداتِها مبدئيّةً (`is_provisional`)،
    // فبقاؤها يُسمِّمُ كلَّ اختبارٍ يعدُّ المدنَ أو الإعداداتِ حسبَ ترتيبِ تشغيلِ الملفات
    // (booking-rating-db: «provisional» 1 بدلَ 0 — تقطُّعٌ على #81).
    // التبعيّاتُ بلا cascade أوّلًا، على نمطِ account-data-rights وdriver-account-erasure.
    await sql`delete from audit_log where city_id = ${cityId}
                  or actor_user_id in (select id from users where city_id = ${cityId})`;
    await sql`delete from riders where city_id = ${cityId}`;
    await sql`delete from users where city_id = ${cityId}`;
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
    await sql`delete from cities where id = ${cityId}`;
    await sql.end();
    await sql2.end();
  });

  it("erase_my_account يُودِعُ الطلبَين ويقولُ الإيصالُ pending؛ والمحوُ الثاني لا يودِعُ ثالثًا", async () => {
    const tg = 991_870_000 + Math.floor(Math.random() * 9_999);
    const [user] = await sql<{ id: string }[]>`
      insert into users (telegram_id, city_id, role, full_name, language_code)
      values (${tg}, ${cityId}, 'rider', 'اختبار WR-87', 'ar') returning id`;
    if (user === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
    await sql`insert into riders (user_id, city_id) values (${user.id}, ${cityId}) on conflict do nothing`;

    const [r] = await sql<
      { r: Record<string, unknown> }[]
    >`select erase_my_account(${tg}::bigint) as r`;
    expect(r?.r).toMatchObject({ ok: true, reason: "ERASED" });
    const receipt = r?.r.receipt as Record<string, unknown>;
    expect(receipt.coreErasure).toEqual({
      state: "pending",
      mode: "worker-after-commit",
      operations: ["account_link", "legacy_identity"],
      queued: 2,
    });
    expect(receipt.coreAccountLink).toBeUndefined();

    const rows = await requestsFor(user.id);
    expect(rows.map((x) => [x.operation, x.state, x.attempts])).toEqual([
      ["account_link", "pending", 0],
      ["legacy_identity", "pending", 0],
    ]);
    for (const row of rows) {
      expect(await eventsOf(row.id)).toEqual([
        { from_state: null, to_state: "pending", http_status: null, error_code: null },
      ]);
    }

    // المحوُ الثاني: telegram_id صارَ null ⇒ USER_NOT_FOUND، وبلا صفٍّ جديد.
    const [again] = await sql<
      { r: Record<string, unknown> }[]
    >`select erase_my_account(${tg}::bigint) as r`;
    expect(again?.r.ok).toBe(false);
    // والإيداعُ المباشرُ للمفتاحِ نفسِه إدمبوتنتيّ.
    const [dup] = await sql<{ r: Record<string, unknown> }[]>`
      select move_core_erasure_enqueue(${user.id}::uuid, ${cityId}::uuid) as r`;
    expect(dup?.r.queued).toBe(0);
    expect((await requestsFor(user.id)).length).toBe(2);
    await sql`update move_core_erasure_requests set next_attempt_at = '2999-01-01' where subject_key = ${user.id}`;
  });

  it("الحجزُ المتزامن: عاملان لا يأخذان الطلبَ نفسَه، والإيجارُ يمنعُ إعادةَ الحجزِ قبلَ انقضائه", async () => {
    const pairs = await Promise.all([seedPair(), seedPair(), seedPair()]);
    const mine = new Set(pairs.flatMap((p) => [p.link, p.legacy]));
    const a = createPostgresCoreErasureStore(sql);
    const b = createPostgresCoreErasureStore(sql2);
    // مهلةٌ طويلةٌ لكلِّ عامل: القفلُ يُمسَكُ حتى الإتمام، فالتزامنُ حقيقيّ.
    const [ra, rb] = await Promise.all([a.claim(4, at(1), 60), b.claim(4, at(1), 60)]);
    if (!ra.ok || !rb.ok) throw new Error("فشلَ الحجز");
    const ids = [...ra.value, ...rb.value].map((x) => x.id).filter((id) => mine.has(id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(6);
    expect([...ra.value, ...rb.value].every((x) => x.attempts === 1)).toBe(true);
    // داخلَ الإيجار: لا شيءَ مستحقّ.
    const inLease = await a.claim(10, at(30), 60);
    expect(inLease.ok && inLease.value.filter((x) => mine.has(x.id)).length).toBe(0);
    // بعدَ انقضائه (عاملٌ سقطَ قبلَ التسجيل): يعودُ مستحقًّا والمحاولةُ 2.
    const after = await a.claim(10, at(62), 60);
    if (!after.ok) throw new Error("فشلَ الحجز");
    const back = after.value.filter((x) => mine.has(x.id));
    expect(back.length).toBe(6);
    expect(back.every((x) => x.attempts === 2)).toBe(true);
    for (const p of pairs) {
      await sql`update move_core_erasure_requests set next_attempt_at = '2999-01-01' where subject_key = ${p.key}`;
    }
  });

  it("الانتقالات: retry ⇒ retained ⇒ complete (يُصفَّرُ المفتاح)، وfailed_contract نهائيّ، وكلٌّ مسجَّل", async () => {
    const { key, link, legacy } = await seedPair();
    const store = createPostgresCoreErasureStore(sql);
    const base = {
      legacyReleased: null,
      erasedLinks: 0,
      retainedLinks: [] as { identity_link_id: string; channel_type: string; reason: string }[],
    };
    // 503 ⇒ إعادة: تبقى pending بموعدٍ جديد.
    expect(
      await store.record({
        ...base,
        id: link,
        outcome: "retry",
        httpStatus: 503,
        errorCode: "unavailable",
        nextAttemptAt: at(120),
        now: at(2),
      }),
    ).toEqual({ ok: true, value: undefined });
    // محتجَز: قناةٌ يمسكُها منتجٌ آخر.
    const held = [
      {
        identity_link_id: randomUUID(),
        channel_type: "telegram",
        reason: "active_link:wasla-market",
      },
    ];
    await store.record({
      ...base,
      id: link,
      outcome: "retained",
      httpStatus: 200,
      errorCode: null,
      erasedLinks: 1,
      retainedLinks: held,
      nextAttemptAt: at(3600),
      now: at(3),
    });
    let [row] = (await requestsFor(key)).filter((r) => r.id === link);
    expect(row).toMatchObject({
      state: "retained",
      erased_links: 1,
      retained_links: held,
      completed_at: null,
    });
    // إعادةُ الفحص: اكتمل.
    await store.record({
      ...base,
      id: link,
      outcome: "complete",
      httpStatus: 200,
      errorCode: null,
      erasedLinks: 1,
      nextAttemptAt: null,
      now: at(4),
    });
    [row] = await sql<Req[]>`select * from move_core_erasure_requests where id = ${link}`;
    expect(row).toMatchObject({
      state: "complete",
      subject_key: null,
      erased_links: 2,
      retained_links: [],
    });
    expect(row?.completed_at).not.toBeNull();
    // فوقَ النهائيّ: يُرفَض.
    const over = await store.record({
      ...base,
      id: link,
      outcome: "retry",
      httpStatus: 503,
      errorCode: "x",
      nextAttemptAt: at(9),
      now: at(5),
    });
    expect(over.ok).toBe(false);
    expect((await eventsOf(link)).map((e) => [e.from_state, e.to_state, e.http_status])).toEqual([
      [null, "pending", null],
      ["pending", "pending", 503],
      ["pending", "retained", 200],
      ["retained", "complete", 200],
    ]);

    // 500/403 ⇒ failed_contract نهائيّ ولا يُحجَزُ بعدَه.
    await store.record({
      ...base,
      id: legacy,
      outcome: "failed_contract",
      httpStatus: 403,
      errorCode: "forbidden",
      nextAttemptAt: null,
      now: at(6),
    });
    const claimed = await store.claim(10, at(10_000_000), 60);
    expect(claimed.ok && claimed.value.some((x) => x.id === legacy || x.id === link)).toBe(false);
    const [l] = await sql<Req[]>`select * from move_core_erasure_requests where id = ${legacy}`;
    expect(l).toMatchObject({
      state: "failed_contract",
      subject_key: key,
      last_http_status: 403,
      last_error_code: "forbidden",
    });
    // المفتاحُ المكتملُ صارَ null فيُسمَحُ بإيداعٍ جديدٍ له، والفاشلُ يحجزُ مفتاحَه (لا ازدواج).
    const [re] = await sql<{ r: Record<string, unknown> }[]>`
      select move_core_erasure_enqueue(${key}::uuid, ${cityId}::uuid) as r`;
    expect(re?.r.queued).toBe(1);
    await sql`update move_core_erasure_requests set next_attempt_at = '2999-01-01' where subject_key = ${key}`;
  });

  it("مدخلاتٌ مخالفة تُرفَضُ قبلَ الكتابة، ورمزُ الخطأِ لا يحملُ نصًّا حرًّا", async () => {
    const { link } = await seedPair();
    const store = createPostgresCoreErasureStore(sql);
    const bad = await store.record({
      id: link,
      outcome: "retained",
      httpStatus: 200,
      errorCode: null,
      legacyReleased: null,
      erasedLinks: 0,
      retainedLinks: [],
      nextAttemptAt: at(1),
      now: at(1),
    });
    expect(bad.ok).toBe(false);
    expect(
      await failure(
        async () =>
          await sql`select move_core_erasure_record(${link}::uuid, 'retry', 503, 'phone +966 5', null, 0, '[]'::jsonb, ${at(9)}::timestamptz, ${at(1)}::timestamptz)`,
      ),
    ).toContain("move_core_erasure_requests_error_code");
    expect((await eventsOf(link)).length).toBe(1);
    await sql`update move_core_erasure_requests set next_attempt_at = '2999-01-01' where id = ${link}`;
  });

  it("سجلُّ الانتقالاتِ إلحاقيّ: التعديلُ والحذفُ والتفريغُ مرفوضة", async () => {
    const { link } = await seedPair();
    expect(
      await failure(
        async () =>
          await sql`update move_core_erasure_events set to_state = 'complete' where request_id = ${link}`,
      ),
    ).toContain("MOVE_CORE_ERASURE_EVENTS_APPEND_ONLY");
    expect(
      await failure(
        async () => await sql`delete from move_core_erasure_events where request_id = ${link}`,
      ),
    ).toContain("MOVE_CORE_ERASURE_EVENTS_APPEND_ONLY");
    expect(await failure(async () => await sql`truncate move_core_erasure_events`)).not.toBeNull();
    // الحذفُ يمرُّ تتابعًا مع طلبِه فقط (لا سجلَّ يتيم).
    await sql`delete from move_core_erasure_requests where id = ${link}`;
    expect((await eventsOf(link)).length).toBe(0);
  });

  it("الأدوارُ العامّة لا تقرأُ الجدولين ولا تنادي الدوال", async () => {
    const rows = await sql<{ t: string; anon: boolean; auth: boolean }[]>`
      select t, has_table_privilege('anon', t, 'select') as anon,
                has_table_privilege('authenticated', t, 'select') as auth
        from unnest(array['move_core_erasure_requests', 'move_core_erasure_events']) t`;
    expect(rows.every((r) => !r.anon && !r.auth)).toBe(true);
    const fns = await sql<{ f: string; ok: boolean }[]>`
      select f, has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') as ok
        from unnest(array['move_core_erasure_enqueue(uuid,uuid)',
                          'move_core_erasure_claim(integer,timestamptz,integer)']) f`;
    expect(fns.every((r) => !r.ok)).toBe(true);
  });
});
