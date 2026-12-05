/**
 * الغرض: يحوّلُ هدفَ الهبوطِ (`ride_<id>` · `history` · …) إلى الحالةِ الأولى لموجِّهِ سطحِ
 *   الراكبِ (`ADR 0213`). دالّةٌ خالصةٌ تُختبَرُ وحدَها.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider
 *
 * الهبوطُ **بعدَ** شاشةِ الترحيبِ لا بدلَها: الموافقاتُ بوّابةٌ لا يتخطّاها رابطٌ (`F2-01`)؛ فمن
 * فتحَ «تابع رحلتك» يمرُّ بالترحيبِ ثمّ يجدُ رحلتَه لا الشاشةَ الرئيسةَ.
 */

import { decodeMiniAppTarget } from "../../../../../packages/shared/miniapp-link/index.ts";

export interface RiderEntryState {
  readonly followed: string | null;
  readonly summarized: string | null;
  readonly browsed: boolean;
  readonly notificationsOpen: boolean;
  readonly account: boolean;
  readonly support: { readonly orderId: string | null } | null;
  readonly sosOpen: boolean;
  /**
   * `WR-55` (ADR 0317): «سائقوني المفضّلون» مفتوحةٌ، و`threadId` غرفةٌ بعينِها (من إشعارِ رسالةٍ
   * مباشرة) — `null` ⇒ القائمة.
   */
  readonly favorites: { readonly threadId: string | null } | null;
}

const HOME: RiderEntryState = {
  followed: null,
  summarized: null,
  browsed: false,
  notificationsOpen: false,
  account: false,
  support: null,
  sosOpen: false,
  favorites: null,
};

export function riderEntryState(raw: string | null | undefined): RiderEntryState {
  const target = decodeMiniAppTarget(raw, "rider");
  if (target === null || target.audience !== "rider") return HOME;
  if ("id" in target) {
    if (target.screen === "ride") return { ...HOME, followed: target.id };
    if (target.screen === "direct") return { ...HOME, favorites: { threadId: target.id } };
    return { ...HOME, summarized: target.id };
  }
  switch (target.screen) {
    case "history":
      return { ...HOME, browsed: true };
    case "notifications":
      return { ...HOME, notificationsOpen: true };
    case "account":
      return { ...HOME, account: true };
    case "support":
      return { ...HOME, support: { orderId: null } };
    case "sos":
      return { ...HOME, sosOpen: true };
    case "favorites":
      return { ...HOME, favorites: { threadId: null } };
    default:
      return HOME;
  }
}

/**
 * `WR-29` (ADR 0303): هل هذا هبوطاً **بلا هدفٍ صريحٍ** (الشاشةُ الرئيسة)؟ فحُكمُ
 * الراكبِ الذي فتحَ التطبيقَ بلا وصلةٍ — وبعدَ استردادِ جلسةٍ أثناءَ رحلةٍ — هو
 * أن يُتبِعَ رحلتَهُ الجاريةَ كما يُتبِعُ السائقُ مهمّتَه (`WR-20`). دالّةٌ خالصةٌ
 * تُختبَرُ وحدَها.
 */
export function isDefaultRiderEntry(state: RiderEntryState): boolean {
  return (
    state.followed === null &&
    state.summarized === null &&
    !state.browsed &&
    !state.notificationsOpen &&
    !state.account &&
    state.support === null &&
    !state.sosOpen &&
    state.favorites === null
  );
}
