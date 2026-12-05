#!/usr/bin/env bun
/**
 * الغرض: **قياسُ ربطِ الهويّةِ حيّاً** — `move.identity.linked` من طابورِ MOVE إلى
 *    هويّةٍ مُخزَّنةٍ في CORE، على خادمِ CORE حقيقيٍّ وقاعدةِ CORE حقيقيّة.
 *    يُثبِتُ ما لا تُثبِتُه الاختباراتُ المعزولةُ:
 *      (١) أنّ CORE **يقبلُ** حدثَنا ويُنشئُ الإنسانَ منه — لا يُرفَضُ بمخالفةِ
 *          عقدٍ ولا بقناةٍ خارجَ مفرداتِه.
 *      (٢) أنّ **رمزَ وصلةَ الذي أصدرَتْه MOVE يُخزَّنُ كما هوَ**: لم يُعَدْ
 *          إصدارُه ولم يتغيّرْ حرفٌ منه — وهذا هوَ وعدُ الشبكةِ الذي يُكسَرُ صامتاً
 *          لو أُعيدَ توليدُه عندَ الربط.
 *      (٣) أنّ `legacy_id` صارَ مفتاحَ MOVE عندَ CORE (`identity.legacy_id`)،
 *          فيصيرُ للإنسانِ اسمانِ لا هويّتان.
 *      (٤) أنّ إعادةَ إرسالِ الحدثِ نفسِه لا تُنشئُ إنساناً ثانياً (إسلامُ CORE).
 *
 * الحالة: منفّذ فعلياً — 2026-12-05. يُشغَّلُ بأمرٍ واحدٍ ويُخرِجُ JSON؛ وليسَ
 *    جزءاً من `bun run ci` لأنّه يحتاجُ خادمَ CORE وقاعدتَه.
 * ينتمي إلى: scripts/live
 * يُستخدم من: `bun run live:core-identity-link` (الدليلُ في
 *    `docs/wasla-pro/19-identity-link.md`).
 *
 * ## لماذا يُقرأُ من قاعدةِ CORE لا من واجهتِه
 *
 * لأنّ الواجهةَ لا تُظهِرُ `wasla_code` ولا `legacy_id` — تُعيدُ معرّفاتٍ فقط.
 * والادّعاءُ المقيسُ هنا هوَ **ما خُزِّن**، فموضعُ قياسِه الجدولُ. وقراءةُ القاعدةِ
 * للتحقّقِ لا للكتابة: هذا السكربتُ **لا يكتُبُ في CORE** إلّا بالحدثِ نفسِه عبرَ
 * البابِ الرسميِّ (`POST /v1/events`).
 *
 * ## ما لا يُثبِتُه
 *
 * لا يُثبِتُ أنّ الربطَ يجري تلقائياً في الإنتاج: الدالّةُ `link_wasla_identity_to_core`
 * موجودةٌ ولا مُناديَ لها من مسارِ التطبيقِ بعد (يحتاجُ قرارَ مالكٍ، `R-13`).
 * ولا يُثبِتُ إعادةَ كتابةِ `core_identity_id` في MOVE: لا حدثَ عودةٍ في عقدِ CORE.
 */

import {
  createFulfillmentLifecycle,
  type EventEnvelope,
  type MoveEventShipper,
  type ShipReceipt,
} from "../../packages/application/wasla/fulfillment-lifecycle.ts";
import { isCanonicalWaslaCode } from "../../packages/domain/identity/wasla-code.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createCoreEventShipper } from "../../packages/infrastructure/wasla/core-event-shipper.ts";
import { createOperationalJobRepository } from "../../packages/infrastructure/wasla/operational-job-repository.ts";
import type { Result } from "../../packages/shared/result/index.ts";

const CORE_BASE_URL = process.env.CORE_BASE_URL ?? "http://localhost:8080";
const CORE_MOVE_TOKEN = required("CORE_MOVE_TOKEN");
const MOVE_DATABASE_URL = required("MOVE_DATABASE_URL");
const CORE_DATABASE_URL = required("CORE_DATABASE_URL");

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    process.stderr.write(`✗ ${name} مطلوبٌ لهذا التشغيل\n`);
    process.exit(64);
  }
  return value;
}

type Step = { readonly name: string; readonly ok: boolean; readonly detail: unknown };
const steps: Step[] = [];
function record(name: string, ok: boolean, detail: unknown): void {
  steps.push({ name, ok, detail });
  process.stdout.write(`${ok ? "✓" : "✗"} ${name}\n`);
}

/** رمزُ وصلةَ صالحٌ مُولَّدٌ من قاعدةِ الإصدارِ نفسِها — لا من قائمةٍ محفورة. */
function canonicalCode(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let payload = "";
  for (const byte of bytes) payload += alphabet[byte % 32] as string;
  // حرفُ تحقّقٍ Luhn mod 32 — نفسُ قاعدةِ `waslaCheckCharacter`.
  let factor = 2;
  let sum = 0;
  for (let i = payload.length - 1; i >= 0; i -= 1) {
    const codePoint = alphabet.indexOf(payload[i] as string);
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 32) + (addend % 32);
    sum += addend;
  }
  const check = alphabet[(32 - (sum % 32)) % 32] as string;
  return `WSL-${payload.slice(0, 4)}-${payload.slice(4, 8)}-${check}`;
}

interface EnqueueResult {
  readonly ok: boolean;
  readonly enqueued?: boolean;
  readonly dedup_key?: string;
  readonly error?: string;
}

async function enqueue(
  sql: Sql,
  legacyId: string,
  externalId: string,
  waslaCode: string | null,
  correlationId: string,
): Promise<EnqueueResult> {
  const rows = await sql<{ result: EnqueueResult }[]>`
    select enqueue_move_identity_linked(
      ${legacyId}, 'telegram', ${externalId}, 'مستخدم تجربة حيّة', ${waslaCode},
      ${correlationId}
    ) as result`;
  const row = rows[0];
  if (row === undefined) throw new Error("الدالّةُ لم تُعِدْ صفّاً");
  return row.result;
}

/** القاعدةُ الحقيقيّةُ تُخزِّنُ ما خُزِّن — لا ما نأمُلُ. */
interface CoreIdentityRow {
  readonly identity_id: string;
  readonly legacy_id: string | null;
  readonly source_system: string | null;
  readonly wasla_code: string | null;
  readonly external_id: string;
}

async function coreIdentity(core: Sql, externalId: string): Promise<CoreIdentityRow | null> {
  const rows = await core<CoreIdentityRow[]>`
    select i.identity_id::text as identity_id,
           i.legacy_id,
           i.source_system,
           h.wasla_code,
           l.external_id
      from identity_link l
      join identity i on i.identity_id = l.identity_id
      left join identity_public_handle h on h.identity_id = i.identity_id
     where l.channel_type = 'telegram' and l.external_id = ${externalId}`;
  return rows[0] ?? null;
}

async function waitFor<T>(probe: () => Promise<T | null>, timeoutMs: number): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  let last: T | null = null;
  while (Date.now() < deadline) {
    last = await probe();
    if (last !== null) return last;
    await Bun.sleep(250);
  }
  return last;
}

async function coreIdentityCount(core: Sql): Promise<number> {
  const rows = await core<{ count: string }[]>`select count(*)::text as count from identity`;
  return Number(rows[0]?.count ?? "0");
}

async function main(): Promise<number> {
  const snowflake = crypto.randomUUID().slice(0, 8);
  const legacyId = `live-user-${snowflake}`;
  const externalId = `9${Date.now().toString().slice(-9)}`;
  const correlationId = `live-i1-${snowflake}`;
  const waslaCode = canonicalCode();

  const sql = createSql({ connectionString: MOVE_DATABASE_URL });
  const core = createSql({ connectionString: CORE_DATABASE_URL });
  let shipped: EventEnvelope | null = null;

  try {
    await sql`truncate table move_event_outbox restart identity cascade`;

    // صفرٌ — الرمزُ الذي سنُرسِلُه صالحٌ بقيدِنا: لا يُقاسُ قبولُ CORE برمزٍ مكسور.
    // والفحصُ بمُدقِّقِنا الحقيقيِّ لا بتصريحٍ: مولِّدُ السكربتِ لو أخطأَ لحرفٍ واحدٍ
    // لصارَ كلُّ ما بعدَه يقيسُ رمزاً مردوداً ويُسمّيه نجاحاً.
    record("الرمزُ المولَّدُ قانونيٌّ بقيدِ MOVE", isCanonicalWaslaCode(waslaCode), {
      wasla_code: waslaCode,
    });

    // واحدٌ — رمزٌ بحرفِ تحقّقٍ خاطئٍ يُرَدُّ عندَنا ولا يبلغُ الطابورَ.
    const rejected = await enqueue(
      sql,
      `${legacyId}-bad`,
      `${externalId}0`,
      `${waslaCode.slice(0, -1)}${waslaCode.endsWith("Z") ? "Y" : "Z"}`,
      correlationId,
    );
    const afterReject = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox`;
    record(
      "رمزٌ بحرفِ تحقّقٍ خاطئ: يُرَدُّ ولا صفَّ في الطابور",
      rejected.ok === false && afterReject[0]?.count === "0",
      { rejected, outbox: afterReject[0]?.count },
    );

    // اثنان — الإيداعُ الصحيحُ ثمَّ الإعادةُ (لا صفَّ ثانياً).
    const first = await enqueue(sql, legacyId, externalId, waslaCode, correlationId);
    const second = await enqueue(sql, legacyId, externalId, waslaCode, correlationId);
    record(
      "الإيداعُ صارَ مرّةً واحدةً والإعادةُ لم تُضاعِف",
      first.enqueued === true && second.enqueued === false,
      {
        first,
        second,
      },
    );

    // ثلاثة — التسليمُ بالناقلِ الإنتاجيِّ: لا بنداءٍ مُختصَرٍ للاختبار.
    const realShipper = createCoreEventShipper({
      baseUrl: CORE_BASE_URL,
      bearerToken: CORE_MOVE_TOKEN,
    });
    const capturing: MoveEventShipper = {
      ship: async (envelope): Promise<Result<ShipReceipt, never>> => {
        shipped = envelope;
        return (await realShipper.ship(envelope)) as unknown as Result<ShipReceipt, never>;
      },
    };
    const lifecycle = createFulfillmentLifecycle(createOperationalJobRepository(sql));
    const delivery = await lifecycle.deliverOnce(capturing);
    record(
      "MOVE → CORE: الناقلُ الحقيقيُّ سلَّمَ الحدثَ وقَبِلَ CORE",
      delivery.ok && delivery.value?.verdict === "delivered",
      delivery,
    );

    // أربعة — ما خُزِّنَ في CORE: الرمزُ نفسُه، والمفتاحُ نفسُه، ونفسُ الإنسان.
    // والاستهلاكُ عندَ CORE **غيرُ متزامنٍ** مع الإيداعِ: العاملُ يلتقطُ الحدثَ في
    // شوطِه التالي، فلا يُقاسُ «خُلِقَ؟» في اللحظةِ نفسِها بل بانتظارٍ محدودٍ
    // يُصرِّحُ بمهلةٍ إن لم يظهر — والانتظارُ لا يُحوِّلُ الفشلَ نجاحاً.
    const stored = await waitFor(async () => coreIdentity(core, externalId), 20_000);
    record("CORE أنشأ الإنسانَ من الحدثِ وربطَه بالقناة", stored !== null, stored);
    record("الرمزُ المخزَّنُ هوَ رمزُ MOVE حرفاً — لم يُعَدْ إصدارُه", stored?.wasla_code === waslaCode, {
      sent: waslaCode,
      stored: stored?.wasla_code ?? null,
    });
    record("legacy_id المخزَّنُ هوَ مفتاحُ MOVE الداخليّ", stored?.legacy_id === legacyId, {
      sent: legacyId,
      stored: stored?.legacy_id ?? null,
    });
    record("مصدرُ الإنسانِ مُسجَّلٌ كـwasla-move", stored?.source_system === "wasla-move", {
      source_system: stored?.source_system ?? null,
    });

    // خمسة — إعادةُ إرسالِ الحدثِ نفسِه: إسلامُ CORE لا يُنشئُ إنساناً ثانياً.
    const before = await coreIdentityCount(core);
    const replay = await (async () => {
      if (shipped === null) return null;
      const response = await fetch(`${CORE_BASE_URL.replace(/\/+$/, "")}/v1/events`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${CORE_MOVE_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(shipped),
      });
      const text = await response.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        // يبقى النصُّ الخام.
      }
      return { status: response.status, body };
    })();
    const after = await coreIdentityCount(core);
    const replayBody = replay?.body as { first_delivery?: boolean } | undefined;
    record(
      "إعادةُ الإرسالِ: CORE يقولُ ليسَ أوّلَ تسليمٍ ولا إنسانَ ثانياً",
      replay?.status === 202 && replayBody?.first_delivery === false && before === after,
      { replay, before, after },
    );

    const failures = steps.filter((step) => !step.ok).length;
    process.stdout.write(
      `\n${JSON.stringify(
        { core: CORE_BASE_URL, legacy_id: legacyId, wasla_code: waslaCode, steps, failures },
        null,
        2,
      )}\n`,
    );
    return failures === 0 ? 0 : 1;
  } finally {
    await sql.end({ timeout: 5 });
    await core.end({ timeout: 5 });
  }
}

const code = await main();
process.exit(code);
