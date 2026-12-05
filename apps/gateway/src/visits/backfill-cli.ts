/**
 * الغرض: `WR-58` (ADR 0320) — استيرادُ ما قبلَ النشرِ مرّةً واحدةً: سجلُّ nginx التطبيقِ المصغَّرِ
 *   (زوّارُ الموقع) وصفوفُ `telegram_update_jobs` (زوّارُ بوتَي الراكبِ والسائق) إلى عدّاداتِ الزوّار.
 * الحالة: منفّذ فعلياً — 2026-11-22.
 * ينتمي إلى: apps/gateway/src/visits
 *
 * يُشغَّلُ داخلَ حاويةِ البوّابةِ (البيئةُ نفسُها: Redis وسرُّ الجلسة) والمدخلُ من stdin:
 *
 *   docker logs wasla-miniapp-1 2>&1 | docker exec -i <gateway> bun apps/gateway/src/visits/backfill-cli.ts site --before <ISO>
 *   psql … -At -F' ' -c "select bot, actor, created_at" | docker exec -i <gateway> bun … bots --before <ISO>
 *
 * `--before` إلزاميٌّ: وقتُ بدءِ العدِّ الحيِّ، فلا تُعَدُّ زيارةٌ مرّتين. ولا يطبعُ هويّةً.
 */

import {
  botChannelOf,
  botVisitorIdentity,
  visitorHashKey,
} from "../../../../packages/application/visits/visitor-counts.ts";
import { createStructuredLogger } from "../../../../packages/infrastructure/observability/structured-log.ts";
import { createUpstashRedis } from "../../../../packages/infrastructure/redis/upstash.ts";
import { createRedisVisitCounterStore } from "../../../../packages/infrastructure/visits/visit-counter-store.ts";
import { recordSiteVisit } from "../routes/internal-site-visit.ts";

const MONTHS: Record<string, string> = {
  Jan: "01",
  Feb: "02",
  Mar: "03",
  Apr: "04",
  May: "05",
  Jun: "06",
  Jul: "07",
  Aug: "08",
  Sep: "09",
  Oct: "10",
  Nov: "11",
  Dec: "12",
};

/** سطرُ `combined` مع `$http_x_forwarded_for` في آخره. */
const NGINX_LINE =
  /\[(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\] "GET (\S+) HTTP\/[\d.]+" (\d{3}) \S+ "[^"]*" "([^"]*)" "([^"]*)"/;

export interface SiteLogVisit {
  readonly at: Date;
  readonly path: string;
  readonly agent: string;
  readonly forwardedFor: string;
}

export function parseNginxLine(line: string): SiteLogVisit | null {
  const m = NGINX_LINE.exec(line);
  if (m === null) return null;
  const [, dd, mon, yyyy, hh, mi, ss, tz, path, status, agent, xff] = m;
  const month = MONTHS[mon ?? ""];
  if (month === undefined || path === undefined) return null;
  // صنفا النجاحِ والتحويلِ (2xx و3xx) صفحةٌ وُصِلَت فعلاً؛ وما سواهما خطأٌ لا زيارة.
  if (!/^[23]\d\d$/.test(status ?? "")) return null;
  const zone = `${tz?.slice(0, 3)}:${tz?.slice(3)}`;
  const at = new Date(`${yyyy}-${month}-${dd}T${hh}:${mi}:${ss}${zone}`);
  if (Number.isNaN(at.getTime())) return null;
  return { at, path, agent: agent ?? "", forwardedFor: xff === "-" ? "" : (xff ?? "") };
}

const log = createStructuredLogger({ service: "visits-backfill" });

async function main(): Promise<void> {
  const [mode, flag, beforeRaw] = process.argv.slice(2);
  const before = new Date(beforeRaw ?? "");
  if (
    (mode !== "site" && mode !== "bots") ||
    flag !== "--before" ||
    Number.isNaN(before.getTime())
  ) {
    log("visits_backfill.usage", { expected: "site|bots --before <ISO>" });
    process.exit(2);
  }
  const secret = process.env.MINIAPP_SESSION_SECRET ?? "";
  const url = process.env.UPSTASH_REDIS_REST_URL ?? "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
  if (secret === "" || url === "" || token === "") {
    log("visits_backfill.not_configured", {});
    process.exit(2);
  }
  const store = createRedisVisitCounterStore(createUpstashRedis({ url, token }), {
    key: visitorHashKey(secret),
  });

  const text = await new Response(Bun.stdin.stream()).text();
  const tally = { lines: 0, recorded: 0, skipped: 0, failed: 0 };
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    tally.lines += 1;
    if (mode === "site") {
      const visit = parseNginxLine(line);
      if (visit === null || visit.at >= before) {
        tally.skipped += 1;
        continue;
      }
      const outcome = await recordSiteVisit(store, {
        path: visit.path,
        forwardedFor: visit.forwardedFor,
        agent: visit.agent,
        fetchDest: undefined,
        at: visit.at,
      });
      tally[outcome] += 1;
    } else {
      const [bot = "", actor = "", ...stamp] = line.trim().split(" ");
      const at = new Date(stamp.join(" "));
      if (!/^\d{1,20}$/.test(actor) || Number.isNaN(at.getTime()) || at >= before) {
        tally.skipped += 1;
        continue;
      }
      if (bot !== "rider" && bot !== "driver" && bot !== "partners") {
        tally.skipped += 1;
        continue;
      }
      const ok = await store.record(botChannelOf(bot), botVisitorIdentity(actor), at);
      tally[ok ? "recorded" : "failed"] += 1;
    }
  }
  log("visits_backfill.done", { mode, ...tally });
}

if (import.meta.main) await main();
