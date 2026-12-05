/**
 * `WR-55` (ADR 0317) — «عملائي»: لا يظهرُ هنا عميلٌ إلّا إن أضافَ السائقَ إلى مفضّلتِه أو راسلَه.
 *
 * السائقُ يرى الاسمَ الأوّلَ وعددَ الرحلاتِ معاً فقط. ولا يبدأُ محادثةً: يكتبُ بعدَ أن يبدأَها
 * العميل، ثمَّ في أيِّ وقتٍ إن سمحَ العميل، أو خلالَ نافذةِ الردِّ و«السائقُ في الطريق» إن لم يسمح.
 * الحكمُ كلُّه حكمُ الخادم (`writable`/`reason`) — الشاشةُ تشرحُه ولا تخمّنُه.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import { Glyph, IconChevron } from "../../../system/ui/icons.tsx";
import type { DirectThreadView } from "../../chat/order-chat-client.ts";
import { DirectThreadPanel } from "../../direct/DirectThreadPanel.tsx";
import { type DirectClientItem, listDirectClients } from "../../direct/direct-api.ts";
import { directCardsLabels } from "../../direct/direct-cards-labels.ts";
import { byRecentActivity, clockText, initialOf } from "../../direct/direct-view.ts";
import { driverChatLabels } from "../job/driver-chat-labels.ts";

export interface ClientsScreenProps {
  readonly language?: MiniAppLanguage;
  readonly threadId: string | null;
  readonly onSelect: (threadId: string) => void;
  /** `WR-75` (ADR 0337) — «فتح الطلب» من بطاقةِ `move_order`: إلى الشاشةِ القائمةِ وحدَها. */
  readonly onOpenOrder?: (orderId: string) => void;
  readonly openChat?: boolean;
  readonly list?: typeof listDirectClients;
}

type ListState =
  | { readonly kind: "reading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly items: readonly DirectClientItem[] };

export function ClientsScreen({
  language = MINIAPP_DEFAULT_LANGUAGE,
  threadId,
  onSelect,
  onOpenOrder,
  openChat = false,
  list = listDirectClients,
}: ClientsScreenProps) {
  const t = miniAppTranslator(language);
  const [state, setState] = useState<ListState>({ kind: "reading" });
  const [live, setLive] = useState<Readonly<Record<string, DirectThreadView>>>({});
  const [names, setNames] = useState<Readonly<Record<string, string | null>>>({});
  const mounted = useRef(true);
  const issued = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const question = ++issued.current;
    try {
      const result = await list();
      if (!mounted.current || question !== issued.current) return;
      setState({ kind: "ready", items: result.items });
    } catch {
      if (!mounted.current || question !== issued.current) return;
      setState((current) => (current.kind === "ready" ? current : { kind: "failed" }));
    }
  }, [list]);

  useEffect(() => {
    void load();
  }, [load]);

  const onState = useCallback((id: string, next: DirectThreadView, name?: string | null) => {
    setLive((current) => ({ ...current, [id]: next }));
    if (name !== undefined) setNames((current) => ({ ...current, [id]: name }));
  }, []);

  const items = state.kind === "ready" ? state.items : [];

  const ridesLine = (item: DirectClientItem | null): string | null => {
    if (item === null || item.ridesTogether === 0) return null;
    return t("driver.clients.rides").replace("{count}", String(item.ridesTogether));
  };

  if (threadId !== null) {
    const item = items.find((row) => row.threadId === threadId) ?? null;
    const threadState = live[threadId] ?? item?.state ?? null;
    const name = item?.firstName ?? names[threadId] ?? null;
    return (
      <div className="dc__screen">
        <DirectThreadPanel
          key={threadId}
          threadId={threadId}
          name={name}
          unnamed={t("driver.clients.unnamed")}
          meta={ridesLine(item)}
          favorite={threadState?.favorite ?? item?.favorite ?? false}
          favoriteBadge={t("driver.clients.badge")}
          state={threadState}
          chatLabels={driverChatLabels(t)}
          headStatus={(view) => {
            if (view === null) return t("driver.clients.status.unknown");
            if (!view.writable) return t("driver.clients.status.waiting");
            if (view.riderAllowsDriverAnytime) return t("driver.clients.status.anytime");
            const until = clockText(view.driverCanWriteUntil, language);
            return until === null
              ? t("driver.clients.status.open")
              : t("driver.clients.status.until").replace("{time}", until);
          }}
          lockText={(view) =>
            view.writable
              ? null
              : view.reason === "wait_rider"
                ? t("driver.clients.lock.waitRider")
                : t("driver.clients.lock.riderRestricted")
          }
          settings={(view) => [
            {
              setting: "accept_offline",
              label: t("driver.clients.setting.acceptOffline"),
              hint: t(
                view.driverAcceptsOffline
                  ? "driver.clients.setting.acceptOfflineOn"
                  : "driver.clients.setting.acceptOfflineOff",
              ),
              checked: view.driverAcceptsOffline,
            },
          ]}
          settingsTitle={t("driver.clients.settings.title")}
          settingFailed={t("driver.clients.settings.failed")}
          cardsLabels={directCardsLabels(t, "driver.clients.cards")}
          language={language}
          {...(onOpenOrder === undefined ? {} : { onOpenOrder })}
          onState={(next, counterpart) => onState(threadId, next, counterpart)}
          initiallyOpen={openChat}
        />
      </div>
    );
  }

  if (state.kind === "reading") {
    return (
      <div className="dc__screen" aria-busy="true">
        <p className="sys__hint">{t("driver.clients.reading")}</p>
        <Skeleton />
      </div>
    );
  }

  if (state.kind === "failed") {
    return (
      <div className="sys" role="alert">
        <p className="sys__body">{t("driver.clients.loadFailed")}</p>
        <button
          type="button"
          className="sys__action"
          onClick={() => {
            setState({ kind: "reading" });
            void load();
          }}
        >
          {t("driver.clients.retry")}
        </button>
      </div>
    );
  }

  const merged = byRecentActivity(
    items.map((row) => ({ ...row, state: live[row.threadId] ?? row.state })),
  );

  return (
    <div className="dc__screen">
      <p className="dc__intro">{t("driver.clients.intro")}</p>
      {merged.length === 0 ? (
        <div className="dc__empty">
          <span className="dc__empty-icon" aria-hidden="true">
            <Glyph name="people" />
          </span>
          <p className="dc__empty-title">{t("driver.clients.empty.title")}</p>
          <p className="dc__empty-body">{t("driver.clients.empty.body")}</p>
        </div>
      ) : (
        <ul className="dc__list">
          {merged.map((item) => {
            const initial = initialOf(item.firstName);
            const rides = ridesLine(item);
            return (
              <li key={item.threadId} className="dc__item">
                <button type="button" className="dc__row" onClick={() => onSelect(item.threadId)}>
                  <span className="dc__avatar" aria-hidden="true">
                    {initial ?? <Glyph name="account" className="dc__avatar-icon" />}
                  </span>
                  <span className="dc__row-text">
                    <span className="dc__name">
                      {item.firstName ?? t("driver.clients.unnamed")}
                      {item.state.favorite ? (
                        <Glyph name="heart" className="dc__name-heart" />
                      ) : null}
                    </span>
                    <span className="dc__meta">
                      {item.state.writable
                        ? t("driver.clients.row.canWrite")
                        : t("driver.clients.row.waiting")}
                      {rides === null ? null : ` · ${rides}`}
                    </span>
                  </span>
                  {item.state.unread > 0 ? (
                    <span className="dc__unread">
                      <span aria-hidden="true">
                        {item.state.unread > 99 ? "99+" : item.state.unread}
                      </span>
                      <span className="dc__sr">
                        {t("driver.clients.unread").replace("{count}", String(item.state.unread))}
                      </span>
                    </span>
                  ) : null}
                  <IconChevron className="dc__chevron" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
