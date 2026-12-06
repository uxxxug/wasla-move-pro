/**
 * الغرض: إثباتُ `P-1.7` (ربطُ الهويّةِ ذهاباً وإياباً) على **محرّكِ PostgreSQL حقيقيّ**
 *   تحملُ قاعدتُه هجراتِ التطبيقِ **وفوقَها** هجراتِ `deferred/core-integration`:
 *     (١) موضعُ النداء: التسجيلُ (عميلٌ وسائقٌ) يُودِعُ `move.identity.linked` في
 *         معاملتِه — ولا يُودِعُ شيئاً حينَ يكونُ الربطُ مُعطَّلاً؛ وفشلُ الإيداعِ يُلغي
 *         التسجيلَ كلَّه؛ والإعادةُ والتزامنُ لا يُضاعِفانِ الطلب.
 *     (٢) المستهلِك: `core.identity.linked` يملأُ `core_identity_id` مرّةً؛ والمكرَّرُ
 *         والجديدُ بالقيمةِ نفسِها لا أثرَ لهما؛ والقيمةُ المخالفةُ والرمزُ المخالفُ
 *         والمستخدمُ الغائبُ وهويّةُ مستخدمٍ آخرَ — تُقيَّدُ مُتجاهَلةً بلا كتابة؛
 *         والمتزامنانِ بقيمتَينِ مختلفتَينِ يكتبُ أحدُهما فقط.
 *     (٣) المصالحة: تُعيدُ طلبَ من سُلِّمَ طلبُه ولم يُجَبْ بعدَ المهلةِ وحدَه.
 *
 * الحالة: اختبار تكامل فعلي — يتطلب TEST_DATABASE_URL على قاعدةٍ طُبِّقَت عليها
 *   `supabase/migrations` ثمَّ `deferred/core-integration/migrations`، ويتخطّى بعلّةٍ
 *   مقروءةٍ إن غابَ أحدُهما. وظيفةُ CI `deferred-core-integration` تُشغِّلُه.
 * ينتمي إلى: deferred/core-integration/tests
 *
 * ما لا يُثبِتُه: أنَّ CORE يُجيبُ فعلاً — ذاكَ يُقاسُ حيّاً ذهاباً وإياباً في
 *   `scripts/live/core-identity-roundtrip-live.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { createFulfillmentLifecycle } from "../../../packages/application/wasla/fulfillment-lifecycle.ts";
import { validateEnvelope } from "../../../packages/domain/wasla/event-envelope.ts";
import { createSql, type Sql } from "../../../packages/infrastructure/db/client.ts";
import {
  createDriverDirectory,
  createRiderDirectory,
} from "../../../packages/infrastructure/identity/directories.ts";
import { createOperationalJobRepository } from "../../../packages/infrastructure/wasla/operational-job-repository.ts";
import type { CityId } from "../../../packages/shared/kernel/index.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

let schemaPresent = false;
if (DATABASE_URL !== undefined) {
  const probe = createSql({ connectionString: DATABASE_URL });
  try {
    const rows = await probe<{ present: boolean }[]>`
      select (to_regclass('public.users') is not null
              and to_regclass('public.wasla_identities') is not null
              and to_regclass('public.move_event_outbox') is not null
              and to_regprocedure('public.apply_core_identity_linked(uuid)') is not null
              and to_regprocedure('public.reconcile_core_identity_links(text,interval,integer,integer)') is not null
             ) as present`;
    schemaPresent = rows[0]?.present === true;
  } finally {
    await probe.end({ timeout: 5 });
  }
}
const describeIf = schemaPresent ? describe : describe.skip;
if (DATABASE_URL !== undefined && !schemaPresent) {
  console.warn(
    "⚠️  اختباراتُ P-1.7 مُتخطّاة: القاعدةُ لا تحملُ هجراتِ التطبيقِ وفوقَها هجرةَ " +
      "20261214120000_p17_core_identity_linked.sql من deferred/core-integration.",
  );
}

const sql: Sql = createSql({ connectionString: DATABASE_URL ?? "" });
const lifecycle = createFulfillmentLifecycle(createOperationalJobRepository(sql));
const ridersLinked = createRiderDirectory(sql, { coreIdentityLink: true });
const ridersPlain = createRiderDirectory(sql);
const driversLinked = createDriverDirectory(sql, { coreIdentityLink: true });
const driversPlain = createDriverDirectory(sql);

const CITY = "b1700000-0000-4000-8000-000000000001" as CityId;
const RUN = Date.now() % 1_000_000;
let tgSeq = 0;
function nextTelegramId(): string {
  tgSeq += 1;
  return String(9_717_000_000 + RUN * 100 + tgSeq);
}

interface OutboxRow {
  readonly entity_id: string;
  readonly dedup_key: string;
  readonly payload: Record<string, unknown>;
  readonly correlation_id: string;
}

async function userIdOf(telegramId: string): Promise<string | null> {
  const rows = await sql<
    { id: string }[]
  >`select id from users where telegram_id = ${telegramId}::bigint`;
  return rows[0]?.id ?? null;
}

async function outboxFor(userId: string): Promise<readonly OutboxRow[]> {
  return sql<OutboxRow[]>`
    select entity_id, dedup_key, payload, correlation_id from move_event_outbox
     where event_type = 'move.identity.linked' and entity_id = ${userId}
     order by created_at, id`;
}

async function identityOf(
  userId: string,
): Promise<{ wasla_code: string; core_identity_id: string | null } | null> {
  const rows = await sql<{ wasla_code: string; core_identity_id: string | null }[]>`
    select wasla_code, core_identity_id from wasla_identities where user_id = ${userId}`;
  return rows[0] ?? null;
}

async function registerRider(telegramId: string): Promise<string> {
  const result = await ridersLinked.register({
    telegramUserId: telegramId,
    cityId: CITY,
    fullName: "راكب P17",
    language: "ar",
  });
  if (!result.ok) throw new Error(`فشلَ التسجيل: ${JSON.stringify(result.error)}`);
  const userId = await userIdOf(telegramId);
  if (userId === null) throw new Error("لا مستخدمَ بعدَ التسجيل");
  return userId;
}

/** مغلَّفٌ كما يُصدِرُه CORE (ADR 0024): المنتِجُ wasla-core، والكيانُ الهويّة. */
function coreLinked(
  userId: string,
  identityId: string,
  waslaCode: string | null,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    event_id: randomUUID(),
    event_type: "core.identity.linked",
    version: 1,
    producer: "wasla-core",
    occurred_at: new Date().toISOString(),
    correlation_id: `corr-p17-${userId}`,
    causation_id: randomUUID(),
    entity_type: "identity",
    entity_id: identityId,
    payload: {
      identity_id: identityId,
      legacy_id: userId,
      channel_type: "telegram",
      external_id: "812345678",
      wasla_code: waslaCode,
      identity_created: true,
      linked_at: new Date().toISOString(),
      ...overrides,
    },
  };
}

async function consume(envelope: Record<string, unknown>) {
  const issues = validateEnvelope(envelope);
  expect(issues).toEqual([]);
  const result = await lifecycle.consume(envelope);
  if (!result.ok) throw new Error(`رُفِضَ الاستهلاك: ${JSON.stringify(result.error)}`);
  return result.value;
}

async function inboxOutcome(
  eventId: string,
): Promise<{ outcome: string | null; outcome_note: string | null }> {
  const rows = await sql<{ outcome: string | null; outcome_note: string | null }[]>`
    select outcome, outcome_note from core_event_inbox where event_id = ${eventId}::uuid`;
  return rows[0] ?? { outcome: null, outcome_note: null };
}

if (schemaPresent) {
  beforeAll(async () => {
    await sql`insert into cities (id, code, name_ar, name_en, is_active,
        telegram_support_group_id, telegram_escalation_group_id, telegram_unsubscribed_drivers_group_id)
      values (${CITY}, 'p17', 'مدينة P17', 'City P17', true, -1001, -1002, -1003)
      on conflict (id) do nothing`;
  });
  beforeEach(async () => {
    await sql`truncate table move_event_outbox, core_event_inbox restart identity cascade`;
  });
  afterAll(async () => {
    await sql`drop trigger if exists p17_test_fail_outbox on move_event_outbox`;
    await sql.end({ timeout: 5 });
  });
}

describeIf("P-1.7 موضعُ النداء — التسجيلُ يُودِعُ طلبَ الربطِ ذرّياً", () => {
  it("تسجيلُ عميلٍ يُودِعُ طلباً واحداً برمزِ وصلةَ الذي أُصدِرَ في المعاملةِ نفسِها", async () => {
    const tg = nextTelegramId();
    const userId = await registerRider(tg);
    const identity = await identityOf(userId);
    expect(identity?.core_identity_id).toBeNull();
    const rows = await outboxFor(userId);
    expect(rows.length).toBe(1);
    expect(rows[0]?.dedup_key).toBe(`move.identity.linked:${userId}`);
    expect(rows[0]?.payload.legacy_id).toBe(userId);
    expect(rows[0]?.payload.channel_type).toBe("telegram");
    expect(rows[0]?.payload.external_id).toBe(tg);
    expect(rows[0]?.payload.wasla_code).toBe(identity?.wasla_code);
  });

  it("إعادةُ التسجيلِ لا تُضاعِفُ الطلب (مفتاحُ منعِ التكرار)", async () => {
    const tg = nextTelegramId();
    const userId = await registerRider(tg);
    await registerRider(tg);
    expect((await outboxFor(userId)).length).toBe(1);
  });

  it("تسجيلانِ متزامنانِ للحسابِ نفسِه ⇒ مستخدمٌ واحدٌ وطلبٌ واحد", async () => {
    const tg = nextTelegramId();
    const results = await Promise.all([
      ridersLinked.register({ telegramUserId: tg, cityId: CITY, fullName: "أ", language: "ar" }),
      ridersLinked.register({ telegramUserId: tg, cityId: CITY, fullName: "ب", language: "ar" }),
      ridersLinked.register({ telegramUserId: tg, cityId: CITY, fullName: "ج", language: "ar" }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    const userId = await userIdOf(tg);
    expect(userId).not.toBeNull();
    expect((await outboxFor(userId as string)).length).toBe(1);
  });

  it("الربطُ مُعطَّلاً (الافتراضيُّ): التسجيلُ لا يمسُّ الصادر", async () => {
    const tg = nextTelegramId();
    const result = await ridersPlain.register({
      telegramUserId: tg,
      cityId: CITY,
      fullName: "بلا ربط",
      language: "ar",
    });
    expect(result.ok).toBe(true);
    const userId = await userIdOf(tg);
    expect((await outboxFor(userId as string)).length).toBe(0);
  });

  it("فشلُ إيداعِ الطلبِ يُلغي التسجيلَ كلَّه — لا هويّةَ مُثبَّتةٌ بلا طلبِ ربطِها", async () => {
    const tg = nextTelegramId();
    await sql.unsafe(`
      create or replace function p17_test_fail_outbox() returns trigger language plpgsql as $$
      begin
        if new.payload ->> 'external_id' = '${tg}' then
          raise exception 'p17 test: outbox write refused';
        end if;
        return new;
      end $$;
      drop trigger if exists p17_test_fail_outbox on move_event_outbox;
      create trigger p17_test_fail_outbox before insert on move_event_outbox
        for each row execute function p17_test_fail_outbox();`);
    try {
      const result = await ridersLinked.register({
        telegramUserId: tg,
        cityId: CITY,
        fullName: "يُلغى",
        language: "ar",
      });
      expect(result.ok).toBe(false);
      expect(await userIdOf(tg)).toBeNull();
    } finally {
      await sql`drop trigger if exists p17_test_fail_outbox on move_event_outbox`;
    }
  });

  it("تسجيلُ سائقٍ: معاملةٌ تحملُ الجملةَ والطلبَ؛ ومُعطَّلاً لا طلب", async () => {
    const input = (tg: string) => ({
      telegramUserId: tg,
      cityId: CITY,
      fullName: "سائق P17",
      phone: `+9665${tg.slice(-8)}`,
      service: "transport" as const,
      language: "ar",
      vehicleType: "sedan",
      plateNumber: `P17-${tg.slice(-4)}`,
      nationalId: `1${tg.slice(-9)}`,
      vehiclePhotoFileId: null,
    });
    const linkedTg = nextTelegramId();
    const linked = await driversLinked.register(input(linkedTg));
    expect(linked.ok).toBe(true);
    const linkedUser = await userIdOf(linkedTg);
    const rows = await outboxFor(linkedUser as string);
    expect(rows.length).toBe(1);
    expect(rows[0]?.payload.wasla_code).toBe((await identityOf(linkedUser as string))?.wasla_code);

    const plainTg = nextTelegramId();
    const plain = await driversPlain.register(input(plainTg));
    expect(plain.ok).toBe(true);
    expect((await outboxFor((await userIdOf(plainTg)) as string)).length).toBe(0);
  });
});

describeIf("P-1.7 المستهلِك — core.identity.linked يملأُ core_identity_id مرّةً", () => {
  it("الجوابُ يملأُ المعرّف؛ وإعادتُه بالمعرّفِ نفسِه لا أثرَ لها", async () => {
    const userId = await registerRider(nextTelegramId());
    const code = (await identityOf(userId))?.wasla_code as string;
    const identityId = randomUUID();
    const event = coreLinked(userId, identityId, code);

    const first = await consume(event);
    expect(first.changed).toBe(true);
    expect((await identityOf(userId))?.core_identity_id).toBe(identityId);
    expect((await inboxOutcome(event.event_id as string)).outcome).toBe("applied");

    const again = await consume(event);
    expect(again.changed).toBe(false);
    expect(again.note).toBe("DUPLICATE");
    expect((await identityOf(userId))?.core_identity_id).toBe(identityId);
  });

  it("جوابٌ جديدُ المعرّفِ بالهويّةِ نفسِها (مصالحة/ترتيبٌ مختلف) لا يُغيِّرُ شيئاً", async () => {
    const userId = await registerRider(nextTelegramId());
    const code = (await identityOf(userId))?.wasla_code as string;
    const identityId = randomUUID();
    const later = coreLinked(userId, identityId, code, { identity_created: false });
    const earlier = coreLinked(userId, identityId, code, { identity_created: true });
    expect((await consume(later)).changed).toBe(true);
    const second = await consume(earlier);
    expect(second.changed).toBe(false);
    expect((await inboxOutcome(earlier.event_id as string)).outcome).toBe("applied");
    expect((await identityOf(userId))?.core_identity_id).toBe(identityId);
  });

  it("هويّةٌ مخالفةٌ لمعرّفٍ مملوءٍ ⇒ تُقيَّدُ مُتجاهَلةً ولا يُكتَبُ فوقَها", async () => {
    const userId = await registerRider(nextTelegramId());
    const code = (await identityOf(userId))?.wasla_code as string;
    const kept = randomUUID();
    await consume(coreLinked(userId, kept, code));
    const conflicting = coreLinked(userId, randomUUID(), code);
    const outcome = await consume(conflicting);
    expect(outcome.changed).toBe(false);
    expect(outcome.note).toContain("مربوطٌ سلفاً");
    expect((await inboxOutcome(conflicting.event_id as string)).outcome).toBe("ignored");
    expect((await identityOf(userId))?.core_identity_id).toBe(kept);
  });

  it("رمزُ وصلةَ مخالفٌ ⇒ مرفوضٌ بلا كتابة", async () => {
    const userId = await registerRider(nextTelegramId());
    const event = coreLinked(userId, randomUUID(), "WSL-7Q2M-9XKD-E");
    const outcome = await consume(event);
    expect(outcome.changed).toBe(false);
    expect(outcome.note).toContain("رمزُ وصلةَ");
    expect((await identityOf(userId))?.core_identity_id).toBeNull();
  });

  it("مستخدمٌ غائبٌ، أو legacy_id ليسَ منّا ⇒ يُقيَّدُ مُتجاهَلاً (2xx لا إعادة)", async () => {
    const missing = await consume(coreLinked(randomUUID(), randomUUID(), null));
    expect(missing.changed).toBe(false);
    expect(missing.note).toContain("لا هويّةَ وصلةَ");
    const foreign = await consume(coreLinked("legacy-from-elsewhere", randomUUID(), null));
    expect(foreign.changed).toBe(false);
    expect(foreign.note).toContain("legacy_id");
  });

  it("هويّةُ CORE مربوطةٌ بمستخدمٍ آخرَ ⇒ مرفوضٌ (لا دمجَ صامتاً)", async () => {
    const a = await registerRider(nextTelegramId());
    const b = await registerRider(nextTelegramId());
    const identityId = randomUUID();
    await consume(coreLinked(a, identityId, (await identityOf(a))?.wasla_code as string));
    const outcome = await consume(
      coreLinked(b, identityId, (await identityOf(b))?.wasla_code as string),
    );
    expect(outcome.changed).toBe(false);
    expect(outcome.note).toContain("مستخدمٍ آخرَ");
    expect((await identityOf(b))?.core_identity_id).toBeNull();
  });

  it("جوابانِ متزامنانِ بهويّتَينِ مختلفتَينِ للمستخدمِ نفسِه ⇒ يكتبُ أحدُهما فقط", async () => {
    const userId = await registerRider(nextTelegramId());
    const code = (await identityOf(userId))?.wasla_code as string;
    const events = [randomUUID(), randomUUID(), randomUUID()].map((id) =>
      coreLinked(userId, id, code),
    );
    const outcomes = await Promise.all(events.map((event) => consume(event)));
    expect(outcomes.filter((o) => o.changed).length).toBe(1);
    const winner = events[outcomes.findIndex((o) => o.changed)];
    expect(winner).toBeDefined();
    const winnerPayload = (winner as { payload: unknown }).payload as Record<string, unknown>;
    expect((await identityOf(userId))?.core_identity_id).toBe(winnerPayload.identity_id as string);
  });

  it("حمولةٌ تخالفُ العقدَ تُردُّ قبلَ الإيداع (لا أثرَ في الوارد)", async () => {
    const userId = await registerRider(nextTelegramId());
    const event = coreLinked(userId, randomUUID(), null, { surplus: true });
    const result = await lifecycle.consume(event);
    expect(result.ok).toBe(false);
    expect((await inboxOutcome(event.event_id as string)).outcome).toBeNull();
  });
});

describeIf("P-1.7 المصالحة — reconcile_core_identity_links", () => {
  async function reconcile(olderThan = "15 minutes", maxRequests = 6) {
    const rows = await sql<{ r: Record<string, unknown> }[]>`
      select reconcile_core_identity_links('corr-reconcile', ${olderThan}::interval, 100, ${maxRequests}) as r`;
    return rows[0]?.r ?? {};
  }
  async function markDelivered(userId: string, ago: string) {
    await sql`update move_event_outbox set delivered_at = now() - ${ago}::interval
               where event_type = 'move.identity.linked' and entity_id = ${userId}`;
  }

  it("تُعيدُ طلبَ من سُلِّمَ طلبُه ولم يُجَبْ بعدَ المهلة — مرّةً لكلِّ جريَة", async () => {
    const userId = await registerRider(nextTelegramId());
    await markDelivered(userId, "1 hour");
    const result = await reconcile();
    expect(result.reenqueued).toBe(1);
    const rows = await outboxFor(userId);
    expect(rows.length).toBe(2);
    expect(rows[1]?.dedup_key).toBe(`move.identity.linked:${userId}:reconcile:1`);
    expect(rows[1]?.correlation_id).toBe("corr-reconcile");
    expect(rows[1]?.payload.wasla_code).toBe(rows[0]?.payload.wasla_code);
    // الطلبُ الجديدُ ما زالَ في الطريق ⇒ جريةٌ ثانيةٌ لا تُضاعِفُه.
    expect((await reconcile()).reenqueued).toBe(0);
    expect((await outboxFor(userId)).length).toBe(2);
  });

  it("لا تمسُّ: طلباً حديثاً، ولا طلباً ميّتاً، ولا مربوطاً، ولا من لم يبدأ ربطَه", async () => {
    const recent = await registerRider(nextTelegramId());
    await markDelivered(recent, "1 minute");
    const dead = await registerRider(nextTelegramId());
    await sql`update move_event_outbox set dead_at = now() - interval '1 hour', last_error = 'HTTP 409'
               where entity_id = ${dead}`;
    const linked = await registerRider(nextTelegramId());
    await markDelivered(linked, "1 hour");
    await consume(
      coreLinked(linked, randomUUID(), (await identityOf(linked))?.wasla_code as string),
    );
    const tg = nextTelegramId();
    await ridersPlain.register({
      telegramUserId: tg,
      cityId: CITY,
      fullName: "لم يبدأ",
      language: "ar",
    });
    const never = (await userIdOf(tg)) as string;

    expect((await reconcile()).reenqueued).toBe(0);
    for (const userId of [recent, dead, linked]) expect((await outboxFor(userId)).length).toBe(1);
    expect((await outboxFor(never)).length).toBe(0);
  });

  it("تقفُ عندَ حدِّ الطلباتِ وتَعُدُّه", async () => {
    const userId = await registerRider(nextTelegramId());
    await markDelivered(userId, "1 hour");
    expect((await reconcile("15 minutes", 2)).reenqueued).toBe(1);
    await markDelivered(userId, "1 hour");
    const capped = await reconcile("15 minutes", 2);
    expect(capped.reenqueued).toBe(0);
    expect(capped.capped).toBe(1);
    expect((await outboxFor(userId)).length).toBe(2);
  });
});
