/**
 * `WR-75` (ADR 0337) — نصوصُ البطاقاتِ التنفيذيّة من القاموس. البادئةُ لكلِّ سطح
 * (`rider.favorites.cards` في حزمةِ `rider-ride` · `driver.clients.cards` في حزمةِ `driver`)
 * كي يُحمَّلَ كلُّ نصٍّ معَ شاشتِه.
 */

import type { DirectCardsLabels } from "./DirectThreadCards.tsx";

const ORDER_STATUSES: ReadonlySet<string> = new Set([
  "searching",
  "matched",
  "in_progress",
  "completed",
  "cancelled",
]);

export function directCardsLabels(
  t: (key: string) => string,
  prefix: "rider.favorites.cards" | "driver.clients.cards",
): DirectCardsLabels {
  const k = (key: string) => t(`${prefix}.${key}`);
  return {
    title: k("title"),
    loading: k("loading"),
    failed: k("failed"),
    retry: k("retry"),
    already: k("already"),
    rejected: k("rejected"),
    actionFailed: k("actionFailed"),
    window: k("window"),
    states: {
      scheduled: k("state.scheduled"),
      checkinOpen: k("state.checkinOpen"),
      present: k("state.present"),
      confirmed: k("state.confirmed"),
      handedOff: k("state.handedOff"),
    },
    actions: {
      present: k("action.present"),
      absent: k("action.absent"),
      cancel: k("action.cancel"),
      confirm: k("action.confirm"),
      apologize: k("action.apologize"),
      recover: k("action.recover"),
      link: k("action.link"),
      openOrder: k("action.openOrder"),
    },
    reason: k("reason"),
    reasonSend: k("reasonSend"),
    reasonDismiss: k("reasonDismiss"),
    chooseTitle: k("chooseTitle"),
    orderActive: k("orderActive"),
    orderLinked: k("orderLinked"),
    orderUnlinked: k("orderUnlinked"),
    orderStatus: (status) => k(`orderStatus.${ORDER_STATUSES.has(status) ? status : "other"}`),
  };
}
