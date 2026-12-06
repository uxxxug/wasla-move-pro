#!/usr/bin/env bun
/**
 * الغرض: **قياسُ ربطِ الهويّةِ ذهاباً وإياباً حيّاً** (`P-1.7` · قرارُ المالكِ D-2 = أ):
 *    MOVE → CORE → MOVE على خادمِ CORE حقيقيٍّ وعاملِ تسليمِه (`relay`) وقاعدتَينِ
 *    حقيقيّتَين. يقيسُ ما لا تقيسُه الاختباراتُ المعزولة:
 *      (١) **موضعُ النداءِ الحقيقيُّ**: تسجيلُ عميلٍ بـ`createRiderDirectory` مُفعَّلَ
 *          الربطِ يُودِعُ `move.identity.linked` في معاملتِه — لا نداءٌ مُختصَر.
 *      (٢) الناقلُ الإنتاجيُّ يُسلِّمُه، وCORE يُنشئُ الإنسانَ برمزِ MOVE حرفاً.
 *      (٣) CORE يُصدِرُ `core.identity.linked` من صندوقِ صادرِه (سببُه حدثُنا)،
 *          والـrelay يُسلِّمُه مُوقَّعاً إلى بابِنا الحقيقيِّ على HTTPS، فيُملأُ
 *          `wasla_identities.core_identity_id` **بمعرّفِ CORE نفسِه** — ويُقاسُ الزمن.
 *      (٤) إعادةُ الحدثِ نفسِه إلى CORE: لا إنسانَ ثانياً ولا جوابَ ثانياً.
 *      (٥) المصالحةُ: جوابٌ «ضائعٌ» (يُمحى المعرّفُ عندَنا عمداً) ⇒
 *          `reconcile_core_identity_links` تُعيدُ الطلبَ، CORE يُجيبُ بالهويّةِ نفسِها
 *          بلا كتابة، والمعرّفُ يُملأُ ثانيةً — بلا إنسانٍ ثانٍ.
 *
 * الحالة: منفّذ فعلياً — 2026-12-06. ليسَ جزءاً من `bun run ci`: يحتاجُ خادمَ CORE
 *    وقاعدتَه. دليلُ التشغيلِ ونتائجُه المقيسةُ في `docs/wasla-pro/19-identity-link.md`.
 * ينتمي إلى: scripts/live
 *
 * ما لا يُثبِتُه: أنَّ الربطَ مُفعَّلٌ في الإنتاج — قاعدةُ المنتجِ لا تحملُ هجراتِ
 *    `deferred/core-integration` (O-7 · ADR-W04)، و`CORE_IDENTITY_LINK_ENABLED` غيرُ
 *    مضبوط. ولا يُثبِتُ مسارَ الرفضِ 409 حيّاً: ذاكَ مُختبَرٌ في CORE
 *    (`tests/identity-link-return.test.ts`) — الرفضُ لا يُصدِرُ شيئاً.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CORE_EVENT_INTAKE_PATH,
  createCoreEventIntakeRoutes,
} from "../../apps/gateway/src/routes/core-event-intake.ts";
import {
  createFulfillmentLifecycle,
  type EventEnvelope,
  type MoveEventShipper,
  type ShipReceipt,
} from "../../packages/application/wasla/fulfillment-lifecycle.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createRiderDirectory } from "../../packages/infrastructure/identity/directories.ts";
import { createCoreEventShipper } from "../../packages/infrastructure/wasla/core-event-shipper.ts";
import { createOperationalJobRepository } from "../../packages/infrastructure/wasla/operational-job-repository.ts";
import type { CityId } from "../../packages/shared/kernel/index.ts";
import type { Result } from "../../packages/shared/result/index.ts";

const CORE_BASE_URL = process.env.CORE_BASE_URL ?? "http://localhost:8080";
const MOVE_TOKEN = required("CORE_MOVE_TOKEN");
const OPERATOR_TOKEN = required("CORE_OPERATOR_TOKEN");
const SIGNING_SECRET = required("CORE_INBOUND_SIGNING_SECRET");
const MOVE_DATABASE_URL = required("MOVE_DATABASE_URL");
const CORE_DATABASE_URL = required("CORE_DATABASE_URL");
const PORT = Number(process.env.MOVE_INTAKE_PORT ?? "8443");
const ENDPOINT = `https://localhost:${PORT}${CORE_EVENT_INTAKE_PATH}`;
const SUBSCRIBER = "wasla-move-live-p17";
const CITY = "b1700000-0000-4000-8000-0000000000aa" as CityId;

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

async function core(
  path: string,
  token: string,
  init: { readonly method: string; readonly body?: unknown },
): Promise<{ readonly status: number; readonly body: unknown }> {
  const response = await fetch(`${CORE_BASE_URL.replace(/\/+$/, "")}${path}`, {
    method: init.method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    // يبقى النصُّ الخام.
  }
  return { status: response.status, body: parsed };
}

function selfSignedCertificate(): {
  readonly cert: string;
  readonly key: string;
  readonly dir: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "wasla-live-p17-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  const made = Bun.spawnSync([
    "openssl",
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    key,
    "-out",
    cert,
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost",
  ]);
  if (made.exitCode !== 0) throw new Error(`openssl فَشِلَ: ${made.stderr.toString().slice(0, 200)}`);
  chmodSync(key, 0o600);
  return { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8"), dir };
}

async function waitFor<T>(probe: () => Promise<T | null>, timeoutMs = 30_000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== null) return value;
    await Bun.sleep(100);
  }
  return null;
}

interface CoreIdentityRow {
  readonly identity_id: string;
  readonly legacy_id: string | null;
  readonly wasla_code: string | null;
}

async function coreIdentity(coreSql: Sql, externalId: string): Promise<CoreIdentityRow | null> {
  const rows = await coreSql<CoreIdentityRow[]>`
    select i.identity_id::text as identity_id, i.legacy_id, h.wasla_code
      from identity_link l
      join identity i on i.identity_id = l.identity_id
      left join identity_public_handle h on h.identity_id = i.identity_id
     where l.channel_type = 'telegram' and l.external_id = ${externalId}`;
  return rows[0] ?? null;
}

async function coreAnswers(
  coreSql: Sql,
  legacyId: string,
): Promise<readonly { causation_id: string; identity_id: string }[]> {
  return coreSql<{ causation_id: string; identity_id: string }[]>`
    select causation_id, payload ->> 'identity_id' as identity_id from outbox
     where event_type = 'core.identity.linked' and payload ->> 'legacy_id' = ${legacyId}
     order by created_at`;
}

async function coreIdentityCount(coreSql: Sql): Promise<number> {
  const rows = await coreSql<{ count: string }[]>`select count(*)::text as count from identity`;
  return Number(rows[0]?.count ?? "0");
}

async function moveCoreIdentityId(sql: Sql, userId: string): Promise<string | null> {
  const rows = await sql<{ core_identity_id: string | null }[]>`
    select core_identity_id::text as core_identity_id from wasla_identities where user_id = ${userId}`;
  return rows[0]?.core_identity_id ?? null;
}

async function main(): Promise<number> {
  const tls = selfSignedCertificate();
  const sql = createSql({ connectionString: MOVE_DATABASE_URL });
  const coreSql = createSql({ connectionString: CORE_DATABASE_URL });
  let server: ReturnType<typeof Bun.serve> | undefined;
  const timings: Record<string, number> = {};

  try {
    await sql`truncate table move_event_outbox, core_event_inbox restart identity cascade`;
    await sql`insert into cities (id, code, name_ar, name_en, is_active,
        telegram_support_group_id, telegram_escalation_group_id, telegram_unsubscribed_drivers_group_id)
      values (${CITY}, 'p17live', 'مدينة التجربة', 'Live City', true, -1001, -1002, -1003)
      on conflict (id) do nothing`;

    const lifecycle = createFulfillmentLifecycle(createOperationalJobRepository(sql));
    const intakeLog: { event: string; detail: unknown }[] = [];
    const intake = createCoreEventIntakeRoutes({
      signingSecret: SIGNING_SECRET,
      lifecycle,
      log: (event, detail) => {
        intakeLog.push({ event, detail });
      },
    });
    server = Bun.serve({
      port: PORT,
      tls: { cert: tls.cert, key: tls.key },
      fetch: (r) => intake.fetch(r),
    });

    // صفرٌ — اشتراكُ CORE في `core.identity.linked` موجَّهاً إلى بابِنا الحقيقيّ.
    const subscription = await core("/v1/event-subscriptions", OPERATOR_TOKEN, {
      method: "POST",
      body: {
        subscriber: SUBSCRIBER,
        event_type: "core.identity.linked",
        endpoint_url: ENDPOINT,
        signing_secret: SIGNING_SECRET,
      },
    });
    record(
      "اشتراكُ CORE في core.identity.linked مُسجَّلٌ (201، أو 409 من تشغيلٍ سابقٍ بالسرِّ نفسِه)",
      subscription.status === 201 || subscription.status === 409,
      subscription,
    );

    // واحدٌ — موضعُ النداءِ الحقيقيّ: تسجيلُ عميلٍ مُفعَّلَ الربط.
    const telegramId = `97${Date.now().toString().slice(-9)}`;
    const riders = createRiderDirectory(sql, { coreIdentityLink: true });
    const registered = await riders.register({
      telegramUserId: telegramId,
      cityId: CITY,
      fullName: "مستخدم ذهاب وإياب",
      language: "ar",
    });
    const users = await sql<{ id: string; wasla_code: string; core_identity_id: string | null }[]>`
      select u.id, wi.wasla_code, wi.core_identity_id::text as core_identity_id
        from users u join wasla_identities wi on wi.user_id = u.id
       where u.telegram_id = ${telegramId}::bigint`;
    const user = users[0];
    const outbox = await sql<{ event_id: string; dedup_key: string }[]>`
      select event_id::text as event_id, dedup_key from move_event_outbox
       where event_type = 'move.identity.linked' and entity_id = ${user?.id ?? ""}`;
    record(
      "التسجيلُ ثبَّتَ الهويّةَ والرمزَ وأودَعَ طلبَ ربطٍ واحداً في المعاملةِ نفسِها",
      registered.ok && user !== undefined && user.core_identity_id === null && outbox.length === 1,
      { user, outbox },
    );
    if (user === undefined || outbox[0] === undefined) return 1;
    const linkEventId = outbox[0].event_id;

    // اثنان — الناقلُ الإنتاجيُّ يُسلِّمُ إلى CORE.
    const realShipper = createCoreEventShipper({ baseUrl: CORE_BASE_URL, bearerToken: MOVE_TOKEN });
    let shipped: EventEnvelope | null = null;
    const capturing: MoveEventShipper = {
      ship: async (envelope): Promise<Result<ShipReceipt, never>> => {
        shipped = envelope;
        return (await realShipper.ship(envelope)) as unknown as Result<ShipReceipt, never>;
      },
    };
    const started = performance.now();
    const delivery = await lifecycle.deliverOnce(capturing);
    timings.move_to_core_delivered_ms = Math.round(performance.now() - started);
    record(
      "MOVE → CORE: الناقلُ الحقيقيُّ سلَّمَ وقَبِلَ CORE (202)",
      delivery.ok && delivery.value?.verdict === "delivered",
      delivery,
    );

    // ثلاثة — CORE أنشأ الإنسانَ برمزِ MOVE ومفتاحِه.
    const stored = await waitFor(() => coreIdentity(coreSql, telegramId));
    timings.core_identity_stored_ms = Math.round(performance.now() - started);
    record(
      "CORE أنشأ الهويّةَ: الرمزُ رمزُ MOVE حرفاً و legacy_id هوَ users.id",
      stored !== null && stored.wasla_code === user.wasla_code && stored.legacy_id === user.id,
      { stored, move: { user_id: user.id, wasla_code: user.wasla_code } },
    );
    if (stored === null) return 1;

    // أربعة — CORE أصدرَ الجوابَ بسببِ حدثِنا، ووصلَ فمُلِئَ المعرّف.
    const answers = await waitFor(async () => {
      const rows = await coreAnswers(coreSql, user.id);
      return rows.length > 0 ? rows : null;
    });
    record(
      "CORE أصدرَ core.identity.linked واحداً، causation_id = حدثُنا، identity_id = هويّتُه",
      answers?.length === 1 &&
        answers[0]?.causation_id === linkEventId &&
        answers[0]?.identity_id === stored.identity_id,
      { answers, link_event_id: linkEventId },
    );
    const filled = await waitFor(async () => {
      const value = await moveCoreIdentityId(sql, user.id);
      return value === null ? null : value;
    });
    timings.round_trip_core_identity_id_filled_ms = Math.round(performance.now() - started);
    record("CORE → MOVE: core_identity_id مُلِئَ بمعرّفِ CORE نفسِه", filled === stored.identity_id, {
      move_core_identity_id: filled,
      core_identity_id: stored.identity_id,
    });
    const inbox = await sql<
      { event_id: string; outcome: string | null; causation_id: string | null }[]
    >`
      select event_id::text as event_id, outcome, causation_id from core_event_inbox
       where event_type = 'core.identity.linked'`;
    // عاملُ CORE يُقيِّدُ «سُلِّمَ» بعدَ أن يُجيبَ بابُنا، فيُنتظَرُ تقييدُه لا يُفترَض.
    const delivered = await waitFor(async () => {
      const rows = await coreSql<
        { status: string; attempts: number; last_status: number | null }[]
      >`
        select d.status, d.attempts, d.last_status from event_delivery d
          join outbox o on o.event_id = d.event_id
          join event_subscription s on s.subscription_id = d.subscription_id
         where o.event_type = 'core.identity.linked' and o.payload ->> 'legacy_id' = ${user.id}
           and s.subscriber = ${SUBSCRIBER}`;
      return rows[0]?.status === "delivered" ? rows : null;
    });
    record(
      "صندوقُ الواردِ قيَّدَه applied وسببُه حدثُنا، وتسليمُ CORE delivered بردِّ 200",
      inbox.length === 1 &&
        inbox[0]?.outcome === "applied" &&
        inbox[0]?.causation_id === linkEventId &&
        delivered?.[0]?.last_status === 200,
      { inbox, delivered },
    );

    // خمسة — إعادةُ حدثِنا نفسِه إلى CORE: لا إنسانَ ولا جوابَ ثانياً.
    const identitiesBefore = await coreIdentityCount(coreSql);
    const replay =
      shipped === null
        ? null
        : await core("/v1/events", MOVE_TOKEN, { method: "POST", body: shipped });
    await Bun.sleep(3_000);
    const identitiesAfter = await coreIdentityCount(coreSql);
    const answersAfterReplay = await coreAnswers(coreSql, user.id);
    record(
      "إعادةُ الحدثِ نفسِه: 202 first_delivery=false، لا هويّةَ ثانيةً، لا جوابَ ثانياً",
      replay?.status === 202 &&
        (replay.body as { first_delivery?: boolean }).first_delivery === false &&
        identitiesBefore === identitiesAfter &&
        answersAfterReplay.length === 1,
      { replay, identitiesBefore, identitiesAfter, answers: answersAfterReplay.length },
    );

    // ستّة — المصالحة: جوابٌ «ضاع» ⇒ طلبٌ جديدٌ ⇒ CORE يُجيبُ بالهويّةِ نفسِها بلا كتابة.
    await sql`update wasla_identities set core_identity_id = null where user_id = ${user.id}`;
    await sql`update move_event_outbox set delivered_at = now() - interval '1 hour'
               where event_type = 'move.identity.linked' and entity_id = ${user.id}`;
    const reconciled = await sql<{ r: Record<string, unknown> }[]>`
      select reconcile_core_identity_links('live-p17-reconcile') as r`;
    const reconcileStart = performance.now();
    const redelivery = await lifecycle.deliverOnce(realShipper);
    const refilled = await waitFor(async () => moveCoreIdentityId(sql, user.id));
    timings.reconcile_round_trip_ms = Math.round(performance.now() - reconcileStart);
    const answersAfterReconcile = await coreAnswers(coreSql, user.id);
    const identitiesAfterReconcile = await coreIdentityCount(coreSql);
    record(
      "المصالحةُ: طلبٌ جديدٌ، CORE أجابَ بالهويّةِ نفسِها، المعرّفُ مُلِئَ ثانيةً، لا هويّةَ ثانية",
      reconciled[0]?.r.reenqueued === 1 &&
        redelivery.ok &&
        redelivery.value?.verdict === "delivered" &&
        refilled === stored.identity_id &&
        answersAfterReconcile.length === 2 &&
        answersAfterReconcile.every((a) => a.identity_id === stored.identity_id) &&
        identitiesAfterReconcile === identitiesAfter,
      {
        reconcile: reconciled[0]?.r,
        refilled,
        answers: answersAfterReconcile,
        identities: identitiesAfterReconcile,
      },
    );

    const failures = steps.filter((step) => !step.ok).length;
    process.stdout.write(
      `\n${JSON.stringify(
        {
          core: CORE_BASE_URL,
          user_id: user.id,
          identity_id: stored.identity_id,
          timings,
          steps,
          failures,
          intakeLog,
        },
        null,
        2,
      )}\n`,
    );
    return failures === 0 ? 0 : 1;
  } finally {
    server?.stop(true);
    await sql.end({ timeout: 5 });
    await coreSql.end({ timeout: 5 });
    rmSync(tls.dir, { recursive: true, force: true });
  }
}

const code = await main();
process.exit(code);
