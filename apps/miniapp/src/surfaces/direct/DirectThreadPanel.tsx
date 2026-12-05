/**
 * `WR-55` (ADR 0317) — غرفةُ المحادثةِ المباشرةِ بينَ الراكبِ والسائق، مشترَكةٌ بينَ السطحين.
 *
 * بطاقةُ الطرفِ الآخر، وسببُ الإقفالِ إن وُجد (حكمُ الخادم لا تخمينُ الواجهة)، والمحادثةُ نفسُها
 * (`OrderChat` فوقَ `/v1/direct/*`: نصٌّ وموقعٌ واتّصالٌ، و`WR-73` صورٌ وصوتٌ وفيديو قصير
 * حينَ يُعلنُها الخادمُ في `snapshot.media` — لا مستندات)، ثمَّ إعداداتُ العلاقة.
 * الحالُ تُحدَّثُ من كلِّ لقطةِ محادثة (`onSnapshot`) فلا تبقى إعداداتٌ قديمةٌ على الشاشة.
 */

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Glyph } from "../../system/ui/icons.tsx";
import { OrderChat, type OrderChatLabels } from "../chat/OrderChat.tsx";
import {
  type CallApi,
  type ChatApi,
  type ChatSnapshot,
  type DirectThreadView,
  directCallApi,
  directChatApi,
} from "../chat/order-chat-client.ts";
import { DirectSwitch } from "./DirectSwitch.tsx";
import { type DirectCardsLabels, DirectThreadCards } from "./DirectThreadCards.tsx";
import { type DirectSetting, setDirectSetting } from "./direct-api.ts";
import type { CardsApi } from "./direct-cards-api.ts";
import { initialOf } from "./direct-view.ts";

/**
 * `WR-73` (ADR 0335) — الخادمُ يقيسُ مدّةَ الصوتِ والفيديو من المحتوى بلا هامش (فيديو ≤ 30 ث)،
 * فيتوقّفُ المسجِّلُ الآليُّ قبلَ الحدِّ بثلاثةِ أرباعِ ثانية كي لا يُرفَضَ تسجيلٌ صحيحٌ بفارقِ مؤقِّت.
 */
const DIRECT_RECORDING_HEADROOM_MS = 750;

export interface DirectSettingRow {
  readonly setting: DirectSetting;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
}

export interface DirectThreadPanelProps {
  readonly threadId: string;
  readonly name: string | null;
  readonly unnamed: string;
  readonly meta: string | null;
  readonly favorite: boolean;
  readonly favoriteBadge: string;
  readonly state: DirectThreadView | null;
  readonly chatLabels: OrderChatLabels;
  /** سطرُ رأسِ المحادثة (متاحٌ/غيرُ متوفّر…) من الحال. */
  readonly headStatus: (state: DirectThreadView | null) => string;
  /** نصُّ الإقفالِ بسببِه؛ `null` ⇒ الحالُ قابلةٌ للكتابة. */
  readonly lockText: (state: DirectThreadView) => string | null;
  readonly settings: (state: DirectThreadView) => readonly DirectSettingRow[];
  readonly settingsTitle: string;
  readonly settingFailed: string;
  /** حالُ العلاقةِ واسمُ الطرفِ الآخرِ كما في آخرِ لقطة (الاسمُ `undefined` ⇒ لم يتغيّر). */
  readonly onState: (state: DirectThreadView, counterpartName?: string | null) => void;
  readonly initiallyOpen?: boolean;
  readonly footer?: ReactNode;
  readonly api?: ChatApi;
  readonly callApi?: CallApi;
  readonly save?: typeof setDirectSetting;
  /** `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ أعلى الغرفة؛ غيابُ النصوصِ ⇒ لا بطاقات. */
  readonly cardsLabels?: DirectCardsLabels;
  readonly language?: string;
  readonly onOpenOrder?: (orderId: string) => void;
  readonly cardsApi?: CardsApi;
}

export function DirectThreadPanel({
  threadId,
  name,
  unnamed,
  meta,
  favorite,
  favoriteBadge,
  state,
  chatLabels,
  headStatus,
  lockText,
  settings,
  settingsTitle,
  settingFailed,
  onState,
  initiallyOpen = false,
  footer,
  api = directChatApi,
  callApi = directCallApi,
  save = setDirectSetting,
  cardsLabels,
  language = "ar",
  onOpenOrder,
  cardsApi,
}: DirectThreadPanelProps) {
  const [cardsKey, setCardsKey] = useState(0);
  const bumpCards = useCallback(() => setCardsKey((key) => key + 1), []);
  const [busy, setBusy] = useState<DirectSetting | null>(null);
  const [failed, setFailed] = useState(false);
  // `WR-72` (ADR 0334) — غرفةٌ صارت «غيرَ موجودة»: تُعرَضُ كما تُعرَضُ غرفةٌ لم توجَد قطّ
  // (بلا اسمٍ ولا تقييمٍ ولا شارةٍ ولا إعدادات) — لا شيءَ يُميّزُ الحظرَ عن الغياب.
  const [gone, setGone] = useState(false);
  const markGone = useCallback(() => setGone(true), []);
  const mounted = useRef(true);
  const onStateRef = useRef(onState);
  onStateRef.current = onState;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onSnapshot = useCallback((snapshot: ChatSnapshot) => {
    if (snapshot.direct !== null)
      onStateRef.current(snapshot.direct, snapshot.counterpartFirstName);
  }, []);

  const toggle = useCallback(
    async (row: DirectSettingRow) => {
      if (busy !== null) return;
      setBusy(row.setting);
      setFailed(false);
      try {
        const next = await save(threadId, row.setting, !row.checked);
        if (!mounted.current) return;
        if (next === null) setFailed(true);
        else onStateRef.current(next);
      } catch {
        if (mounted.current) setFailed(true);
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [busy, save, threadId],
  );

  const shownName = gone ? null : name;
  const shownMeta = gone ? null : meta;
  const shownState = gone ? null : state;
  const initial = initialOf(shownName);
  const lock = shownState === null ? null : lockText(shownState);
  const rows = shownState === null ? [] : settings(shownState);

  return (
    <section className="dc">
      <div className="dc__card">
        <span className="dc__avatar" aria-hidden="true">
          {initial ?? <Glyph name="account" className="dc__avatar-icon" />}
        </span>
        <span className="dc__card-text">
          <span className="dc__name">{shownName ?? unnamed}</span>
          {shownMeta === null ? null : <span className="dc__meta">{shownMeta}</span>}
        </span>
        {favorite && !gone ? (
          <span className="dc__badge">
            <Glyph name="heart" className="dc__badge-icon" />
            {favoriteBadge}
          </span>
        ) : null}
      </div>

      {lock === null ? null : (
        <p className="dc__lock" role="status">
          {lock}
        </p>
      )}

      {gone || cardsLabels === undefined ? null : (
        <DirectThreadCards
          threadId={threadId}
          labels={cardsLabels}
          language={language}
          refreshKey={cardsKey}
          {...(onOpenOrder === undefined ? {} : { onOpenOrder })}
          {...(cardsApi === undefined ? {} : { api: cardsApi })}
        />
      )}

      <div className="dc__chat">
        <OrderChat
          orderId={threadId}
          api={api}
          callApi={callApi}
          labels={chatLabels}
          statusText={headStatus(shownState)}
          headStatus={headStatus(shownState)}
          {...(lock === null ? {} : { closedText: lock })}
          initiallyOpen={initiallyOpen}
          onSnapshot={onSnapshot}
          goneWhenNotFound
          onGone={markGone}
          recordingHeadroomMs={DIRECT_RECORDING_HEADROOM_MS}
          onCardsChanged={bumpCards}
        />
      </div>

      {rows.length === 0 ? null : (
        <div className="dc__settings">
          <h3 className="dc__settings-title">{settingsTitle}</h3>
          {rows.map((row) => (
            <DirectSwitch
              key={row.setting}
              id={`dc-${row.setting}`}
              label={row.label}
              hint={row.hint}
              checked={row.checked}
              busy={busy === row.setting}
              onToggle={() => void toggle(row)}
            />
          ))}
          {failed ? (
            <p className="dc__error" role="alert">
              {settingFailed}
            </p>
          ) : null}
        </div>
      )}

      {gone ? null : footer}
    </section>
  );
}
