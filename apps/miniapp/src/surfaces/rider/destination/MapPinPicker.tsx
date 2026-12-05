/**
 * الغرض: «حدِّد على الخريطة» — البند `WR-44`. خريطةٌ مُبلَّطةٌ تُسحَبُ بالإصبعِ ودبّوسٌ ثابتٌ في
 *   وسطِها؛ يُحرِّكُ الراكبُ الخريطةَ حتّى يقعَ الدبّوسُ على مكانِه ثمَّ يعتمدُه. هذا مخرجُ مَن
 *   لم يجدْ مكانَه بالاسمِ: لا يبقى عالقاً أمامَ «لا نتيجة».
 * الحالة: منفّذ فعلياً — البند `WR-44`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/destination
 * يُستخدم من: `DestinationScreen.tsx`.
 *
 * حدودٌ معلَنةٌ:
 *   ــ لا مكتبةَ خرائطَ: صورُ بلاطِ OpenStreetMap وحسابُ `map-pin.ts`. لا بحثَ ولا مسارَ ههنا.
 *   ــ النقطةُ المختارةُ **لا تُعتمَدُ هنا**: تُسلَّمُ إلى `resolveDestination` فتُصادَقُ على حدِّ
 *      منطقةِ الخدمةِ ثمَّ تظهرُ بطاقتُها وزرُّ التأكيدِ كأيِّ نقطةٍ أخرى (المصدرُ `MAP_PIN`).
 */

import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { GuideArrow } from "../../../system/ui/GuideArrow.tsx";
import {
  clampZoom,
  type LatLng,
  MAP_DEFAULT_ZOOM,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  panCenter,
  roundPoint,
  tilesFor,
} from "./map-pin.ts";

export interface MapPinPickerProps {
  readonly center: LatLng;
  readonly t: (key: string) => string;
  readonly onPick: (point: LatLng) => void;
  readonly onCancel: () => void;
  /** قالبُ البلاطِ — يُحقَنُ في الاختبارِ فلا تُطلَبُ صورٌ من الشبكة. */
  readonly tileTemplate?: string;
}

const FALLBACK_SIZE = { width: 340, height: 288 };

export function MapPinPicker({
  center: initial,
  t,
  onPick,
  onCancel,
  tileTemplate,
}: MapPinPickerProps) {
  const [center, setCenter] = useState<LatLng>(initial);
  const [zoom, setZoom] = useState(MAP_DEFAULT_ZOOM);
  const [moved, setMoved] = useState(false);
  const [size, setSize] = useState(FALLBACK_SIZE);
  const frame = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; y: number; center: LatLng } | null>(null);

  useEffect(() => {
    setCenter(initial);
  }, [initial]);

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width > 0 && height > 0) setSize({ width, height });
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      drag.current = { x: event.clientX, y: event.clientY, center };
      if (typeof event.currentTarget.setPointerCapture === "function") {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    },
    [center],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const start = drag.current;
      if (start === null) return;
      event.preventDefault();
      setCenter(panCenter(start.center, zoom, event.clientX - start.x, event.clientY - start.y));
      setMoved(true);
    },
    [zoom],
  );

  const endDrag = useCallback(() => {
    drag.current = null;
  }, []);

  const tiles = tilesFor(center, zoom, size.width, size.height, tileTemplate);

  return (
    <div className="mp">
      <p className="sys__hint">{t("rider.place.map.prompt")}</p>
      <div
        ref={frame}
        className="mp__frame"
        role="application"
        aria-label={t("rider.place.map.label")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {tiles.map((tile) => (
          <img
            key={tile.key}
            className="mp__tile"
            src={tile.url}
            alt=""
            draggable={false}
            style={{ left: `${tile.left}px`, top: `${tile.top}px` }}
          />
        ))}
        <svg className="mp__pin" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M12 22s-7-6.4-7-12a7 7 0 0 1 14 0c0 5.6-7 12-7 12zm0-9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"
            fill="currentColor"
          />
        </svg>
        <div className="mp__zoom">
          <button
            type="button"
            aria-label={t("rider.place.map.zoomIn")}
            disabled={zoom >= MAP_MAX_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value + 1))}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path
                d="M12 5v14M5 12h14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            aria-label={t("rider.place.map.zoomOut")}
            disabled={zoom <= MAP_MIN_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value - 1))}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
              <path
                d="M5 12h14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <span className="mp__credit">{t("rider.place.map.credit")}</span>
      </div>
      <div className="mp__actions">
        <GuideArrow active={moved} label={t("rider.place.map.guide")} scrollOnShow={false}>
          <button type="button" className="sys__action" onClick={() => onPick(roundPoint(center))}>
            {t("rider.place.map.use")}
          </button>
        </GuideArrow>
        <button type="button" className="rd__back" onClick={() => onCancel()}>
          {t("rider.place.map.cancel")}
        </button>
      </div>
    </div>
  );
}
