/**
 * الغرض: حسابُ الخريطةِ المُبلَّطةِ لاختيارِ نقطةٍ بالإصبعِ — البند `WR-44`.
 *   مَن لم يجدْ مكانَه في الدليلِ لا يُترَكُ عالقاً: يُحرِّكُ الخريطةَ حتّى يقعَ الدبّوسُ
 *   على مكانِه ثمَّ يعتمدُه، والنقطةُ تُصادَقُ على حدِّ منطقةِ الخدمةِ كأيِّ نقطةٍ أخرى.
 * الحالة: منفّذ فعلياً — البند `WR-44`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/destination
 * يُستخدم من: `MapPinPicker.tsx` و`DestinationScreen.tsx`.
 *
 * دوالُّ صِرفةٌ (إسقاطُ مركاتور الويبيُّ، EPSG:3857) بلا مكتبةِ خرائطَ: البلاطُ صورٌ
 * `256×256` من OpenStreetMap، والحسابُ ههنا يُختبَرُ بلا متصفّحٍ.
 *
 * وما لا يفعلُه عن قصدٍ: لا يُرسِلُ نصَّ الراكبِ إلى مزوّدٍ خارجيٍّ (`O-7`) — البلاطُ صورٌ
 * عامّةٌ تُطلَبُ بإحداثيّاتِ البلاطةِ وحدَها، والإحداثيّةُ المختارةُ تذهبُ إلى خادمِنا فقط.
 */

export const TILE_SIZE = 256;
export const MAP_MIN_ZOOM = 11;
export const MAP_MAX_ZOOM = 19;
export const MAP_DEFAULT_ZOOM = 16;

/**
 * قالبُ البلاطِ — **من أصلِنا نفسِه** لا من OpenStreetMap مباشرةً: البوّابةُ تجلبُ البلاطةَ
 * وتُخزِّنُها (`apps/gateway/src/routes/map-tiles.ts`)، فتبقى سياسةُ المحتوى `img-src 'self'`
 * بلا أصلٍ خارجيٍّ (`TG-005`)، ولا يرى مزوّدُ البلاطِ عنوانَ الراكبِ. ونسبةُ حقوقِ
 * OpenStreetMap مرسومةٌ على الخريطةِ نفسِها.
 */
export const TILE_PATH_TEMPLATE = "/v1/map/tile?z={z}&x={x}&y={y}";

/** القالبُ بأصلِ الواجهةِ البرمجيّةِ إن ضُبِطَ، وإلّا مسارٌ نسبيٌّ إلى الأصلِ نفسِه. */
export function tileTemplate(
  apiBase: string | undefined = import.meta.env.VITE_WASLAH_API_BASE,
): string {
  const base = typeof apiBase === "string" ? apiBase.replace(/\/$/, "") : "";
  return `${base}${TILE_PATH_TEMPLATE}`;
}

export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

/**
 * مركزُ العرضِ الأوّلِ لكلِّ مدينةٍ — **موضعُ بدءِ الخريطةِ لا مكانٌ يُقترَحُ**: لا يُعتمَدُ
 * إلّا إن حرّكَ الراكبُ الخريطةَ إليه واختارَه بنفسِه.
 */
export const CITY_MAP_CENTERS: Readonly<Record<string, LatLng>> = {
  JED: { lat: 21.5433, lng: 39.1728 },
  MKK: { lat: 21.4225, lng: 39.8262 },
  RUH: { lat: 24.7136, lng: 46.6753 },
  TIF: { lat: 21.2703, lng: 40.4158 },
  MED: { lat: 24.4672, lng: 39.6111 },
};

export const DEFAULT_MAP_CITY = "JED";

export function cityMapCenter(code: string | null | undefined): LatLng {
  if (code !== null && code !== undefined && code in CITY_MAP_CENTERS) {
    return CITY_MAP_CENTERS[code] as LatLng;
  }
  return CITY_MAP_CENTERS[DEFAULT_MAP_CITY] as LatLng;
}

const MAX_LAT = 85.05112878;

export function clampZoom(zoom: number): number {
  return Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, Math.round(zoom)));
}

/** الإحداثيّةُ ← بكسلٌ في العالمِ عندَ تقريبٍ ما. */
export function project(point: LatLng, zoom: number): { readonly x: number; readonly y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, point.lat));
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((point.lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

/** والعكسُ: بكسلٌ في العالمِ ← إحداثيّةٌ. */
export function unproject(pixel: { readonly x: number; readonly y: number }, zoom: number): LatLng {
  const scale = TILE_SIZE * 2 ** zoom;
  const lng = (pixel.x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * pixel.y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

/** المركزُ بعدَ سحبِ الإصبعِ `(dx, dy)` بكسلاً: الخريطةُ تتبعُ الإصبعَ فيتحرّكُ المركزُ عكسَه. */
export function panCenter(center: LatLng, zoom: number, dx: number, dy: number): LatLng {
  const pixel = project(center, zoom);
  return unproject({ x: pixel.x - dx, y: pixel.y - dy }, zoom);
}

export interface TilePlacement {
  readonly key: string;
  readonly url: string;
  readonly left: number;
  readonly top: number;
}

/** البلاطاتُ التي تُغطّي إطاراً عرضُه `width` وارتفاعُه `height` حولَ المركزِ. */
export function tilesFor(
  center: LatLng,
  zoom: number,
  width: number,
  height: number,
  template: string = tileTemplate(),
): readonly TilePlacement[] {
  const pixel = project(center, zoom);
  const left = pixel.x - width / 2;
  const top = pixel.y - height / 2;
  const count = 2 ** zoom;
  const tiles: TilePlacement[] = [];
  for (let ty = Math.floor(top / TILE_SIZE); ty <= Math.floor((top + height) / TILE_SIZE); ty++) {
    if (ty < 0 || ty >= count) continue;
    for (
      let tx = Math.floor(left / TILE_SIZE);
      tx <= Math.floor((left + width) / TILE_SIZE);
      tx++
    ) {
      const wrapped = ((tx % count) + count) % count;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        url: template
          .replace("{z}", String(zoom))
          .replace("{x}", String(wrapped))
          .replace("{y}", String(ty)),
        left: Math.round(tx * TILE_SIZE - left),
        top: Math.round(ty * TILE_SIZE - top),
      });
    }
  }
  return tiles;
}

/** تقريبُ الإحداثيّةِ إلى ستِّ منازلَ (~١١ سم) — دقّةُ العقدِ نفسُها في `formatPoint`. */
export function roundPoint(point: LatLng): LatLng {
  return {
    lat: Math.round(point.lat * 1e6) / 1e6,
    lng: Math.round(point.lng * 1e6) / 1e6,
  };
}
