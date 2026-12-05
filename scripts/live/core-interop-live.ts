#!/usr/bin/env bun
/**
 * الغرض: **تشغيلُ الطريقَينِ بين MOVE وCORE على خادمِ CORE حقيقيٍّ** — لا على
 *    `fetch` مزدوجٍ يُطبِّقُ العقدَ المكتوب. يقيسُ ثلاثَ حقائقَ لا تقيسُها
 *    الاختباراتُ المعزولة:
 *      (١) مغلَّفٌ يُودِعُه CORE نفسُه (لا نُركِّبُه نحن) يعبرُ HTTPS ويُوقَّعُ
 *          بـ`HMAC-SHA256`، فيقبلُه بابُنا الحقيقيُّ ويُقيَّدُ في
 *          `operational_jobs` بقاعدةٍ حقيقيّة.
 *      (٢) `coreEventShipper` الحقيقيُّ يُوصِلُ ما في `move_event_outbox` إلى
 *          `POST /v1/events` على CORE الحقيقيِّ فيُقبَلُ `202`، والصفُّ يُغلَقُ
 *          مُسلَّماً — أي أنّ العقدَ المنقولَ مُطابِقٌ لِما يقبلُه CORE فعلاً.
 *      (٣) إعادةُ إرسالِ الحدثِ نفسِه لا تُنشئُ مهمّةً ثانيةً (إسلامُ CORE
 *          وإسلامُنا معاً).
 * الحالة: منفّذ فعلياً — 2026-12-04 · يُغلقُ ما كانَ محجوباً بـ`DEP-CORE-007`
 *    (لا بيئةَ CORE ولا رمزَ خدمةٍ لـMOVE). يُشغَّلُ بأمرٍ واحدٍ ويُخرِجُ تقريراً
 *    JSON؛ ولا يُدَّعى أنَّه جزءٌ من `bun run ci` — يحتاجُ خادمَيْنِ وقاعدة.
 * ينتمي إلى: scripts/live
 * يُستخدم من: `bun run live:core-interop` (دليلُ التشغيلِ في
 *    `docs/wasla-pro/08-live-interop.md`).
 * ملاحظات مستقبلية: التوقيعُ المحلّيُّ يُولَّدُ عندَ التشغيلِ في مجلَّدٍ مؤقّتٍ ولا
 *    يُكتَبُ في المستودع؛ و`NODE_TLS_REJECT_UNAUTHORIZED` مطلوبٌ في عمليةِ
 *    الـrelay وحدَها لأنَّ الشهادةَ ذاتيّةٌ — في الإنتاجِ شهادةٌ حقيقيّةٌ ولا يُستعملُ
 *    هذا المتغيّرُ ألبتّةَ.
 *
 * ## لماذا لا يُقاسُ هذا باختبارِ وحدةٍ
 *
 * اختبارُ الوحدةِ يقيسُ **فهمَنا** للعقد. وهذا يقيسُ **العقدَ نفسَه**: هل يقبلُ
 * CORE ما نُرسِلُه، وهل يُرسِلُ CORE ما يقبلُه بابُنا. والفجوةُ بينَ الفهمِ
 * والحقيقةِ هيَ بالضبطِ ما يبقى مخفيّاً حينَ لا يوجدُ نظامٌ ثانٍ حقيقيٌّ على الطرفِ
 * الآخر — وقد بقيت مخفيّةً فعلاً حتى اليومِ بهذا السببِ المدوَّن.
 *
 * ## ما لا يُثبِتُه
 *
 * لا يُثبِتُ أنّ التسليمَ ينجحُ تحتَ حملٍ أو انقطاعِ شبكةٍ (ذاكَ شأنُ اختبارِ
 * الصمود)، ولا أنّ مفاتيحَ الإنتاجِ مضبوطةٌ (ذاكَ شأنُ المالكِ). يُثبِتُ أنّ
 * الوصلَ قائمٌ اليومَ بالبايتاتِ والتوقيعِ والحالةِ المخزَّنة.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CORE_EVENT_INTAKE_PATH,
  createCoreEventIntakeRoutes,
} from "../../apps/gateway/src/routes/core-event-intake.ts";
import { createFulfillmentLifecycle } from "../../packages/application/wasla/fulfillment-lifecycle.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createCoreEventShipper } from "../../packages/infrastructure/wasla/core-event-shipper.ts";
import { createOperationalJobRepository } from "../../packages/infrastructure/wasla/operational-job-repository.ts";

const CORE_BASE_URL = process.env.CORE_BASE_URL ?? "http://localhost:8080";
const MOVE_TOKEN = required("CORE_MOVE_TOKEN");
const MARKET_TOKEN = required("CORE_MARKET_TOKEN");
const OPERATOR_TOKEN = required("CORE_OPERATOR_TOKEN");
const SIGNING_SECRET = required("CORE_INBOUND_SIGNING_SECRET");
const DATABASE_URL = required("MOVE_DATABASE_URL");
const ORGANIZATION_ID = required("CORE_ORGANIZATION_ID");
const PORT = Number(process.env.MOVE_INTAKE_PORT ?? "8443");
const ENDPOINT = `https://localhost:${PORT}${CORE_EVENT_INTAKE_PATH}`;
const SUBSCRIBER = "wasla-move-live";

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    process.stderr.write(`✗ ${name} مطلوبٌ لهذا التشغيل\n`);
    process.exit(64);
  }
  return value;
}

function uuid(): string {
  return crypto.randomUUID();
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
  init: { readonly method: string; readonly body?: unknown; readonly idempotencyKey?: string },
): Promise<{ readonly status: number; readonly body: unknown }> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  if (init.idempotencyKey !== undefined) headers["idempotency-key"] = init.idempotencyKey;
  const response = await fetch(`${CORE_BASE_URL.replace(/\/+$/, "")}${path}`, {
    method: init.method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    // يبقى النصُّ الخام — جسمٌ غيرُ JSON يُعرَضُ كما هو لا يُبتلَع.
  }
  return { status: response.status, body: parsed };
}

/** شهادةٌ ذاتيّةٌ لعمليةٍ محليّةٍ واحدة — تُولَّدُ الآنَ وتُحذَفُ بعدَ التشغيل. */
function selfSignedCertificate(): {
  readonly cert: string;
  readonly key: string;
  readonly dir: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "wasla-live-"));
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
  if (made.exitCode !== 0) {
    throw new Error(`openssl فَشِلَ: ${made.stderr.toString().slice(0, 200)}`);
  }
  chmodSync(key, 0o600);
  return { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8"), dir };
}

async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null>,
  timeoutMs = 20_000,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== null) return value;
    await Bun.sleep(250);
  }
  process.stdout.write(`… ${label}: لم يظهر خلال ${timeoutMs}ms\n`);
  return null;
}

async function main(): Promise<number> {
  const snowflake = uuid().slice(0, 8);
  const orderId = `live-order-${snowflake}`;
  const tls = selfSignedCertificate();
  const sql: Sql = createSql({ connectionString: DATABASE_URL });
  let server: ReturnType<typeof Bun.serve> | undefined;

  try {
    // صفرٌ — القاعدةُ نظيفةٌ: كلُّ قياسٍ يبدأُ من صفرٍ معروف.
    await sql`truncate table move_event_outbox, core_event_inbox, operational_jobs restart identity cascade`;

    const lifecycle = createFulfillmentLifecycle(createOperationalJobRepository(sql));
    const intake = createCoreEventIntakeRoutes({ signingSecret: SIGNING_SECRET, lifecycle });

    server = Bun.serve({
      port: PORT,
      tls: { cert: tls.cert, key: tls.key },
      fetch: (request) => intake.fetch(request),
    });

    // واحدٌ — تسجيلُ وجهةِ التسليمِ عندَ CORE بمفتاحِ مُشغِّلٍ حقيقيٍّ.
    const selfTest = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      tls: { rejectUnauthorized: false },
    } as RequestInit);
    record("الخادمُ المحلّيُّ يستقبلُ HTTPS", selfTest.status >= 200 && selfTest.status < 500, {
      status: selfTest.status,
    });

    const subscription = await core("/v1/event-subscriptions", OPERATOR_TOKEN, {
      method: "POST",
      body: {
        subscriber: SUBSCRIBER,
        event_type: "core.fulfillment.created",
        endpoint_url: ENDPOINT,
        signing_secret: SIGNING_SECRET,
      },
    });
    record("تسجيلُ اشتراكِ التسليمِ عندَ CORE", subscription.status === 201, subscription.body);
    if (subscription.status !== 201) return 1;

    // اثنان — MARKET يُنشئُ طلباً حقيقياً: CORE وحدَه يُنشئُ منه تنفيذاً.
    const orderEvent = uuid();
    const submitted = await core("/v1/events", MARKET_TOKEN, {
      method: "POST",
      body: {
        event_id: orderEvent,
        event_type: "market.order.created",
        version: 1,
        producer: "wasla-market",
        occurred_at: new Date().toISOString(),
        correlation_id: `live-${snowflake}`,
        causation_id: null,
        entity_type: "order",
        entity_id: orderId,
        payload: {
          order_id: orderId,
          organization_id: ORGANIZATION_ID,
          requested_service: "delivery",
          payment_authorization_id: null,
        },
      },
    });
    record("MARKET يُودِعُ market.order.created في CORE", submitted.status === 202, submitted.body);
    if (submitted.status !== 202) return 1;

    // ثلاثة — CORE يُنشئُ التنفيذَ ويُسلِّمُ توقيعَه إلى بابِنا: يُقيَّدُ في القاعدة.
    const job = await waitFor("مهمّةٌ واردةٌ من CORE", async () => {
      const rows = await sql<{ fulfillment_id: string; state: string }[]>`
        select fulfillment_id, state from operational_jobs order by created_at desc limit 1`;
      return rows[0] ?? null;
    });
    record("CORE ← MOVE: تنفيذٌ مُوقَّعٌ صارَ مهمّةً في القاعدة", job !== null, job);
    if (job === null) return 1;
    const fulfillmentId = job.fulfillment_id;

    const inbox = await sql<{ count: string }[]>`
      select count(*)::text as count from core_event_inbox where event_id is not null`;
    record("صندوقُ الواردِ قَيَّدَ الحدثَ المُستهلَك", Number(inbox[0]?.count ?? "0") >= 1, inbox[0]);

    // أربعة — MOVE يقبلُ المهمّةَ: حدثٌ صادرٌ يُكتَبُ في الصندوقِ ثمَّ يُشحَنُ
    // إلى CORE الحقيقيِّ بناقلِنا الحقيقيِّ، عبرَ دورةِ التسليمِ نفسِها التي
    // يعملُها العاملُ في الإنتاج — لا بنداءٍ مُختصَرٍ للاختبار.
    const accepted = await lifecycle.accept(fulfillmentId, `live-${snowflake}`, null);
    record("قبولُ المهمّةِ يُنتِجُ حدثاً صادراً", accepted.ok === true, accepted);

    const shipper = createCoreEventShipper({
      baseUrl: CORE_BASE_URL,
      bearerToken: MOVE_TOKEN,
    });
    const delivery = await lifecycle.deliverOnce(shipper);
    record(
      "MOVE → CORE: دورةُ التسليمِ الحقيقيّةُ أودَعَت الحدثَ وقَبِلَ CORE",
      delivery.ok && delivery.value?.verdict === "delivered",
      delivery,
    );
    const openRows = await sql<{ count: string }[]>`
      select count(*)::text as count from move_event_outbox where delivered_at is null`;
    record("لا صفَّ صادراً معلَّقاً بعدَ التسليم", Number(openRows[0]?.count ?? "1") === 0, openRows[0]);

    // خمسة — إعادةُ الحدثِ الواردِ نفسِه لا تُنشئُ مهمّةً ثانيةً.
    const before = await sql<
      { count: string }[]
    >`select count(*)::text as count from operational_jobs`;
    const replay = await core("/v1/events", MARKET_TOKEN, {
      method: "POST",
      body: {
        event_id: orderEvent,
        event_type: "market.order.created",
        version: 1,
        producer: "wasla-market",
        occurred_at: new Date().toISOString(),
        correlation_id: `live-${snowflake}`,
        causation_id: null,
        entity_type: "order",
        entity_id: orderId,
        payload: {
          order_id: orderId,
          organization_id: ORGANIZATION_ID,
          requested_service: "delivery",
          payment_authorization_id: null,
        },
      },
    });
    const replayBody = replay.body as { first_delivery?: boolean } | undefined;
    record(
      "إعادةُ إرسالِ الحدثِ نفسِه: CORE يقولُ ليسَ أوّلَ تسليمٍ",
      replay.status === 202 && replayBody?.first_delivery === false,
      replay.body,
    );
    const after = await sql<
      { count: string }[]
    >`select count(*)::text as count from operational_jobs`;
    record("ولا مهمّةَ ثانيةً في القاعدة", before[0]?.count === after[0]?.count, {
      before: before[0]?.count,
      after: after[0]?.count,
    });

    const failed = steps.filter((step) => !step.ok);
    process.stdout.write(
      `\n${JSON.stringify(
        { core: CORE_BASE_URL, fulfillment_id: fulfillmentId, steps, failures: failed.length },
        null,
        2,
      )}\n`,
    );
    return failed.length === 0 ? 0 : 1;
  } finally {
    server?.stop(true);
    await sql.end({ timeout: 5 });
    rmSync(tls.dir, { recursive: true, force: true });
  }
}

const code = await main();
process.exit(code);
