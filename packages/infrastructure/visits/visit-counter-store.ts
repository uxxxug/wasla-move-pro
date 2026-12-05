/**
 * الغرض: `WR-58` (ADR 0320) — مخزنُ عدّاداتِ الزوّارِ في Redis القائمِ (AOF، `noeviction`).
 * الحالة: منفّذ فعلياً — 2026-11-22.
 * ينتمي إلى: packages/infrastructure/visits
 *
 * المفاتيحُ (البادئةُ `waslah:visits:v1`):
 * - `u:m:<YYYY-MM>:<قناة>` و`u:d:<YYYY-MM-DD>:<قناة>` — HyperLogLog للزوّارِ الفريدين.
 * - `u:e:<قناة>` و`u:e:<site|bots>` — HyperLogLog لكلِّ من رُئيَ قطّ («زائرٌ جديد»).
 * - `views:<YYYY-MM>` — Hash: `<قناة>` و`<قناة>|<يوم>` عددُ الزيارات.
 * - `new:<YYYY-MM>` — Hash: `<قناة>` و`site` و`bots` عددُ الزوّارِ الجدد.
 * - `months` — Set الأشهرِ ذاتِ العدّ.
 * - `u:g:<YYYY-MM>:<دولة>` و`u:g:<YYYY-MM>:<دولة>|<مدينة>` — HyperLogLog زوّارِ الموقعِ حسبَ المكان
 *   (`WR-59`)، و`places:<YYYY-MM>` — Set الأماكنِ ذاتِ العدِّ (بسقفٍ `PLACES_PER_MONTH`).
 *
 * لا مفتاحَ يحملُ هويّةً: الحقولُ قنواتٌ وأيّام، والسجلّاتُ الاحتماليّةُ لا تحفظُ البصمات.
 * الفشلُ `false`/`null` ولا يُرمى.
 */

import type {
  ChannelMonth,
  VisitChannel,
  VisitCounterStore,
  VisitDay,
  VisitMonthReport,
  VisitPlace,
  VisitPlaceCountry,
} from "../../application/visits/visitor-counts.ts";
import {
  BOT_CHANNELS,
  daysOfMonth,
  isMonthKey,
  riyadhDayKey,
  riyadhMonthKey,
  SITE_CHANNELS,
  UNKNOWN_COUNTRY,
  VISIT_CHANNELS,
  visitorFingerprints,
} from "../../application/visits/visitor-counts.ts";
import type { RedisClient } from "../redis/upstash.ts";

export const VISITS_PREFIX = "waslah:visits:v1";

/** نداءاتٌ متوازيةٌ بحدٍّ — التقريرُ مئتا `PFCOUNT` تقريباً ولا خطَّ أنابيبَ في المحوّل. */
const REPORT_CONCURRENCY = 24;

/**
 * سقفُ الأماكنِ في الشهر: الدولُ نحوُ 250 والمدنُ ما تُرسلُه الحافّة؛ فوقَ السقفِ تُعَدُّ الدولةُ
 * وتُسقَطُ المدينةُ الجديدة — لا ينمو Redis بلا حدٍّ ولا تثقُلُ الصفحة.
 */
export const PLACES_PER_MONTH = 2000;

function groupOf(channel: VisitChannel): "site" | "bots" {
  return channel.startsWith("site:") ? "site" : "bots";
}

async function inBatches<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += REPORT_CONCURRENCY) {
    out.push(...(await Promise.all(items.slice(i, i + REPORT_CONCURRENCY).map(run))));
  }
  return out;
}

function hashFrom(value: unknown): Map<string, number> {
  const map = new Map<string, number>();
  const flat = Array.isArray(value) ? (value as unknown[]) : [];
  for (let i = 0; i + 1 < flat.length; i += 2) map.set(String(flat[i]), Number(flat[i + 1]) || 0);
  return map;
}

export interface VisitStoreOptions {
  /** مفتاحُ HMAC خادميٌّ (مشتقٌّ من سرِّ الجلسات) — لا يُخزَّن. */
  readonly key: string;
  readonly now?: () => Date;
}

export function createRedisVisitCounterStore(
  redis: RedisClient,
  options: VisitStoreOptions,
): VisitCounterStore {
  const now = options.now ?? (() => new Date());
  const k = (suffix: string) => `${VISITS_PREFIX}:${suffix}`;

  const count = async (keys: readonly string[]): Promise<number> => {
    const result = await redis.command(["PFCOUNT", ...keys]);
    return result.ok ? Number(result.value) || 0 : 0;
  };

  /** الفشلُ هنا لا يُفشِلُ الزيارة: عدُّ القناةِ قد تمَّ، والمكانُ تفصيل. */
  const recordPlace = async (month: string, print: string, place: VisitPlace): Promise<void> => {
    const placesKey = k(`places:${month}`);
    const members = [place.country];
    if (place.city !== null) {
      const size = await redis.command(["SCARD", placesKey]);
      if (size.ok && Number(size.value) < PLACES_PER_MONTH) {
        members.push(`${place.country}|${place.city}`);
      }
    }
    await Promise.all([
      ...members.map((member) => redis.command(["PFADD", k(`u:g:${month}:${member}`), print])),
      redis.command(["SADD", placesKey, ...members]),
    ]);
  };

  const placesOf = async (month: string): Promise<VisitPlaceCountry[]> => {
    const raw = await redis.command(["SMEMBERS", k(`places:${month}`)]);
    const members = raw.ok && Array.isArray(raw.value) ? (raw.value as unknown[]).map(String) : [];
    const counts = await inBatches(members, (member) => count([k(`u:g:${month}:${member}`)]));
    const countries = new Map<
      string,
      { unique: number; cities: { city: string; unique: number }[] }
    >();
    const entry = (code: string) => {
      const found = countries.get(code) ?? { unique: 0, cities: [] };
      countries.set(code, found);
      return found;
    };
    members.forEach((member, i) => {
      const unique = counts[i] ?? 0;
      const bar = member.indexOf("|");
      if (bar === -1) entry(member).unique = unique;
      else entry(member.slice(0, bar)).cities.push({ city: member.slice(bar + 1), unique });
    });
    return [...countries.entries()]
      .map(([country, row]) => {
        // تقديرُ المدينةِ لا يتجاوزُ تقديرَ بلدِها.
        const cities = row.cities
          .map((c) => ({ city: c.city, uniqueVisitors: Math.min(c.unique, row.unique) }))
          .filter((c) => c.uniqueVisitors > 0)
          .sort((a, b) => b.uniqueVisitors - a.uniqueVisitors || a.city.localeCompare(b.city));
        return { country, uniqueVisitors: row.unique, cities };
      })
      .filter((row) => row.uniqueVisitors > 0)
      .sort((a, b) => {
        const unknown =
          Number(a.country === UNKNOWN_COUNTRY) - Number(b.country === UNKNOWN_COUNTRY);
        return unknown || b.uniqueVisitors - a.uniqueVisitors || a.country.localeCompare(b.country);
      });
  };

  return {
    record: async (channel, identity, at, place) => {
      const when = at ?? now();
      const month = riyadhMonthKey(when);
      const day = riyadhDayKey(when);
      const prints = visitorFingerprints(options.key, when, identity);
      const views = await redis.command(["HINCRBY", k(`views:${month}`), channel, 1]);
      if (!views.ok) return false;
      const group = groupOf(channel);
      const [, , , everChannel, everGroup] = await Promise.all([
        redis.command(["HINCRBY", k(`views:${month}`), `${channel}|${day}`, 1]),
        redis.command(["PFADD", k(`u:m:${month}:${channel}`), prints.month]),
        redis.command(["PFADD", k(`u:d:${day}:${channel}`), prints.day]),
        redis.command(["PFADD", k(`u:e:${channel}`), prints.ever]),
        redis.command(["PFADD", k(`u:e:${group}`), prints.ever]),
        redis.command(["SADD", k("months"), month]),
      ]);
      if (everChannel.ok && Number(everChannel.value) === 1) {
        await redis.command(["HINCRBY", k(`new:${month}`), channel, 1]);
      }
      if (everGroup.ok && Number(everGroup.value) === 1) {
        await redis.command(["HINCRBY", k(`new:${month}`), group, 1]);
      }
      if (place !== undefined && group === "site") await recordPlace(month, prints.month, place);
      return true;
    },

    month: async (month) => {
      if (!isMonthKey(month)) return null;
      const viewsRaw = await redis.command(["HGETALL", k(`views:${month}`)]);
      if (!viewsRaw.ok) return null;
      const newRaw = await redis.command(["HGETALL", k(`new:${month}`)]);
      const views = hashFrom(viewsRaw.value);
      const fresh = newRaw.ok ? hashFrom(newRaw.value) : new Map<string, number>();

      const today = riyadhDayKey(now());
      const days = daysOfMonth(month).filter((d) => d <= today);
      const dayKey = (d: string, c: VisitChannel) => k(`u:d:${d}:${c}`);

      const monthUniques = await inBatches(VISIT_CHANNELS, (c) => count([k(`u:m:${month}:${c}`)]));
      const [siteUnique, botsUnique] = await Promise.all([
        count(SITE_CHANNELS.map((c) => k(`u:m:${month}:${c}`))),
        count(BOT_CHANNELS.map((c) => k(`u:m:${month}:${c}`))),
      ]);

      // الأيّامُ ذاتُ الزياراتِ فقط تُسأَلُ عن فريديها — اليومُ الخالي صفرٌ بلا نداء.
      type Cell = { day: string; channel: VisitChannel | "site" | "bots" };
      const cells: Cell[] = [];
      for (const day of days) {
        let site = false;
        let bots = false;
        for (const channel of VISIT_CHANNELS) {
          if ((views.get(`${channel}|${day}`) ?? 0) > 0) {
            cells.push({ day, channel });
            if (groupOf(channel) === "site") site = true;
            else bots = true;
          }
        }
        if (site) cells.push({ day, channel: "site" });
        if (bots) cells.push({ day, channel: "bots" });
      }
      const counts = await inBatches(cells, (cell) => {
        if (cell.channel === "site") return count(SITE_CHANNELS.map((c) => dayKey(cell.day, c)));
        if (cell.channel === "bots") return count(BOT_CHANNELS.map((c) => dayKey(cell.day, c)));
        return count([dayKey(cell.day, cell.channel)]);
      });
      const uniqueOf = new Map<string, number>();
      cells.forEach((cell, i) => {
        uniqueOf.set(`${cell.channel}|${cell.day}`, counts[i] ?? 0);
      });

      const dayRows = (name: string, viewsOf: (d: string) => number): VisitDay[] =>
        days.map((day) => ({
          day,
          // التقديرُ لا يتجاوزُ العدَّ الدقيق: زائرٌ فريدٌ بلا زيارةٍ مُحالٌ.
          uniqueVisitors: Math.min(uniqueOf.get(`${name}|${day}`) ?? 0, viewsOf(day)),
          views: viewsOf(day),
        }));
      const sumViews = (group: readonly VisitChannel[], day: string) =>
        group.reduce((total, c) => total + (views.get(`${c}|${day}`) ?? 0), 0);

      const channels: ChannelMonth[] = VISIT_CHANNELS.map((channel, i) => ({
        channel,
        uniqueVisitors: monthUniques[i] ?? 0,
        // «الجددُ» عدٌّ دقيقٌ و«الفريدون» تقدير؛ فلا يُعرَضُ جديدٌ أكثرَ من الفريدين.
        newVisitors: Math.min(fresh.get(channel) ?? 0, monthUniques[i] ?? 0),
        views: views.get(channel) ?? 0,
        days: dayRows(channel, (d) => views.get(`${channel}|${d}`) ?? 0),
      }));

      const report: VisitMonthReport = {
        month,
        channels,
        siteUnique,
        botsUnique,
        siteNew: Math.min(fresh.get("site") ?? 0, siteUnique),
        botsNew: Math.min(fresh.get("bots") ?? 0, botsUnique),
        siteDays: dayRows("site", (d) => sumViews(SITE_CHANNELS, d)),
        botsDays: dayRows("bots", (d) => sumViews(BOT_CHANNELS, d)),
        places: await placesOf(month),
      };
      return report;
    },

    months: async () => {
      const raw = await redis.command(["SMEMBERS", k("months")]);
      if (!raw.ok) return null;
      const list = Array.isArray(raw.value) ? (raw.value as unknown[]).map(String) : [];
      return list.filter(isMonthKey).sort().reverse();
    },
  };
}

/**
 * Redis في الذاكرةِ بالأوامرِ التي يحتاجُها المخزنُ فقط — للتطويرِ والاختبارِ حينَ لا Redis.
 * السجلُّ الاحتماليُّ هنا مجموعةٌ دقيقة، والعقدُ واحد.
 */
export function createMemoryVisitRedis(): RedisClient {
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, number>>();
  const setOf = (key: string) => {
    const found = sets.get(key) ?? new Set<string>();
    sets.set(key, found);
    return found;
  };
  const hashOf = (key: string) => {
    const found = hashes.get(key) ?? new Map<string, number>();
    hashes.set(key, found);
    return found;
  };
  return {
    command: async (args) => {
      const [name, ...rest] = args.map(String);
      switch (name) {
        case "PFADD":
        case "SADD": {
          const set = setOf(rest[0] ?? "");
          const before = set.size;
          for (const v of rest.slice(1)) set.add(v);
          return {
            ok: true,
            value: name === "PFADD" ? (set.size > before ? 1 : 0) : set.size - before,
          };
        }
        case "PFCOUNT": {
          const union = new Set<string>();
          for (const key of rest) for (const v of sets.get(key) ?? []) union.add(v);
          return { ok: true, value: union.size };
        }
        case "SCARD":
          return { ok: true, value: sets.get(rest[0] ?? "")?.size ?? 0 };
        case "SMEMBERS":
          return { ok: true, value: [...(sets.get(rest[0] ?? "") ?? [])] };
        case "HINCRBY": {
          const hash = hashOf(rest[0] ?? "");
          const next = (hash.get(rest[1] ?? "") ?? 0) + Number(rest[2] ?? 1);
          hash.set(rest[1] ?? "", next);
          return { ok: true, value: next };
        }
        case "HGETALL":
          return {
            ok: true,
            value: [...(hashes.get(rest[0] ?? "") ?? new Map()).entries()].flatMap(([f, v]) => [
              f,
              String(v),
            ]),
          };
        default:
          return { ok: false, error: { kind: "redis", detail: `UNSUPPORTED ${name}` } };
      }
    },
  };
}

export function createMemoryVisitCounterStore(options: VisitStoreOptions): VisitCounterStore {
  return createRedisVisitCounterStore(createMemoryVisitRedis(), options);
}
