#!/usr/bin/env bun
/**
 * الغرض: **أمرُ مصالحةِ ربطِ الهويّة** (`P-1.7`): كلُّ مستخدمٍ سُلِّمَ طلبُ ربطِه إلى CORE
 *    ولم يُملأ `core_identity_id` عندَنا بعدَ المهلة، يُعادُ إيداعُ طلبِه بمفتاحٍ جديدٍ،
 *    فيُجيبُ CORE ثانيةً بالهويّةِ نفسِها (ADR 0024 §6 في wasla-core). المنطقُ كلُّه في
 *    دالّةِ القاعدةِ `reconcile_core_identity_links` (هجرةُ
 *    `deferred/core-integration/.../20261214120000_p17_core_identity_linked.sql`)؛ وهذا
 *    الأمرُ يُناديها مرّةً ويطبعُ حصيلتَها JSON.
 *
 * الحالة: منفّذ فعلياً — 2026-12-06. **يدويٌّ** (`bun run reconcile:core-identity-links`)
 *    على قاعدةٍ تحملُ هجراتِ التكاملِ المؤجَّلة؛ وجدولتُه في العاملِ قرارُ تشغيلٍ يتبعُ
 *    تفعيلَ الربطِ نفسَه (ADR-W04). لا يُنشئُ ربطاً لمن لم يبدأْه، ولا يُعيدُ طلباً ميّتاً.
 * ينتمي إلى: scripts
 *
 * المتغيّرات: `DATABASE_URL` (مطلوب) · `RECONCILE_OLDER_THAN` (افتراضيّاً `15 minutes`) ·
 *    `RECONCILE_LIMIT` (100) · `RECONCILE_MAX_REQUESTS` (6).
 */

import { randomUUID } from "node:crypto";
import { createSql } from "../packages/infrastructure/db/client.ts";

const url = process.env.DATABASE_URL;
if (url === undefined || url.trim() === "") {
  process.stderr.write("✗ DATABASE_URL مطلوب\n");
  process.exit(64);
}
const olderThan = process.env.RECONCILE_OLDER_THAN ?? "15 minutes";
const limit = Number(process.env.RECONCILE_LIMIT ?? "100");
const maxRequests = Number(process.env.RECONCILE_MAX_REQUESTS ?? "6");
const correlationId = `reconcile-core-identity:${randomUUID()}`;

const sql = createSql({ connectionString: url });
try {
  const rows = await sql<{ result: Record<string, unknown> }[]>`
    select reconcile_core_identity_links(
      ${correlationId}, ${olderThan}::interval, ${limit}::integer, ${maxRequests}::integer
    ) as result`;
  const result = rows[0]?.result ?? { ok: false, error: "NO_RESULT" };
  process.stdout.write(`${JSON.stringify({ correlation_id: correlationId, ...result })}\n`);
  process.exitCode = result.ok === true ? 0 : 1;
} finally {
  await sql.end({ timeout: 5 });
}
