/**
 * الغرض: «شبكتي» للراكب (Screen 02 — نسخةُ WR-62 · WR-64): بطاقةُ وصلة، والتحقّقُ من هويّةٍ وبطاقةُ
 *   الثقةِ والدوائرُ والتزكيات (`TrustNetworkPanel` · ADR 0326)، و«سائقوني المفضّلون» كما بُنيَت قبلًا (ADR 0325).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `rider/RiderRoot.tsx` (تبويبُ «شبكتي» — تحميلٌ متأخّر).
 *
 * المفضّلون **لا يُنسَخون**: الشاشةُ القائمةُ نفسُها تُحمَّلُ متأخّرةً من حزمتِها، وفتحُ غرفةٍ يُرفَعُ
 * إلى `RiderRoot` (تدفّقٌ فوقَ التبويبِ يعودُ الرجوعُ منه إلى «شبكتي»).
 */

import "../../../styles/wasla-network/tokens.css";
import "../../../styles/wasla-network/network.css";
import { lazy, Suspense } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import {
  MobilityRoutinePanel,
  type RequestRide,
} from "../../shared/network/MobilityRoutinePanel.tsx";
import { MyWaslaCard } from "../../shared/network/MyWaslaCard.tsx";
import { TrustNetworkPanel } from "../../shared/network/TrustNetworkPanel.tsx";

const FavoritesScreen = lazy(() =>
  import("../favorites/FavoritesScreen.tsx").then((m) => ({ default: m.FavoritesScreen })),
);

export interface NetworkRootScreenProps {
  readonly language?: MiniAppLanguage;
  /** معرّفُ وصلةَ من حالةِ المشاهدِ المحمَّلة — يُعرَضُ في البطاقةِ حينَ يغيبُ QR (ADR 0325). */
  readonly waslaCode?: string | null;
  /** فتحُ غرفةِ سائقٍ مفضّلٍ — تدفّقٌ يملكُه `RiderRoot`. */
  readonly onOpenFavorite: (threadId: string) => void;
  /** `WR-67` — «اطلب الرحلة الآن» من بديلِ Wasla Move: تعبئةُ شاشةِ الطلبِ يملكُها `RiderRoot`. */
  readonly onRequestRide?: RequestRide;
}

export function NetworkRootScreen({
  language = MINIAPP_DEFAULT_LANGUAGE,
  waslaCode = null,
  onOpenFavorite,
  onRequestRide,
}: NetworkRootScreenProps) {
  const t = miniAppTranslator(language);
  return (
    <section data-wasla-network="" className="wn" aria-label={t("network.region")}>
      <MyWaslaCard language={language} waslaCode={waslaCode} />
      <TrustNetworkPanel language={language} />
      <MobilityRoutinePanel
        language={language}
        {...(onRequestRide === undefined ? {} : { onRequestRide })}
      />
      <section className="wn__section" aria-label={t("network.favorites.title")}>
        <h2 className="wn__title">{t("network.favorites.title")}</h2>
        <Suspense fallback={<Skeleton />}>
          <FavoritesScreen
            language={language}
            threadId={null}
            onSelect={(threadId) => {
              if (threadId !== null) onOpenFavorite(threadId);
            }}
          />
        </Suspense>
      </section>
    </section>
  );
}
