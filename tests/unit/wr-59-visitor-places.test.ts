/**
 * `WR-59` (ADR 0321) — «من أين زارونا»: زوّارُ الموقعِ حسبَ الدولةِ والمدينة.
 */

import { describe, expect, test } from "bun:test";
import {
  cityLabel,
  countryLabel,
  renderVisitorsPage,
} from "../../apps/admin-dashboard/src/pages/visitors.ts";
import { createInternalSiteVisitRoutes } from "../../apps/gateway/src/routes/internal-site-visit.ts";
import { visitPlaceOf } from "../../packages/application/visits/visitor-counts.ts";
import {
  createMemoryVisitCounterStore,
  createMemoryVisitRedis,
  createRedisVisitCounterStore,
  PLACES_PER_MONTH,
} from "../../packages/infrastructure/visits/visit-counter-store.ts";

const CHROME =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const NOW = new Date("2026-11-22T10:00:00Z");

describe("تطبيعُ المكان", () => {
  test("الدولةُ والمدينة", () => {
    expect(visitPlaceOf("SA", "Jeddah")).toEqual({ country: "SA", city: "Jeddah" });
    expect(visitPlaceOf(" eg ", "  Cairo ")).toEqual({ country: "EG", city: "Cairo" });
    expect(visitPlaceOf("SA", undefined)).toEqual({ country: "SA", city: null });
  });

  test("المجهولُ وTor وما ليس رمزاً", () => {
    expect(visitPlaceOf("XX", "Jeddah")).toEqual({ country: "XX", city: null });
    expect(visitPlaceOf("T1", "x")).toEqual({ country: "XX", city: null });
    expect(visitPlaceOf(undefined, undefined)).toEqual({ country: "XX", city: null });
    expect(visitPlaceOf("SAU", "Jeddah").country).toBe("XX");
  });

  test("المدينةُ غيرُ الصالحةِ تُسقَطُ ويبقى البلد", () => {
    expect(visitPlaceOf("SA", "<script>").city).toBeNull();
    expect(visitPlaceOf("SA", "a|b").city).toBeNull();
    expect(visitPlaceOf("SA", "x".repeat(80)).city).toBeNull();
    expect(visitPlaceOf("SA", "Khamis Mushait").city).toBe("Khamis Mushait");
    expect(visitPlaceOf("SA", "Ha'il").city).toBe("Ha'il");
  });

  test("بايتاتُ UTF-8 المقروءةُ latin1 تُعاد", () => {
    const latin1 = String.fromCharCode(...new TextEncoder().encode("São Paulo"));
    expect(visitPlaceOf("BR", latin1).city).toBe("São Paulo");
    expect(visitPlaceOf("DE", "Köln").city).toBe("Köln");
  });
});

describe("مخزنُ الأماكن", () => {
  test("فريدونَ لكلِّ دولةٍ ومدينة، والمجهولُ آخراً، والبوتُ بلا مكان", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    const sa = (city: string | null) => ({ country: "SA", city });
    await store.record("site:start", "site|1|ua", NOW, sa("Jeddah"));
    await store.record("site:app", "site|1|ua", NOW, sa("Jeddah"));
    await store.record("site:app", "site|2|ua", NOW, sa("Jeddah"));
    await store.record("site:app", "site|3|ua", NOW, sa("Riyadh"));
    await store.record("site:app", "site|4|ua", NOW, sa(null));
    await store.record("site:partner", "site|5|ua", NOW, { country: "EG", city: "Cairo" });
    await store.record("site:app", "site|6|ua", NOW, { country: "XX", city: null });
    await store.record("site:app", "site|7|ua", NOW, { country: "XX", city: null });
    await store.record("bot:rider", "tg|1", NOW, sa("Jeddah"));
    await store.record("site:app", "site|8|ua", NOW);

    const report = await store.month("2026-11");
    expect(report?.places).toEqual([
      {
        country: "SA",
        uniqueVisitors: 4,
        cities: [
          { city: "Jeddah", uniqueVisitors: 2 },
          { city: "Riyadh", uniqueVisitors: 1 },
        ],
      },
      { country: "EG", uniqueVisitors: 1, cities: [{ city: "Cairo", uniqueVisitors: 1 }] },
      { country: "XX", uniqueVisitors: 2, cities: [] },
    ]);
    expect((await store.month("2026-10"))?.places).toEqual([]);
  });

  test("فوقَ السقفِ تُعَدُّ الدولةُ وتُسقَطُ المدينةُ الجديدة", async () => {
    const inner = createMemoryVisitRedis();
    const redis: typeof inner = {
      command: async (args) =>
        args[0] === "SCARD" ? { ok: true, value: PLACES_PER_MONTH } : inner.command(args),
    };
    const store = createRedisVisitCounterStore(redis, { key: "k", now: () => NOW });
    await store.record("site:app", "site|1|ua", NOW, { country: "SA", city: "Jeddah" });
    const report = await store.month("2026-11");
    expect(report?.places).toEqual([{ country: "SA", uniqueVisitors: 1, cities: [] }]);
  });

  test("لا مفتاحَ ولا قيمةَ تحملُ الهويّة", async () => {
    const seen: string[] = [];
    const inner = createMemoryVisitRedis();
    const redis: typeof inner = {
      command: async (args) => {
        seen.push(args.map(String).join(" "));
        return inner.command(args);
      },
    };
    const store = createRedisVisitCounterStore(redis, { key: "k", now: () => NOW });
    await store.record("site:app", "site|203.0.113.9|ua", NOW, { country: "SA", city: "Jeddah" });
    expect(seen.join("\n")).not.toContain("203.0.113.9");
    expect(seen.some((line) => line.includes("u:g:2026-11:SA|Jeddah"))).toBe(true);
  });
});

describe("مسارُ المرآة", () => {
  test("يقرأُ ترويستَي الحافّة", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    const app = createInternalSiteVisitRoutes({ store });
    const response = await app.request("/internal/site-visit", {
      method: "POST",
      headers: {
        "x-visit-path": "/start",
        "x-forwarded-for": "198.51.100.4",
        "user-agent": CHROME,
        "sec-fetch-dest": "document",
        "cf-ipcountry": "SA",
        "cf-ipcity": "Jeddah",
      },
    });
    expect(response.status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const report = await store.month("2026-11");
    expect(report?.places[0]?.country).toBe("SA");
    expect(report?.places[0]?.cities[0]?.city).toBe("Jeddah");
  });
});

describe("صفحةُ الزوّار", () => {
  test("الأسماءُ بالعربيّة", () => {
    expect(countryLabel("SA")).toBe("المملكة العربية السعودية");
    expect(countryLabel("EG")).toBe("مصر");
    expect(countryLabel("XX")).toBe("غير معروف");
    expect(cityLabel("Jeddah")).toBe("جدة");
    expect(cityLabel("Mecca")).toBe("مكة المكرمة");
    expect(cityLabel("Springfield")).toBe("Springfield");
  });

  test("قسمُ «من أين زارونا»", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    for (const id of ["1", "2", "3"]) {
      await store.record("site:app", `site|${id}|ua`, NOW, { country: "SA", city: "Jeddah" });
    }
    await store.record("site:app", "site|9|ua", NOW, { country: "EG", city: "Cairo" });
    await store.record("site:app", "site|10|ua", NOW, { country: "SA", city: "<b>x</b>" });
    const html = renderVisitorsPage({
      month: "2026-11",
      previousMonth: "2026-10",
      nextMonth: null,
      months: ["2026-11"],
      report: await store.month("2026-11"),
    });
    expect(html).toContain("من أين زارونا");
    expect(html).toContain("<td>المملكة العربية السعودية</td><td>4</td><td>80%</td>");
    expect(html).toContain('<span class="place">جدة\u00a03</span>');
    expect(html).toContain(
      `<td>مصر</td><td>1</td><td>20%</td><td><span class="place">القاهرة\u00a01</span></td>`,
    );
    expect(html).not.toContain("<b>x</b>");
  });

  test("قبلَ بدءِ العدِّ رسالةٌ واضحة", async () => {
    const store = createMemoryVisitCounterStore({ key: "k", now: () => NOW });
    const html = renderVisitorsPage({
      month: "2026-10",
      previousMonth: "2026-09",
      nextMonth: "2026-11",
      months: ["2026-11", "2026-10"],
      report: await store.month("2026-10"),
    });
    expect(html).toContain("بدأ عدّ أماكن الزوار في 22 نوفمبر 2026");
  });
});
