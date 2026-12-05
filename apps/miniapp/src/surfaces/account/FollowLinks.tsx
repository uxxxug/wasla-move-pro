/**
 * الغرض: «تابِع وَصْلَة» في «حسابي» للراكبِ والسائق (`WR-57` · ADR 0319) — زرّانِ يفتحانِ صفحتَي
 *   فيسبوك وإنستغرام خارجَ تيليجرام بـ`openLink`.
 * الحالة: منفّذ فعلياً — 2026-11-21.
 * ينتمي إلى: apps/miniapp/src/surfaces/account
 * يُستخدم من: `rider/account/AccountScreen.tsx`، `driver/account/AccountScreen.tsx`.
 *
 * النصوصُ تأتي من الشاشةِ نفسِها (مفاتيحُ دورِها `rider.account.follow.*` أو `driver.account.follow.*`)
 * لأنَّ كلَّ دورٍ في جزءٍ مستقلٍّ من القاموس؛ والروابطُ من `packages/shared/social-links`.
 */

import {
  SOCIAL_NETWORKS,
  type SocialNetwork,
} from "../../../../../packages/shared/social-links/index.ts";
import { Glyph } from "../../system/ui/icons.tsx";

export interface FollowLinksProps {
  readonly label: string;
  readonly labels: Readonly<Record<SocialNetwork, string>>;
  readonly onOpen: (network: SocialNetwork) => void;
}

export function FollowLinks({ label, labels, onOpen }: FollowLinksProps) {
  return (
    <nav className="ac__links" aria-label={label}>
      {SOCIAL_NETWORKS.map((network) => (
        <button
          key={network}
          type="button"
          className="ac__link"
          data-follow={network}
          onClick={() => onOpen(network)}
        >
          <span className="ac__link-icon">
            <Glyph name={network} />
          </span>
          <span className="ac__link-label">{labels[network]}</span>
        </button>
      ))}
    </nav>
  );
}
