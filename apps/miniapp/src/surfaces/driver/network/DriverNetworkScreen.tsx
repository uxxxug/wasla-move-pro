/**
 * الغرض: «شبكتي» للسائق (Screen 03 — نسخةُ WR-62 · WR-64): بطاقةُ وصلة، والتحقّقُ من هويّةٍ وشبكةُ الثقة
 *   (`TrustNetworkPanel` · ADR 0326)، وقسمُ «اربح معنا»
 *   (شاشةُ الإحالاتِ القائمةُ كاملةً بجولةِ إرشادِها)، و«عملائي» كما بُنيَت قبلًا (ADR 0325).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `driver/DriverRoot.tsx` (تبويبُ «شبكتي» — تحميلٌ متأخّر).
 *
 * - الإحالاتُ والعملاءُ **لا يُنسَخون**: الشاشتانِ القائمتانِ تُحمَّلانِ متأخّرتَين كما هما، وأهدافُ
 *   جولةِ «اربح معنا» (`earn-link-*`) داخلَهما كما كانت.
 * - `focus`: الرابطُ العميقُ `referrals` يُظهِرُ القسمَ 3، و`clients` يُظهِرُ القسمَ 4 — مرّةً عندَ
 *   أوّلِ رسمٍ لا كلَّ رسم.
 */

import "../../../styles/wasla-network/tokens.css";
import "../../../styles/wasla-network/network.css";
import { lazy, Suspense, useEffect, useRef } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import { MobilityRoutinePanel } from "../../shared/network/MobilityRoutinePanel.tsx";
import { MyWaslaCard } from "../../shared/network/MyWaslaCard.tsx";
import { TrustNetworkPanel } from "../../shared/network/TrustNetworkPanel.tsx";

const ReferralsScreen = lazy(() =>
  import("../referrals/ReferralsScreen.tsx").then((m) => ({ default: m.ReferralsScreen })),
);
const ClientsScreen = lazy(() =>
  import("../clients/ClientsScreen.tsx").then((m) => ({ default: m.ClientsScreen })),
);

export type DriverNetworkFocus = "referrals" | "clients" | null;

export interface DriverNetworkScreenProps {
  readonly language?: MiniAppLanguage;
  /** معرّفُ وصلةَ من حالةِ المشاهدِ المحمَّلة — يُعرَضُ في البطاقةِ حينَ يغيبُ QR (ADR 0325). */
  readonly waslaCode?: string | null;
  /** فتحُ غرفةِ عميلٍ — تدفّقٌ يملكُه `DriverRoot`. */
  readonly onOpenClient: (threadId: string) => void;
  readonly focus?: DriverNetworkFocus;
}

export function DriverNetworkScreen({
  language = MINIAPP_DEFAULT_LANGUAGE,
  waslaCode = null,
  onOpenClient,
  focus = null,
}: DriverNetworkScreenProps) {
  const t = miniAppTranslator(language);
  const referrals = useRef<HTMLElement>(null);
  const clients = useRef<HTMLElement>(null);
  useEffect(() => {
    const target =
      focus === "referrals" ? referrals.current : focus === "clients" ? clients.current : null;
    if (target !== null && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "start" });
    }
  }, [focus]);
  return (
    <section data-wasla-network="" className="wn" aria-label={t("network.region")}>
      <MyWaslaCard language={language} waslaCode={waslaCode} />
      <TrustNetworkPanel language={language} />
      <MobilityRoutinePanel language={language} />
      <section
        ref={referrals}
        className="wn__section"
        aria-label={t("network.referrals.title")}
        data-network-section="referrals"
      >
        <h2 className="wn__title">{t("network.referrals.title")}</h2>
        <Suspense fallback={<Skeleton />}>
          <ReferralsScreen language={language} showTitle={false} />
        </Suspense>
      </section>
      <section
        ref={clients}
        className="wn__section"
        aria-label={t("network.clients.title")}
        data-network-section="clients"
      >
        <h2 className="wn__title">{t("network.clients.title")}</h2>
        <Suspense fallback={<Skeleton />}>
          <ClientsScreen language={language} threadId={null} onSelect={onOpenClient} />
        </Suspense>
      </section>
    </section>
  );
}
