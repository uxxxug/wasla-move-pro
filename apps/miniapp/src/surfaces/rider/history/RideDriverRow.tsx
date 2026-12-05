/**
 * `WR-55` (ADR 0317) — صفُّ «سائقُ الرحلة» تحتَ بطاقةِ رحلةٍ منتهيةٍ في «رحلاتي»:
 * الاسمُ الأوّلُ، و«مراسلة السائق» (تفتحُ الغرفةَ المباشرة)، و«إضافة للمفضّلة».
 * الغرفةُ تُنشأُ على الخادمِ من الطلبِ نفسِه، فلا يُراسَلُ إلّا سائقٌ جمعَته بالراكبِ رحلة.
 */

import { useEffect, useRef, useState } from "react";
import {
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { Glyph } from "../../../system/ui/icons.tsx";
import { openDirectThread, type RideDriverItem } from "../../direct/direct-api.ts";

export interface RideDriverRowProps {
  readonly item: RideDriverItem;
  readonly language: MiniAppLanguage;
  readonly onOpen: (seed: {
    readonly threadId: string;
    readonly driverId: string | null;
    readonly firstName: string | null;
    readonly favorite: boolean;
  }) => void;
  readonly onChanged: (item: RideDriverItem) => void;
  readonly open?: typeof openDirectThread;
}

export function RideDriverRow({
  item,
  language,
  onOpen,
  onChanged,
  open = openDirectThread,
}: RideDriverRowProps) {
  const t = miniAppTranslator(language);
  const [busy, setBusy] = useState<"chat" | "favorite" | null>(null);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const chat = async () => {
    if (busy !== null) return;
    setFailed(false);
    if (item.threadId !== null) {
      onOpen({
        threadId: item.threadId,
        driverId: item.driverId,
        firstName: item.firstName,
        favorite: item.favorite,
      });
      return;
    }
    setBusy("chat");
    try {
      const opened = await open({ orderId: item.orderId }, "open");
      if (!mounted.current) return;
      if (opened === null) {
        setFailed(true);
        return;
      }
      const favorite = opened.state?.favorite ?? item.favorite;
      onChanged({ ...item, threadId: opened.threadId, favorite });
      onOpen({
        threadId: opened.threadId,
        driverId: item.driverId,
        firstName: item.firstName,
        favorite,
      });
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const toggleFavorite = async () => {
    if (busy !== null) return;
    setBusy("favorite");
    setFailed(false);
    try {
      const opened = await open(
        { orderId: item.orderId },
        item.favorite ? "unfavorite" : "favorite",
      );
      if (!mounted.current) return;
      if (opened === null) {
        setFailed(true);
        return;
      }
      onChanged({
        ...item,
        threadId: opened.threadId,
        favorite: opened.state?.favorite ?? !item.favorite,
      });
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className="hs__driver">
      <p className="hs__driver-name">
        <Glyph name="car" className="hs__driver-icon" />
        {t("rider.history.driver.label").replace(
          "{name}",
          item.firstName ?? t("rider.history.driver.unnamed"),
        )}
      </p>
      <div className="hs__driver-actions">
        <button
          type="button"
          className="hs__driver-action"
          disabled={busy !== null}
          aria-busy={busy === "chat"}
          onClick={() => void chat()}
        >
          <Glyph name="chat" className="hs__driver-action-icon" />
          {t("rider.history.driver.chat")}
        </button>
        <button
          type="button"
          className={
            item.favorite ? "hs__driver-action hs__driver-action--on" : "hs__driver-action"
          }
          disabled={busy !== null}
          aria-busy={busy === "favorite"}
          aria-pressed={item.favorite}
          onClick={() => void toggleFavorite()}
        >
          <Glyph name="heart" className="hs__driver-action-icon" />
          {t(item.favorite ? "rider.history.driver.favorited" : "rider.history.driver.favorite")}
        </button>
      </div>
      {failed ? (
        <p className="hs__driver-error" role="alert">
          {t("rider.history.driver.failed")}
        </p>
      ) : null}
    </div>
  );
}
