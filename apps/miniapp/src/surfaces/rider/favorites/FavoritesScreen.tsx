/**
 * `WR-55` (ADR 0317) — «سائقوني المفضّلون»: قائمةُ من اختارَهم الراكبُ ومن راسلَهم، ومنها غرفةُ
 * المحادثةِ المباشرة (رسالةٌ واتّصالٌ يصلانِ السائقَ إشعاراً ولو لم يكن فاتحاً التطبيق).
 *
 * الشاشةُ لا تملكُ اختيارَها: `threadId` يأتي من الجذرِ كي يعيدَ زرُّ الرجوعِ (الهاتفِ أو الإطار)
 * من الغرفةِ إلى القائمةِ ثمَّ إلى الحساب، لا من الغرفةِ إلى تيليجرام.
 */

// `D-33` · `ADR 0188`: نصوصُ المحادثةِ والمفضّلةِ في جزءِ `rider-ride` — تُسجَّلُ معَ الشاشةِ نفسِها.
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-ride.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import { Glyph, IconChevron } from "../../../system/ui/icons.tsx";
import type { DirectThreadView } from "../../chat/order-chat-client.ts";
import { type DirectSettingRow, DirectThreadPanel } from "../../direct/DirectThreadPanel.tsx";
import {
  type FavoriteDriverItem,
  listFavoriteDrivers,
  openDirectThread,
} from "../../direct/direct-api.ts";
import { directCardsLabels } from "../../direct/direct-cards-labels.ts";
import { byRecentActivity, clockText, initialOf, stillAhead } from "../../direct/direct-view.ts";
import { riderChatLabels } from "../active/rider-chat-labels.ts";

/** ما يعرفُه من فتحَ الغرفةَ من خارجِ القائمة (سجلُّ الرحلات) قبلَ أن تصلَ القائمة. */
export interface FavoriteSeed {
  readonly threadId: string;
  readonly driverId: string | null;
  readonly firstName: string | null;
  readonly favorite: boolean;
}

export interface FavoritesScreenProps {
  readonly language?: MiniAppLanguage;
  readonly threadId: string | null;
  readonly onSelect: (threadId: string | null) => void;
  /** `WR-75` (ADR 0337) — «فتح الطلب» من بطاقةِ `move_order`: إلى الشاشةِ القائمةِ وحدَها. */
  readonly onOpenOrder?: (orderId: string) => void;
  readonly seed?: FavoriteSeed | null;
  /** فُتحَت الغرفةُ من إشعار ⇒ المحادثةُ مفتوحةٌ مباشرة. */
  readonly openChat?: boolean;
  readonly list?: typeof listFavoriteDrivers;
  readonly open?: typeof openDirectThread;
  readonly now?: () => number;
}

type ListState =
  | { readonly kind: "reading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly items: readonly FavoriteDriverItem[] };

export function FavoritesScreen({
  language = MINIAPP_DEFAULT_LANGUAGE,
  threadId,
  onSelect,
  onOpenOrder,
  seed = null,
  openChat = false,
  list = listFavoriteDrivers,
  open = openDirectThread,
  now = Date.now,
}: FavoritesScreenProps) {
  const t = miniAppTranslator(language);
  const [state, setState] = useState<ListState>({ kind: "reading" });
  /** حالٌ أحدثُ من القائمةِ لكلِّ غرفة (من لقطاتِ المحادثةِ أو الإعدادات). */
  const [live, setLive] = useState<Readonly<Record<string, DirectThreadView>>>({});
  const [names, setNames] = useState<Readonly<Record<string, string | null>>>({});
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favoriteFailed, setFavoriteFailed] = useState(false);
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

  // تُقرأُ القائمةُ عندَ الدخولِ — ولو هبطَ الراكبُ على غرفةٍ من إشعارٍ، فمنها اسمُ السائقِ
  // ومعرّفُه لزرِّ المفضّلة — وكلّما عادَ من غرفةٍ إليها (عدّادُ غيرِ المقروءِ تغيّر).
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (threadId !== null && loadedOnce.current) return;
    loadedOnce.current = true;
    void load();
  }, [threadId, load]);

  const onState = useCallback((id: string, next: DirectThreadView, name?: string | null) => {
    setLive((current) => ({ ...current, [id]: next }));
    if (name !== undefined) setNames((current) => ({ ...current, [id]: name }));
  }, []);

  const items = state.kind === "ready" ? state.items : [];

  if (threadId !== null) {
    const item = items.find((row) => row.threadId === threadId) ?? null;
    const seeded = seed !== null && seed.threadId === threadId ? seed : null;
    const threadState = live[threadId] ?? item?.state ?? null;
    const name = item?.firstName ?? names[threadId] ?? seeded?.firstName ?? null;
    const driverId = item?.driverId ?? seeded?.driverId ?? null;
    const favorite = threadState?.favorite ?? seeded?.favorite ?? false;

    const toggleFavorite = async () => {
      if (driverId === null || favoriteBusy) return;
      setFavoriteBusy(true);
      setFavoriteFailed(false);
      try {
        const opened = await open({ driverId }, favorite ? "unfavorite" : "favorite");
        if (!mounted.current) return;
        if (opened?.state != null) onState(threadId, opened.state);
        else if (opened === null) setFavoriteFailed(true);
      } catch {
        if (mounted.current) setFavoriteFailed(true);
      } finally {
        if (mounted.current) setFavoriteBusy(false);
      }
    };

    const settings = (view: DirectThreadView): readonly DirectSettingRow[] => {
      const anytime: DirectSettingRow = {
        setting: "allow_driver_anytime",
        label: t("rider.favorites.setting.anytime"),
        hint: t(
          view.riderAllowsDriverAnytime
            ? "rider.favorites.setting.anytimeOn"
            : "rider.favorites.setting.anytimeOff",
        ),
        checked: view.riderAllowsDriverAnytime,
      };
      // «السائقُ في الطريق» لا يظهرُ لسائقٍ مسموحٍ له أصلاً — لا معنى لإذنٍ فوقَ إذن.
      if (view.riderAllowsDriverAnytime) return [anytime];
      const active = stillAhead(view.onTheWayUntil, now());
      const until = clockText(view.onTheWayUntil, language);
      return [
        anytime,
        {
          setting: "on_the_way",
          label: t("rider.favorites.setting.onTheWay"),
          hint:
            active && until !== null
              ? t("rider.favorites.setting.onTheWayOn").replace("{time}", until)
              : t("rider.favorites.setting.onTheWayOff"),
          checked: active,
        },
      ];
    };

    return (
      <div className="dc__screen">
        <DirectThreadPanel
          key={threadId}
          threadId={threadId}
          name={name}
          unnamed={t("rider.favorites.unnamed")}
          meta={item === null ? null : ratingLine(t, item)}
          favorite={favorite}
          favoriteBadge={t("rider.favorites.badge")}
          state={threadState}
          chatLabels={riderChatLabels(t)}
          headStatus={(view) =>
            view === null
              ? t("rider.favorites.status.unknown")
              : view.driverAvailable
                ? t("rider.favorites.status.available")
                : view.driverAcceptsOffline
                  ? t("rider.favorites.status.offlineNotified")
                  : t("rider.favorites.status.offline")
          }
          lockText={(view) => (view.writable ? null : t("rider.favorites.lock.driverUnavailable"))}
          settings={settings}
          settingsTitle={t("rider.favorites.settings.title")}
          settingFailed={t("rider.favorites.settings.failed")}
          cardsLabels={directCardsLabels(t, "rider.favorites.cards")}
          language={language}
          {...(onOpenOrder === undefined ? {} : { onOpenOrder })}
          onState={(next, counterpart) => onState(threadId, next, counterpart)}
          initiallyOpen={openChat}
          footer={
            driverId === null ? null : (
              <div className="dc__actions">
                <button
                  type="button"
                  className={favorite ? "dc__action dc__action--quiet" : "dc__action"}
                  disabled={favoriteBusy}
                  aria-busy={favoriteBusy}
                  onClick={() => void toggleFavorite()}
                >
                  <Glyph name="heart" className="dc__action-icon" />
                  {t(favorite ? "rider.favorites.remove" : "rider.favorites.add")}
                </button>
                {favoriteFailed ? (
                  <p className="dc__error" role="alert">
                    {t("rider.favorites.favoriteFailed")}
                  </p>
                ) : null}
              </div>
            )
          }
        />
      </div>
    );
  }

  if (state.kind === "reading") {
    return (
      <div className="dc__screen" aria-busy="true">
        <p className="sys__hint">{t("rider.favorites.reading")}</p>
        <Skeleton />
      </div>
    );
  }

  if (state.kind === "failed") {
    return (
      <div className="sys" role="alert">
        <p className="sys__body">{t("rider.favorites.loadFailed")}</p>
        <button
          type="button"
          className="sys__action"
          onClick={() => {
            setState({ kind: "reading" });
            void load();
          }}
        >
          {t("rider.favorites.retry")}
        </button>
      </div>
    );
  }

  const merged = items.map((row) => ({ ...row, state: live[row.threadId] ?? row.state }));
  const favorites = byRecentActivity(merged.filter((row) => row.state.favorite));
  const others = byRecentActivity(merged.filter((row) => !row.state.favorite));

  const row = (item: FavoriteDriverItem) => {
    const initial = initialOf(item.firstName);
    return (
      <li key={item.threadId} className="dc__item">
        <button type="button" className="dc__row" onClick={() => onSelect(item.threadId)}>
          <span className="dc__avatar" aria-hidden="true">
            {initial ?? <Glyph name="account" className="dc__avatar-icon" />}
            <span
              className={
                item.state.driverAvailable ? "dc__presence dc__presence--on" : "dc__presence"
              }
            />
          </span>
          <span className="dc__row-text">
            <span className="dc__name">{item.firstName ?? t("rider.favorites.unnamed")}</span>
            <span className="dc__meta">
              {item.state.driverAvailable
                ? t("rider.favorites.status.available")
                : t("rider.favorites.status.offlineShort")}
              {ratingLine(t, item) === null ? null : ` · ${ratingLine(t, item)}`}
            </span>
          </span>
          {item.state.unread > 0 ? (
            <span className="dc__unread">
              <span aria-hidden="true">{item.state.unread > 99 ? "99+" : item.state.unread}</span>
              <span className="dc__sr">
                {t("rider.favorites.unread").replace("{count}", String(item.state.unread))}
              </span>
            </span>
          ) : null}
          <IconChevron className="dc__chevron" />
        </button>
      </li>
    );
  };

  return (
    <div className="dc__screen">
      <p className="dc__intro">{t("rider.favorites.intro")}</p>
      {favorites.length === 0 ? (
        <div className="dc__empty">
          <span className="dc__empty-icon" aria-hidden="true">
            <Glyph name="heart" />
          </span>
          <p className="dc__empty-title">{t("rider.favorites.empty.title")}</p>
          <p className="dc__empty-body">{t("rider.favorites.empty.body")}</p>
        </div>
      ) : (
        <section className="dc__group">
          <h3 className="dc__group-title">{t("rider.favorites.group.favorites")}</h3>
          <ul className="dc__list">{favorites.map(row)}</ul>
        </section>
      )}
      {others.length === 0 ? null : (
        <section className="dc__group">
          <h3 className="dc__group-title">{t("rider.favorites.group.others")}</h3>
          <ul className="dc__list">{others.map(row)}</ul>
        </section>
      )}
    </div>
  );
}

function ratingLine(t: (key: string) => string, item: FavoriteDriverItem): string | null {
  if (item.ratingAverage === null || item.ratingCount === 0) return null;
  return t("rider.favorites.rating")
    .replace("{rating}", item.ratingAverage.toFixed(1))
    .replace("{count}", String(item.ratingCount));
}
