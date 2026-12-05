/**
 * الغرض: إثباتُ ربطِ الهويّةِ (`ADR-W09` · `ADR 0339 I1`) على **محرّكِ PostgreSQL
 *   حقيقيّ** لا على مزدوج:
 *     (١) `enqueue_move_identity_linked` يُودِعُ صفّاً واحداً صحيحَ الحقولِ، ويُعيدُ
 *         `enqueued:false` عندَ الإعادةِ — الحرسُ في القيدِ لا في ذاكرةِ عمليّةٍ.
 *     (٢) الحراسةُ تسبقُ الإيداعَ: قناةٌ خارجَ مفرداتِ CORE، أو رمزٌ حرفُ تحقّقِه
 *         خاطئ، أو معرّفٌ فارغٌ — **لا أثرَ لها في الطابور**، ولا صفَّ ميّتاً يُشحَنُ
 *         ثمانيَ مرّاتٍ لِيُرفَضَ عندَ CORE.
 *     (٣) المُغلَّفُ المبنِيُّ من الصفِّ يمرُّ `validateEnvelope`، ودورةُ التسليمِ
 *         الحقيقيّةُ (`deliverOnce`) تُسلِّمُه وتُغلقُ الصفَّ — أي أنّ الناقلَ
 *         الإنتاجيَّ يحملُ نوعاً رابعاً بلا تعديلٍ فيه.
 *
 * الحالة: اختبار تكامل فعلي — يتطلب TEST_DATABASE_URL والهجرةَ
 *   `20261213120000_i1_move_identity_linked.sql` مُطبَّقةً.
 * ينتمي إلى: deferred/core-integration/tests
 *
 * ما لا يُثبِتُه: لا يُثبِتُ أنّ CORE استلمَ (ذاكَ يُقاسُ حيّاً في
 * `scripts/live/core-identity-link-live.ts`)، ولا يُثبِتُ `link_wasla_identity_to_core`
 * لأنّها تقرأُ `users` و`wasla_identities` وهما غيرُ موجودَينِ في قاعدةِ التكاملِ
 * المؤجَّلةِ — وهذا حدٌّ مكتوبٌ لا مغفولٌ.
 */

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import type {
  EventEnvelope,
  MoveEventShipper,
} from "../../../packages/application/wasla/fulfillment-lifecycle.ts";
import { createFulfillmentLifecycle } from "../../../packages/application/wasla/fulfillment-lifecycle.ts";
import { isCanonicalWaslaCode } from "../../../packages/domain/identity/wasla-code.ts";
import vectors from "../../../packages/domain/identity/wasla-code.vectors.json";
import { validateEnvelope } from "../../../packages/domain/wasla/event-envelope.ts";
import { createSql, type Sql } from "../../../packages/infrastructure/db/client.ts";
import { createOperationalJobRepository } from "../../../packages/infrastructure/wasla/operational-job-repository.ts";
import { ok, type Result } from "../../../packages/shared/result/index.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const sql: Sql = createSql({ connectionString: DATABASE_URL ?? "" });
const lifecycle = createFulfillmentLifecycle(createOperationalJobRepository(sql));

/**
 * بوابةُ المخطَّطِ المؤجَّلِ — كما في `wasla-fulfillment-lifecycle.test.ts`.
 *
 * كانَ هذا الملفُّ يرمي عندَ غيابِ `TEST_DATABASE_URL`، فيُسقِطُ `bun test`
 * العاديُّ جريتَه كلَّها بخطأٍ في ملفٍّ متخطّى عندَ غيرِه. والفشلُ الزائفُ أسوأُ
 * من التخطّي: يُخفي حكمَ الدليلِ الصحيحَ (لا قاعدةَ اختبارٍ ⇒ لا قياس) ويُدرَّبُ
 * القارئَ على تجاهُلِ الأحمر. فالبوابةُ تفحصُ المخطَّطَ نفسَه لا وجودَ المتغيّرِ
 * وحدَه، وتتخطّى بعلةٍ مقروءةٍ حين يغيب.
 */
let identityLinkSchemaPresent = false;
if (DATABASE_URL !== undefined) {
  const probe = createSql({ connectionString: DATABASE_URL });
  try {
    const rows = await probe<{ present: boolean }[]>`
      select (to_regclass('public.move_event_outbox') is not null
              and to_regprocedure('public.enqueue_move_identity_linked(text,text,text,text,text,text,timestamptz)') is not null
              and to_regprocedure('public.enqueue_move_event(text,text,jsonb,text,text,text,text)') is not null) as present`;
    identityLinkSchemaPresent = rows[0]?.present === true;
  } finally {
    await probe.end({ timeout: 5 });
  }
}
const describeOnIdentityLink = identityLinkSchemaPresent ? describe : describe.skip;
if (DATABASE_URL !== undefined && !identityLinkSchemaPresent) {
  console.warn(
    "⚠️  اختباراتُ ربطِ الهويّةِ مُتخطّاة: القاعدةُ لا تحملُ هجرةَ I1 " +
      "(move_event_outbox · enqueue_move_identity_linked). طبِّق هجراتِ " +
      "deferred/core-integration/migrations على قاعدةِ الاختبارِ لتفعيلِها.",
  );
}

const CANONICAL_CODE = "WSL-7Q2M-9XKD-E";

interface EnqueueResult {
  readonly ok: boolean;
  readonly enqueued?: boolean;
  readonly dedup_key?: string;
  readonly error?: string;
  readonly channel?: string;
}

async function enqueue(
  legacyId: string,
  channelType = "telegram",
  externalId = "812345678",
  displayName: string | null = "سالم",
  waslaCode: string | null = CANONICAL_CODE,
  correlationId = "corr-i1",
  linkedAt = "2026-12-04T09:00:00.000Z",
): Promise<EnqueueResult> {
  const rows = await sql<{ result: EnqueueResult }[]>`
    select enqueue_move_identity_linked(
      ${legacyId}, ${channelType}, ${externalId}, ${displayName}, ${waslaCode},
      ${correlationId}, ${linkedAt}::timestamptz
    ) as result`;
  const row = rows[0];
  if (row === undefined) throw new Error("لا صفَّ عائداً من الدالّة");
  return row.result;
}

interface Row {
  readonly event_type: string;
  readonly entity_type: string;
  readonly entity_id: string;
  readonly dedup_key: string;
  readonly payload: Record<string, unknown>;
}

if (identityLinkSchemaPresent) {
  beforeEach(async () => {
    await sql`truncate table move_event_outbox, core_event_inbox, operational_jobs restart identity cascade`;
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });
}

describeOnIdentityLink("move.identity.linked — الإيداع والحرس", () => {
  it("يُودِع صفّاً واحداً صحيح الحقول", async () => {
    const result = await enqueue("4711");
    expect(result).toMatchObject({ ok: true, enqueued: true });
    expect(result.dedup_key).toBe("move.identity.linked:4711");

    const rows = await sql<Row[]>`select * from move_event_outbox`;
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row === undefined) throw new Error("لا صفَّ في الطابور");
    expect(row.event_type).toBe("move.identity.linked");
    expect(row.entity_type).toBe("identity");
    expect(row.entity_id).toBe("4711");
    expect(row.payload).toEqual({
      legacy_id: "4711",
      channel_type: "telegram",
      external_id: "812345678",
      display_name: "سالم",
      wasla_code: CANONICAL_CODE,
      linked_at: "2026-12-04T09:00:00.000Z",
    });
  });

  it("الإعادة لا تُضاعِف الصفّ — الحرس في القيد", async () => {
    expect((await enqueue("4711")).enqueued).toBe(true);
    expect((await enqueue("4711")).enqueued).toBe(false);
    const rows = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox`;
    expect(rows[0]?.count ?? "MISSING").toBe("1");
  });

  it("إنسان آخر يُودِع صفّه هو — المفتاح لكل إنسان لا لكل حدث", async () => {
    await enqueue("4711");
    await enqueue("4712", "web", "a@b.c", null, null);
    const rows = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox`;
    expect(rows[0]?.count ?? "MISSING").toBe("2");
  });

  it("يرفض قناةً خارج مفردات CORE بلا أثر في الطابور", async () => {
    const result = await enqueue("4711", "pigeon");
    expect(result).toMatchObject({ ok: false, error: "UNKNOWN_CHANNEL", channel: "pigeon" });
    const rows = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox`;
    expect(rows[0]?.count ?? "MISSING").toBe("0");
  });

  it("يرفض رمزاً حرفُ تحقّقِه خاطئ قبل أن يُشحَن إلى CORE", async () => {
    const result = await enqueue("4711", "telegram", "812345678", null, "WSL-7Q2M-9XKD-A");
    expect(result).toMatchObject({ ok: false, error: "NON_CANONICAL_WASLA_CODE" });
    const rows = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox`;
    expect(rows[0]?.count ?? "MISSING").toBe("0");
  });

  it("يرفض معرّفات فارغةً وارتباطاً بلا معرّف", async () => {
    expect(await enqueue("   ")).toMatchObject({ ok: false, error: "LEGACY_ID_REQUIRED" });
    expect(await enqueue("4711", "telegram", "  ")).toMatchObject({
      ok: false,
      error: "EXTERNAL_ID_REQUIRED",
    });
    expect(await enqueue("4711", "telegram", "812345678", null, null, " ")).toMatchObject({
      ok: false,
      error: "CORRELATION_ID_REQUIRED",
    });
  });

  it("القيد يمنع نوعاً خامساً غير مُعلَن", async () => {
    let refused = false;
    try {
      await sql`
        insert into move_event_outbox (event_id, event_type, entity_id, payload, correlation_id, dedup_key)
        values (gen_random_uuid(), 'move.identity.unlinked', '4711', '{}'::jsonb, 'c', 'k-1')`;
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });
});

describeOnIdentityLink("الناقل الإنتاجي يحمل النوع الرابع", () => {
  it("deliverOnce يُسلِّم الحدث ويُغلق الصفّ", async () => {
    await enqueue("4711");
    const shipped: EventEnvelope[] = [];
    const shipper: MoveEventShipper = {
      ship: async (envelope) => {
        shipped.push(envelope);
        return ok<{ firstDelivery: boolean }>({ firstDelivery: true }) as Result<
          { firstDelivery: boolean },
          never
        >;
      },
    };

    const delivered = await lifecycle.deliverOnce(shipper);
    expect(delivered.ok).toBe(true);
    if (!delivered.ok) return;
    expect(delivered.value?.verdict).toBe("delivered");
    expect(delivered.value?.eventType).toBe("move.identity.linked");

    expect(shipped).toHaveLength(1);
    const envelope = shipped[0];
    if (envelope === undefined) throw new Error("لم يُشحَن مغلَّف");
    expect(validateEnvelope(envelope)).toEqual([]);
    expect(envelope.entity_type).toBe("identity");
    expect(envelope.producer).toBe("wasla-move");

    const open = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox where delivered_at is null`;
    expect(open[0]?.count ?? "MISSING").toBe("0");
  });
});

describeOnIdentityLink("مرآةُ حرفِ التحقّقِ في SQL تطابق الشيفرة على المتّجهات", () => {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

  async function sqlSays(code: string): Promise<boolean> {
    const rows = await sql<{ ok: boolean }[]>`
      select i1_wasla_code_is_canonical(${code}) as ok`;
    return rows[0]?.ok ?? false;
  }

  it("كل رمز قانوني في المتّجهات: SQL يقول نعم كما تقول الشيفرة", async () => {
    for (const vector of vectors.parse_ok) {
      expect(isCanonicalWaslaCode(vector.canonical)).toBe(true);
      expect(await sqlSays(vector.canonical)).toBe(true);
    }
  });

  it("حرفُ تحقّقٍ مُبدَّلٌ: SQL يرفض كما ترفض الشيفرة (٣٢ احتمالاً لكل حمولة)", async () => {
    for (const vector of vectors.parse_ok) {
      const canonical = vector.canonical;
      const head = canonical.slice(0, -1);
      const actual = canonical.slice(-1);
      for (const candidate of alphabet) {
        if (candidate === actual) continue;
        const mutated = head + candidate;
        expect(isCanonicalWaslaCode(mutated)).toBe(false);
        expect(await sqlSays(mutated)).toBe(false);
      }
    }
  });

  it("الشكلُ المكسورُ يُرفَضُ في الطرفَين", async () => {
    for (const bad of ["", "WSL-0000-0000", "WSL-0000-0000-00", "WSL-OOOO-OOOO-O", "0000-0000-0"]) {
      expect(isCanonicalWaslaCode(bad)).toBe(false);
      expect(await sqlSays(bad)).toBe(false);
    }
  });
});
