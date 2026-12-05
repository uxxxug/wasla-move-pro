/**
 * الغرض: مسارُ `GET /v1/map/tile?z=&x=&y=` — بلاطُ خريطةِ OpenStreetMap من أصلِنا
 *   نفسِه للخريطةِ التي يحدِّدُ بها الراكبُ مكانَه بالإصبعِ (`MapPinPicker`). البند `WR-44`.
 * الحالة: منفّذ فعلياً — البند `WR-44`.
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts` عبرَ تركيبٍ اختياريٍّ، ويُركَّبُ في `index.ts`.
 *
 * ## لِمَ وكيلٌ لا وسمُ `<img>` إلى المزوّدِ مباشرةً
 *
 * سياسةُ محتوى التطبيقِ المصغَّرِ `img-src 'self'` وحاجزُ `TG-005` يمنعانِ أيَّ أصلٍ خارجيٍّ،
 * وفتحُ الصورِ لمزوّدٍ خارجيٍّ يكشفُ له عنوانَ كلِّ راكبٍ يفتحُ الخريطةَ. فالبوّابةُ تجلبُ
 * البلاطةَ مرّةً وتُخزِّنُها في الذاكرةِ، وتُرسِلُها بترويسةِ تخزينٍ عامّةٍ فتحفظُها شبكةُ
 * التوصيلِ أمامَنا — فيقلُّ ما يُطلَبُ من خوادمِ OpenStreetMap (سياستُها تطلبُ التخزينَ
 * وتعريفَ التطبيقِ في `User-Agent`).
 *
 * ## وما لا يفعلُه عن قصدٍ
 *
 *   ــ لا يصيرُ وكيلاً مفتوحاً: التقريبُ بينَ ١١ و١٩ فقط، والبلاطةُ داخلَ مربّعِ مدينةٍ نخدمُها
 *     وإلّا 404 بلا نداءٍ صادرٍ؛ والحدُّ بعنوانِ العميلِ.
 *   ــ لا يُمرِّرُ ترويسةً من الراكبِ إلى المزوّدِ: لا عنوانَ ولا كوكيز ولا نصَّ بحثٍ.
 *   ــ لا يُخزِّنُ إلّا صورةً صالحةً (`200` و`image/png`)، ولا يُخفي الفشلَ: 502 صريحٌ.
 */

import { Hono } from "hono";
import {
  createGuardedFetch,
  type FetchLike,
} from "../../../../packages/shared/wasla/egress-gate.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";

export const MAP_TILE_PEER_ID = "osm-map-tiles";
export const MAP_TILE_UPSTREAM = "https://tile.openstreetmap.org";
export const TILE_ROUTE_PATH = "/v1/map/tile";
export const MAP_TILE_MIN_ZOOM = 11;
export const MAP_TILE_MAX_ZOOM = 19;
/** أسبوعٌ: بلاطُ OpenStreetMap يتغيّرُ ببطءٍ، وسياستُه تطلبُ ألّا يُعادَ طلبُه قبلَ أيّامٍ. */
export const MAP_TILE_CACHE_SECONDS = 7 * 24 * 60 * 60;
export const MAP_TILE_CACHE_ENTRIES = 1500;
export const MAP_TILE_CACHE_BYTES = 48 * 1024 * 1024;
const MAX_TILE_BYTES = 512 * 1024;
const UPSTREAM_TIMEOUT_MS = 8000;
const USER_AGENT = "Waslah-MiniApp/1.0 (Saudi ride-hailing Telegram mini app; WR-44 tile cache)";

export interface CityTileBox {
  readonly city: string;
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

/**
 * مربّعاتُ المدنِ الخمسِ — واسعةٌ عمداً لتشملَ الأطرافَ والمطاراتِ، وضيّقةٌ كي لا يصيرَ
 * المسارُ خريطةً للعالمِ. واختبارٌ يقيسُ أنَّ مراكزَ الخريطةِ في التطبيقِ المصغَّرِ داخلَها.
 */
export const CITY_TILE_BOXES: readonly CityTileBox[] = [
  { city: "JED", south: 21.1, west: 38.9, north: 22.2, east: 39.5 },
  { city: "MKK", south: 21.1, west: 39.5, north: 21.75, east: 40.2 },
  { city: "TIF", south: 20.9, west: 40.1, north: 21.6, east: 40.8 },
  { city: "MED", south: 24.15, west: 39.3, north: 24.8, east: 39.95 },
  { city: "RUH", south: 24.2, west: 46.2, north: 25.25, east: 47.25 },
];

function lngToTileX(lng: number, zoom: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** zoom);
}

function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  // `asinh(tan φ)` = `ln(tan φ + sec φ)` — إسقاطُ مركاتور نفسُه.
  return Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** zoom);
}

/** هل البلاطةُ `(z, x, y)` تتقاطعُ معَ مربّعِ مدينةٍ نخدمُها؟ */
export function tileInServiceArea(z: number, x: number, y: number): boolean {
  return CITY_TILE_BOXES.some(
    (box) =>
      x >= lngToTileX(box.west, z) &&
      x <= lngToTileX(box.east, z) &&
      y >= latToTileY(box.north, z) &&
      y <= latToTileY(box.south, z),
  );
}

const SEGMENT = /^\d{1,7}$/;

/** يُحلِّلُ أجزاءَ المسارِ أعداداً صحيحةً — وإلّا `null` بلا تخمينٍ. */
export function parseTileAddress(
  zRaw: string,
  xRaw: string,
  yRaw: string,
): { readonly z: number; readonly x: number; readonly y: number } | null {
  if (!SEGMENT.test(zRaw) || !SEGMENT.test(xRaw) || !SEGMENT.test(yRaw)) return null;
  const z = Number(zRaw);
  const x = Number(xRaw);
  const y = Number(yRaw);
  if (z < MAP_TILE_MIN_ZOOM || z > MAP_TILE_MAX_ZOOM) return null;
  const count = 2 ** z;
  if (x >= count || y >= count) return null;
  return { z, x, y };
}

/** مخزنٌ «الأقدمُ استعمالاً يخرجُ أوّلاً» بحدَّي عددٍ وبايتاتٍ. */
export class TileCache {
  readonly #entries = new Map<string, Uint8Array<ArrayBuffer>>();
  #bytes = 0;
  constructor(
    private readonly maxEntries: number = MAP_TILE_CACHE_ENTRIES,
    private readonly maxBytes: number = MAP_TILE_CACHE_BYTES,
  ) {}

  get(key: string): Uint8Array<ArrayBuffer> | undefined {
    const hit = this.#entries.get(key);
    if (hit === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, hit);
    return hit;
  }

  set(key: string, body: Uint8Array<ArrayBuffer>): void {
    const old = this.#entries.get(key);
    if (old !== undefined) {
      this.#bytes -= old.byteLength;
      this.#entries.delete(key);
    }
    this.#entries.set(key, body);
    this.#bytes += body.byteLength;
    while (this.#entries.size > this.maxEntries || this.#bytes > this.maxBytes) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      const evicted = this.#entries.get(oldest.value);
      this.#entries.delete(oldest.value);
      this.#bytes -= evicted?.byteLength ?? 0;
    }
  }

  get size(): number {
    return this.#entries.size;
  }

  get bytes(): number {
    return this.#bytes;
  }
}

export interface MapTileRouteDependencies {
  /** حدُّ المعدَّلِ للمسارِ العلنيِّ — يُركَّبُ في `index.ts`. */
  readonly perAddress?: RateLimiter;
  /** ناقلٌ للاختبارِ — يُلَفُّ بالبوّابةِ أيضاً، فلا يفلتُ الحقنُ منها. */
  readonly fetchImpl?: FetchLike;
  readonly cache?: TileCache;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

function tileResponse(body: Uint8Array<ArrayBuffer>, cacheState: "HIT" | "MISS"): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "image/png",
      "cache-control": `public, max-age=${MAP_TILE_CACHE_SECONDS}, immutable`,
      "x-content-type-options": "nosniff",
      "x-tile-cache": cacheState,
    },
  });
}

export function createMapTileRoutes(deps: MapTileRouteDependencies = {}): Hono {
  const app = new Hono();
  const doFetch = createGuardedFetch(MAP_TILE_PEER_ID, deps.fetchImpl);
  const cache = deps.cache ?? new TileCache();
  /** طلبٌ واحدٌ صادرٌ لكلِّ بلاطةٍ وإن طلبَها ركّابٌ كثيرونَ في اللحظةِ نفسِها. */
  const inflight = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();

  async function fetchUpstream(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const res = await doFetch(`${MAP_TILE_UPSTREAM}/${key}.png`, {
        headers: { "user-agent": USER_AGENT, accept: "image/png" },
        signal: controller.signal,
      });
      const type = res.headers.get("content-type") ?? "";
      if (res.status !== 200 || !type.startsWith("image/png")) {
        deps.log?.("map_tiles.upstream_rejected", { status: res.status, type });
        return null;
      }
      const body = new Uint8Array(await res.arrayBuffer());
      if (body.byteLength === 0 || body.byteLength > MAX_TILE_BYTES) {
        deps.log?.("map_tiles.upstream_size_rejected", { bytes: body.byteLength });
        return null;
      }
      cache.set(key, body);
      return body;
    } catch (error) {
      deps.log?.("map_tiles.upstream_failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * العنوانُ في الاستعلامِ لا في معامِلاتِ المسارِ: رقمُ البلاطةِ عنوانُ صورةٍ عامّةٍ لا معرِّفُ
   * كائنٍ يملكُه أحدٌ (فلا يُسجَّلُ في حاجزِ `F8-08` ما ليسَ كائناً)، والقالبُ ثابتٌ فوسمُ
   * المقياسِ واحدٌ (`F8-02`). والتحليلُ صارمٌ في `parseTileAddress`: أعدادٌ صحيحةٌ وإلّا 404.
   */
  app.get(TILE_ROUTE_PATH, async (c) => {
    if (deps.perAddress !== undefined) {
      const decision = await deps.perAddress.hit(
        `map-tiles:${clientAddress(c.req.header("x-forwarded-for"))}`,
      );
      const exceeded = rateLimitRejection(c, decision);
      if (exceeded !== null) return exceeded;
    }
    const address = parseTileAddress(
      c.req.query("z") ?? "",
      c.req.query("x") ?? "",
      c.req.query("y") ?? "",
    );
    if (address === null || !tileInServiceArea(address.z, address.x, address.y)) {
      return c.json({ ok: false, error: "tile_not_available" }, 404);
    }
    const key = `${address.z}/${address.x}/${address.y}`;
    const hit = cache.get(key);
    if (hit !== undefined) return tileResponse(hit, "HIT");

    let pending = inflight.get(key);
    if (pending === undefined) {
      pending = fetchUpstream(key).finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    const body = await pending;
    if (body === null) return c.json({ ok: false, error: "tile_upstream_unavailable" }, 502);
    return tileResponse(body, "MISS");
  });

  return app;
}
