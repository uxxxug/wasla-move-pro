/**
 * `WR-55` (ADR 0317) — «إضافة السائق للمفضّلة» أثناءَ الرحلة، في كتلةِ السائقِ نفسِها.
 * الحالُ الأولى من الخادم (`/v1/direct/ride-drivers`)، والزرُّ لا يُرسَمُ قبلَها كي لا يقولَ
 * «أضِف» لسائقٍ في المفضّلةِ أصلاً. الإضافةُ تُنشئُ الغرفةَ المباشرةَ ويظهرُ الراكبُ في «عملائي».
 */

import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../../system/ui/icons.tsx";
import { listRideDrivers, openDirectThread } from "../../direct/direct-api.ts";

export interface FavoriteDriverButtonProps {
  readonly orderId: string;
  readonly t: (key: string) => string;
  readonly read?: typeof listRideDrivers;
  readonly open?: typeof openDirectThread;
}

export function FavoriteDriverButton({
  orderId,
  t,
  read = listRideDrivers,
  open = openDirectThread,
}: FavoriteDriverButtonProps) {
  const [favorite, setFavorite] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void read([orderId])
      .then((items) => {
        if (cancelled) return;
        const row = items.find((item) => item.orderId === orderId);
        if (row !== undefined) setFavorite(row.favorite);
      })
      .catch(() => {
        // بلا حالٍ أولى لا يُرسَمُ الزرّ — إضافةٌ لا تُعطِّلُ شاشةَ الرحلة.
      });
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, [orderId, read]);

  if (favorite === null) return null;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const opened = await open({ orderId }, favorite ? "unfavorite" : "favorite");
      if (!mounted.current) return;
      if (opened === null) setFailed(true);
      else setFavorite(opened.state?.favorite ?? !favorite);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <div className="ar__favorite">
      <button
        type="button"
        className={favorite ? "ar__favorite-btn ar__favorite-btn--on" : "ar__favorite-btn"}
        aria-pressed={favorite}
        aria-busy={busy}
        disabled={busy}
        onClick={() => void toggle()}
      >
        <Glyph name="heart" className="ar__favorite-icon" />
        {t(favorite ? "rider.active.favorite.on" : "rider.active.favorite.add")}
      </button>
      {failed ? (
        <p className="ar__favorite-error" role="alert">
          {t("rider.active.favorite.failed")}
        </p>
      ) : null}
    </div>
  );
}
