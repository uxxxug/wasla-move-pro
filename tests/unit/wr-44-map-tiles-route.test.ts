/**
 * الغرض: اختباراتُ وحدةٍ لمسارِ بلاطِ الخريطةِ `GET /v1/map/tile` (البند `WR-44`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 *
 * ما يُقاسُ: البلاطةُ داخلَ المدنِ تُجلَبُ مرّةً وتُخدَمُ من المخزنِ، وخارجَها 404 بلا نداءٍ
 * صادرٍ، والفشلُ 502 صريحٌ لا يُخزَّنُ، ولا تمرُّ ترويسةُ الراكبِ إلى المزوّدِ، ومراكزُ
 * الخريطةِ في التطبيقِ المصغَّرِ داخلَ مربّعاتِ الخادمِ.
 * وما لا يُدَّعى: أنَّ خوادمَ OpenStreetMap متاحةٌ — ذاكَ يُقاسُ في الإنتاجِ لا ههنا.
 */

import { describe, expect, it } from "bun:test";
import {
  createMapTileRoutes,
  parseTileAddress,
  TileCache,
  tileInServiceArea,
} from "../../apps/gateway/src/routes/map-tiles.ts";
import {
  CITY_MAP_CENTERS,
  project,
  TILE_PATH_TEMPLATE,
  tilesFor,
  tileTemplate,
} from "../../apps/miniapp/src/surfaces/rider/destination/map-pin.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function tileOf(lat: number, lng: number, z: number): { x: number; y: number } {
  const p = project({ lat, lng }, z);
  return { x: Math.floor(p.x / 256), y: Math.floor(p.y / 256) };
}

function fakeUpstream(response: () => Response) {
  const calls: { url: string; headers: Headers }[] = [];
  const fetchImpl = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return response();
  };
  return { calls, fetchImpl };
}

const png = () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });

describe("WR-44 — بلاطُ الخريطةِ من أصلِنا", () => {
  it("بلاطةُ جدّةَ تُجلَبُ مرّةً ثمَّ تُخدَمُ من المخزنِ", async () => {
    const up = fakeUpstream(png);
    const app = createMapTileRoutes({ fetchImpl: up.fetchImpl });
    const { x, y } = tileOf(21.5433, 39.1728, 16);
    const path = `/v1/map/tile?z=16&x=${x}&y=${y}`;
    const first = await app.fetch(
      new Request(`http://gate.test${path}`, {
        headers: { "x-forwarded-for": "203.0.113.9", cookie: "secret=1" },
      }),
    );
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/png");
    expect(first.headers.get("x-tile-cache")).toBe("MISS");
    expect(first.headers.get("cache-control")).toContain("public");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(PNG);
    const second = await app.fetch(new Request(`http://gate.test${path}`));
    expect(second.headers.get("x-tile-cache")).toBe("HIT");
    expect(up.calls.length).toBe(1);
    expect(up.calls[0]?.url).toBe(`https://tile.openstreetmap.org/16/${x}/${y}.png`);
    expect(up.calls[0]?.headers.get("user-agent")).toContain("Waslah");
    expect(up.calls[0]?.headers.get("cookie")).toBeNull();
    expect(up.calls[0]?.headers.get("x-forwarded-for")).toBeNull();
  });

  it("الطلباتُ المتزامنةُ لبلاطةٍ واحدةٍ نداءٌ صادرٌ واحدٌ", async () => {
    const up = fakeUpstream(png);
    const app = createMapTileRoutes({ fetchImpl: up.fetchImpl });
    const { x, y } = tileOf(24.7136, 46.6753, 15);
    const path = `http://gate.test/v1/map/tile?z=15&x=${x}&y=${y}`;
    const all = await Promise.all([1, 2, 3].map(() => app.fetch(new Request(path))));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(up.calls.length).toBe(1);
  });

  it("خارجَ المدنِ أو تقريبٌ خارجَ الحدِّ أو مسارٌ مشوَّهٌ: 404 بلا نداءٍ صادرٍ", async () => {
    const up = fakeUpstream(png);
    const app = createMapTileRoutes({ fetchImpl: up.fetchImpl });
    const london = tileOf(51.5, -0.12, 16);
    const jed = tileOf(21.5433, 39.1728, 10);
    for (const path of [
      `/v1/map/tile?z=16&x=${london.x}&y=${london.y}`,
      `/v1/map/tile?z=10&x=${jed.x}&y=${jed.y}`,
      "/v1/map/tile?z=20&x=1&y=1",
      "/v1/map/tile?z=16&x=abc&y=1",
      "/v1/map/tile?z=16&x=1",
      "/v1/map/tile?z=16&x=-1&y=1",
    ]) {
      const res = await app.fetch(new Request(`http://gate.test${path}`));
      expect(res.status).toBe(404);
    }
    expect(up.calls.length).toBe(0);
  });

  it("فشلُ المزوّدِ 502 صريحٌ ولا يُخزَّنُ", async () => {
    let ok = false;
    const up = fakeUpstream(() =>
      ok ? png() : new Response("busy", { status: 429, headers: { "content-type": "text/plain" } }),
    );
    const app = createMapTileRoutes({ fetchImpl: up.fetchImpl });
    const { x, y } = tileOf(21.4225, 39.8262, 16);
    const path = `http://gate.test/v1/map/tile?z=16&x=${x}&y=${y}`;
    expect((await app.fetch(new Request(path))).status).toBe(502);
    ok = true;
    const retry = await app.fetch(new Request(path));
    expect(retry.status).toBe(200);
    expect(up.calls.length).toBe(2);
  });

  it("ردٌّ ليسَ صورةً لا يُمرَّرُ", async () => {
    const up = fakeUpstream(
      () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    const app = createMapTileRoutes({ fetchImpl: up.fetchImpl });
    const { x, y } = tileOf(24.4672, 39.6111, 16);
    const res = await app.fetch(new Request(`http://gate.test/v1/map/tile?z=16&x=${x}&y=${y}`));
    expect(res.status).toBe(502);
  });

  it("المخزنُ يُخرجُ الأقدمَ استعمالاً عندَ الحدِّ", () => {
    const cache = new TileCache(2, 1024);
    cache.set("a", PNG);
    cache.set("b", PNG);
    cache.get("a");
    cache.set("c", PNG);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toEqual(PNG);
    expect(cache.size).toBe(2);
    const small = new TileCache(10, 10);
    small.set("x", PNG);
    small.set("y", PNG);
    expect(small.size).toBe(1);
    expect(small.bytes).toBeLessThanOrEqual(10);
  });

  it("تحليلُ العنوانِ صارمٌ", () => {
    expect(parseTileAddress("16", "1", "2")).toEqual({ z: 16, x: 1, y: 2 });
    expect(parseTileAddress("16", "1", "2.png")).toBeNull();
    expect(parseTileAddress("16", "1", "")).toBeNull();
    expect(parseTileAddress("11", String(2 ** 11), "1")).toBeNull();
  });

  it("كلُّ بلاطاتِ شاشةِ البدءِ في كلِّ مدينةٍ داخلَ مربّعاتِ الخادمِ", () => {
    for (const [city, center] of Object.entries(CITY_MAP_CENTERS)) {
      for (const z of [11, 16, 19]) {
        for (const tile of tilesFor(center, z, 420, 420, "{z}/{x}/{y}")) {
          const [tz, tx, ty] = tile.url.split("/").map(Number) as [number, number, number];
          expect({ city, z, inside: tileInServiceArea(tz, tx, ty) }).toEqual({
            city,
            z,
            inside: true,
          });
        }
      }
    }
  });

  it("القالبُ في التطبيقِ المصغَّرِ من أصلِنا لا من مزوّدٍ خارجيٍّ", () => {
    expect(TILE_PATH_TEMPLATE).toBe("/v1/map/tile?z={z}&x={x}&y={y}");
    expect(tileTemplate("")).toBe("/v1/map/tile?z={z}&x={x}&y={y}");
    expect(tileTemplate("https://api.example.test/")).toBe(
      "https://api.example.test/v1/map/tile?z={z}&x={x}&y={y}",
    );
  });
});
