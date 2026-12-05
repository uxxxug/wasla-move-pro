/**
 * `WR-58` (ADR 0320) — عدُّ زوّارِ الموقعِ والبوتاتِ الثلاثةِ وصفحةُ الزوّار.
 */

import { describe, expect, test } from "bun:test";
import { renderVisitorsPage } from "../../apps/admin-dashboard/src/pages/visitors.ts";
import {
  createInternalSiteVisitRoutes,
  recordSiteVisit,
} from "../../apps/gateway/src/routes/internal-site-visit.ts";
import { countBotVisit } from "../../apps/gateway/src/routes/telegram-webhook.ts";
import {
  daysOfMonth,
  isAutomatedAgent,
  isMonthKey,
  isPageNavigation,
  riyadhMonthKey,
  shiftMonth,
  siteChannelOf,
  visitorFingerprints,
} from "../../packages/application/visits/visitor-counts.ts";
import {
  createMemoryVisitCounterStore,
  createMemoryVisitRedis,
  createRedisVisitCounterStore,
  VISITS_PREFIX,
} from "../../packages/infrastructure/visits/visit-counter-store.ts";

const CHROME =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const NOW = new Date("2026-11-22T10:00:00Z");

describe("المساعداتُ الصافية", () => {
  test("قناةُ المسار", () => {
    expect(siteChannelOf("/start")).toBe("site:start");
    expect(siteChannelOf("/start?src=fb")).toBe("site:start");
    expect(siteChannelOf("/partner")).toBe("site:partner");
    expect(siteChannelOf("/")).toBe("site:app");
    expect(siteChannelOf("/?tgWebAppStartParam=x")).toBe("site:app");
    expect(siteChannelOf("/rider/home")).toBe("site:app");
    expect(siteChannelOf("/assets/index-abc.js")).toBeNull();
    expect(siteChannelOf("/favicon.ico")).toBeNull();
    expect(siteChannelOf("/start/howto.css")).toBeNull();
    expect(siteChannelOf("/start/media/a.webp")).toBeNull();
    expect(siteChannelOf("/v1/session/telegram")).toBeNull();
    expect(siteChannelOf("/internal/site-visit")).toBeNull();
    expect(siteChannelOf("/health")).toBeNull();
    expect(siteChannelOf("start")).toBeNull();
  });

  test("المتصفّحاتُ الآليّةُ مستبعدة", () => {
    expect(isAutomatedAgent(CHROME)).toBe(false);
    expect(isAutomatedAgent("TelegramBot (like TwitterBot)")).toBe(true);
    expect(isAutomatedAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isAutomatedAgent("WhatsApp/2.23")).toBe(true);
    expect(isAutomatedAgent("Googlebot/2.1")).toBe(true);
    expect(isAutomatedAgent("curl/8.5.0")).toBe(true);
    expect(isAutomatedAgent("")).toBe(true);
    expect(isAutomatedAgent(undefined)).toBe(true);
  });

  test("وجهةُ الطلب", () => {
    expect(isPageNavigation("document")).toBe(true);
    expect(isPageNavigation("iframe")).toBe(true);
    expect(isPageNavigation(undefined)).toBe(true);
    expect(isPageNavigation("script")).toBe(false);
    expect(isPageNavigation("image")).toBe(false);
  });

  test("الأشهرُ بتوقيتِ الرياض", () => {
    expect(riyadhMonthKey(new Date("2026-11-30T21:30:00Z"))).toBe("2026-12");
    expect(isMonthKey("2026-11")).toBe(true);
    expect(isMonthKey("2026-13")).toBe(false);
    expect(isMonthKey("x")).toBe(false);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(daysOfMonth("2026-02")).toHaveLength(28);
    expect(daysOfMonth("2026-11").at(-1)).toBe("2026-11-30");
  });

  test("البصمةُ لا تحملُ الهويّةَ وتتبدّلُ بالشهر", () => {
    const a = visitorFingerprints("k", NOW, "tg|42");
    const b = visitorFingerprints("k", new Date("2026-12-02T10:00:00Z"), "tg|42");
    expect(a.ever).toBe(b.ever);
    expect(a.month).not.toBe(b.month);
    expect(JSON.stringify(a)).not.toContain("42");
    expect(visitorFingerprints("other", NOW, "tg|42").ever).not.toBe(a.ever);
  });
});

describe("المخزن", () => {
  test("فريدونَ وزياراتٌ وجددٌ واتّحادُ القنوات", async () => {
    const redis = createMemoryVisitRedis();
    const store = createRedisVisitCounterStore(redis, { key: "k", now: () => NOW });
    const at = new Date("2026-11-21T09:00:00Z");
    await store.record("site:start", "site|1.1.1.1|ua", at);
    await store.record("site:start", "site|1.1.1.1|ua", at);
    await store.record("site:app", "site|1.1.1.1|ua", at);
    await store.record("site:app", "site|2.2.2.2|ua", NOW);
    await store.record("bot:rider", "tg|1", NOW);
    await store.record("bot:driver", "tg|1", NOW);
    await store.record("bot:partners", "tg|9", NOW);
    await store.record("bot:driver", "tg|5", new Date("2026-10-05T09:00:00Z"));

    const report = await store.month("2026-11");
    expect(report).not.toBeNull();
    if (report === null) return;
    const start = report.channels.find((c) => c.channel === "site:start");
    expect(start?.uniqueVisitors).toBe(1);
    expect(start?.views).toBe(2);
    expect(start?.newVisitors).toBe(1);
    expect(report.siteUnique).toBe(2);
    expect(report.siteNew).toBe(2);
    expect(report.botsUnique).toBe(2);
    expect(report.siteDays).toHaveLength(22);
    expect(report.siteDays[20]).toEqual({ day: "2026-11-21", uniqueVisitors: 1, views: 3 });
    expect(report.siteDays[21]).toEqual({ day: "2026-11-22", uniqueVisitors: 1, views: 1 });
    expect(report.botsDays[21]?.uniqueVisitors).toBe(2);
    expect(await store.months()).toEqual(["2026-11", "2026-10"]);

    // من زارَ في أكتوبر ليس جديداً في نوفمبر.
    await store.record("bot:driver", "tg|5", NOW);
    const again = await store.month("2026-11");
    expect(again?.channels.find((c) => c.channel === "bot:driver")?.newVisitors).toBe(1);
    expect(again?.channels.find((c) => c.channel === "bot:driver")?.uniqueVisitors).toBe(2);
  });

  test("التقديرُ الناقصُ لا يُظهِرُ جدداً أكثرَ من الفريدين", async () => {
    const inner = createMemoryVisitRedis();
    // HyperLogLog قد ينقصُ نحوَ 1%؛ نحاكي نقصَه بواحدٍ في كلِّ عدّ.
    const redis: typeof inner = {
      command: async (args) => {
        const result = await inner.command(args);
        if (args[0] !== "PFCOUNT" || !result.ok) return result;
        return { ok: true, value: Math.max(0, Number(result.value) - 1) };
      },
    };
    const store = createRedisVisitCounterStore(redis, { key: "k", now: () => NOW });
    await store.record("site:start", "site|1.1.1.1|ua", NOW);
    await store.record("site:start", "site|2.2.2.2|ua", NOW);
    const report = await store.month("2026-11");
    const start = report?.channels.find((c) => c.channel === "site:start");
    expect(start?.uniqueVisitors).toBe(1);
    expect(start?.newVisitors).toBe(1);
    expect(report?.siteUnique).toBe(1);
    expect(report?.siteNew).toBe(1);
  });

  test("لا مفتاحَ ولا قيمةَ تحملُ الهويّة", async () => {
    const keys: string[] = [];
    const inner = createMemoryVisitRedis();
    const store = createRedisVisitCounterStore(
      {
        command: async (args) => {
          keys.push(args.map(String).join(" "));
          return inner.command(args);
        },
      },
      { key: "k", now: () => NOW },
    );
    await store.record("bot:rider", "tg|778899", NOW);
    await store.record("site:app", "site|203.0.113.7|ua", NOW);
    const all = keys.join("\n");
    expect(all).not.toContain("778899");
    expect(all).not.toContain("203.0.113.7");
    expect(all).toContain(VISITS_PREFIX);
  });

  test("فشلُ Redis لا يرمي", async () => {
    const store = createRedisVisitCounterStore(
      { command: async () => ({ ok: false, error: { kind: "network", detail: "x" } }) },
      { key: "k" },
    );
    expect(await store.record("site:app", "site|x|y")).toBe(false);
    expect(await store.month("2026-11")).toBeNull();
    expect(await store.months()).toBeNull();
    expect(await store.month("bad")).toBeNull();
  });
});

describe("مسارُ المرآة", () => {
  test("يُسجِّلُ الصفحةَ ويتخطّى الأصولَ والآليَّ وغيابَ الحافّة", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    const base = { forwardedFor: "198.51.100.4", agent: CHROME, fetchDest: "document", at: NOW };
    expect(await recordSiteVisit(store, { ...base, path: "/start" })).toBe("recorded");
    expect(await recordSiteVisit(store, { ...base, path: "/assets/a.js" })).toBe("skipped");
    expect(await recordSiteVisit(store, { ...base, path: "/", agent: "TelegramBot" })).toBe(
      "skipped",
    );
    expect(await recordSiteVisit(store, { ...base, path: "/", fetchDest: "script" })).toBe(
      "skipped",
    );
    expect(await recordSiteVisit(store, { ...base, path: "/", forwardedFor: undefined })).toBe(
      "skipped",
    );
    const report = await store.month("2026-11");
    expect(report?.siteUnique).toBe(1);
  });

  test("يجيبُ 204 فوراً ويعدُّ بعدَه، والحدُّ يُسكِتُ بلا خطأ", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    let hits = 0;
    const app = createInternalSiteVisitRoutes({
      store,
      perAddress: {
        hit: async () => {
          hits += 1;
          return { allowed: hits <= 1, remaining: 0, resetSeconds: 60 };
        },
      },
    });
    const request = () =>
      app.request("/internal/site-visit", {
        method: "POST",
        headers: {
          "x-visit-path": "/start",
          "x-forwarded-for": "198.51.100.4",
          "user-agent": CHROME,
          "sec-fetch-dest": "document",
        },
      });
    expect((await request()).status).toBe(204);
    expect((await request()).status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const report = await store.month(riyadhMonthKey(NOW));
    expect(report?.channels.find((c) => c.channel === "site:start")?.views).toBe(1);
  });
});

describe("عدُّ البوت", () => {
  test("الراكبُ والسائقُ والشركاءُ يُعدّون، وما سواهم لا", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    countBotVisit(store, "rider", "1");
    countBotVisit(store, "driver", "2");
    countBotVisit(store, "partners", "3");
    countBotVisit(store, "support", "4");
    countBotVisit(store, "rider", null);
    countBotVisit(undefined, "rider", "5");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const report = await store.month("2026-11");
    expect(report?.botsUnique).toBe(3);
  });
});

describe("صفحةُ الزوّار", () => {
  test("تعرضُ الشهرَ والقنواتِ والتبديلَ", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    await store.record("site:start", "site|1|ua", NOW);
    await store.record("bot:driver", "tg|1", NOW);
    const html = renderVisitorsPage({
      month: "2026-11",
      previousMonth: "2026-10",
      nextMonth: null,
      months: ["2026-11", "2026-10"],
      report: await store.month("2026-11"),
    });
    expect(html).toContain("الزوار — نوفمبر 2026");
    expect(html).toContain("كل زوار الموقع");
    expect(html).toContain("بوت الشركاء");
    expect(html).toContain('href="/admin/visitors?month=2026-10"');
    expect(html).not.toContain("الشهر التالي");
    expect(html).toContain('<option value="2026-10">أكتوبر 2026</option>');
    expect(html).toContain("<td");
  });

  test("حالةُ التعذّرِ بلا مخزن", () => {
    const html = renderVisitorsPage({
      month: "2026-10",
      previousMonth: "2026-09",
      nextMonth: "2026-11",
      months: ["2026-11", "2026-10"],
      report: null,
    });
    expect(html).toContain("تعذّر قراءة عدّادات الزوار");
    expect(html).toContain("الشهر التالي");
  });
});

describe("أداةُ الاستيراد", () => {
  test("تقرأُ سطرَ nginx", async () => {
    const { parseNginxLine } = await import("../../apps/gateway/src/visits/backfill-cli.ts");
    const line =
      '172.21.0.7 - - [09/Nov/2026:01:06:03 +0000] "GET /start HTTP/1.1" 200 4931 "-" "Mozilla/5.0 Chrome/130" "198.51.100.4"';
    const visit = parseNginxLine(line);
    expect(visit?.path).toBe("/start");
    expect(visit?.forwardedFor).toBe("198.51.100.4");
    expect(visit?.at.toISOString()).toBe("2026-11-09T01:06:03.000Z");
    expect(parseNginxLine(line.replace(" 200 ", " 404 "))).toBeNull();
    expect(parseNginxLine("garbage")).toBeNull();
  });
});
