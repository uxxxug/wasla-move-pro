/**
 * الغرض: `WR-57` (ADR 0319) — فاتحُ صفحتَي وَصْلَة على فيسبوك وإنستغرام خارجَ تيليجرام، يُمرِّرُه
 *   الجذرانِ إلى «حسابي».
 * الحالة: منفّذ فعلياً — 2026-11-21.
 * ينتمي إلى: apps/miniapp/src/shell
 *
 * في `shell` لا في `surfaces/account`: الجذرانِ في حِملِ السطحِ الأوّلِ، وحزمةُ الحسابِ مؤجَّلةٌ
 * (F1-09 · D-30)، فاستيرادُ الفاتحِ من هناك كانَ يجرُّها إلى الحِملِ الأوّل.
 */

import {
  SOCIAL_LINKS,
  type SocialNetwork,
} from "../../../../packages/shared/social-links/index.ts";
import { openExternalLink } from "../tg/index.ts";

export function openSocial(network: SocialNetwork): void {
  openExternalLink(SOCIAL_LINKS[network]);
}
