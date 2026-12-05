/**
 * `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ المثبَّتةُ أعلى الغرفةِ المباشرة: `routine_day` و`move_order`.
 *
 * إسقاطٌ مشتقٌّ من سجلٍّ حقيقيٍّ في الخادم — لا رسالةَ ولا جدولَ ولا مؤشّر. كلُّ ما يُرسَمُ هنا هو ما
 * أعادَه `GET /v1/direct/:threadId/cards` الآن؛ والأفعالُ تُفوَّضُ إلى `mobility_command` في الخادم.
 *
 * - `404` (الرايةُ مطفأة أو الغرفةُ ليست لك) ⇒ لا شيءَ يُرسَمُ ألبتّة.
 * - الفشلُ يمسحُ ما عُرِض (لا بيانَ قديمًا) ويعرضُ «إعادة المحاولة».
 * - «تمّ مسبقًا» (`already`) سطرٌ هادئ؛ `STATE_CHANGED` قراءةٌ صامتة؛ الرفضُ سطرٌ بلا تسميةِ سبب.
 * - فشلُ الشبكةِ في فعلٍ يُعيدُ المحاولةَ **بالمعرّفِ نفسِه** (`client_action_id`).
 * - «فتح الطلب» تنقُّلٌ إلى الشاشةِ القائمةِ وحدَه — لا إلغاءَ ولا طلبَ موازٍ.
 * - لا تخزينَ محلّيًّا.
 */

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { latinDigitsLocale } from "../../system/latin-digits.ts";
import {
  CARD_REASON_MAX,
  type CardAction,
  type CardActionInput,
  type CardOrderView,
  type CardsApi,
  type CardsSnapshot,
  type CardView,
  newClientActionId,
  productionCardsApi,
} from "./direct-cards-api.ts";

export interface DirectCardsLabels {
  readonly title: string;
  readonly loading: string;
  readonly failed: string;
  readonly retry: string;
  readonly already: string;
  readonly rejected: string;
  readonly actionFailed: string;
  readonly window: string;
  readonly states: {
    readonly scheduled: string;
    readonly checkinOpen: string;
    readonly present: string;
    readonly confirmed: string;
    readonly handedOff: string;
  };
  readonly actions: {
    readonly present: string;
    readonly absent: string;
    readonly cancel: string;
    readonly confirm: string;
    readonly apologize: string;
    readonly recover: string;
    readonly link: string;
    readonly openOrder: string;
  };
  readonly reason: string;
  readonly reasonSend: string;
  readonly reasonDismiss: string;
  readonly chooseTitle: string;
  readonly orderActive: string;
  readonly orderLinked: string;
  readonly orderUnlinked: string;
  readonly orderStatus: (status: string) => string;
}

export interface DirectThreadCardsProps {
  readonly threadId: string;
  readonly labels: DirectCardsLabels;
  readonly language: string;
  /** يزيدُ مع كلِّ `cards:changed` من القناة — قراءةٌ طازجة. */
  readonly refreshKey: number;
  /** «فتح الطلب» — إلى الشاشةِ القائمة؛ غيابُه ⇒ لا زرّ. */
  readonly onOpenOrder?: (orderId: string) => void;
  readonly api?: CardsApi;
}

export type ViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "none" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly snapshot: CardsSnapshot };

export type Notice = "already" | "rejected" | "network" | null;

export interface ReasonDraft {
  readonly ref: string;
  readonly action: "day.cancel" | "day.apologize";
  readonly text: string;
}

export interface ChooseState {
  readonly ref: string;
  readonly candidates: readonly CardOrderView[];
}

const REASON_ACTIONS: readonly CardAction[] = ["day.cancel", "day.apologize"];

function clock(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(latinDigitsLocale(language), {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/**
 * WR-77: مدى النافذةِ بساعتَين معزولتَين (`<bdi>`). كانت الأرديّةُ تعرضُ «AM 6:57 سے AM 7:27 تک» — اللاحقةُ
 * اللاتينيّةُ تنفصلُ عن رقمِها في سياقٍ يمينيّ. العزلُ يُبقي «6:57 AM» وحدةً، ويُبقي العربيّةَ كما هي.
 */
export function windowText(template: string, start: string, end: string): ReactNode[] {
  return template.split(/(\{start\}|\{end\})/).map((part, i) =>
    part === "{start}" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: أجزاءُ قالبٍ ثابت
      <bdi key={i}>{start}</bdi>
    ) : part === "{end}" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: أجزاءُ قالبٍ ثابت
      <bdi key={i}>{end}</bdi>
    ) : (
      part
    ),
  );
}

function stateText(card: CardView, labels: DirectCardsLabels): string | null {
  if (card.type !== "routine_day") return null;
  switch (card.state) {
    case "SCHEDULED":
      return labels.states.scheduled;
    case "CHECKIN_OPEN":
      return card.present === true ? labels.states.present : labels.states.checkinOpen;
    case "DRIVER_CONFIRMED":
      return labels.states.confirmed;
    case "HANDED_OFF_TO_MOVE":
      return labels.states.handedOff;
    default:
      return null;
  }
}

function actionText(action: CardAction, labels: DirectCardsLabels): string {
  switch (action) {
    case "day.checkin_present":
      return labels.actions.present;
    case "day.checkin_absent":
      return labels.actions.absent;
    case "day.cancel":
      return labels.actions.cancel;
    case "day.confirm":
      return labels.actions.confirm;
    case "day.apologize":
      return labels.actions.apologize;
    case "day.recover_move_order":
      return labels.actions.recover;
    case "day.link_move_order":
      return labels.actions.link;
  }
}

export function DirectThreadCards({
  threadId,
  labels,
  language,
  refreshKey,
  onOpenOrder,
  api = productionCardsApi,
}: DirectThreadCardsProps) {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [draft, setDraft] = useState<ReasonDraft | null>(null);
  const [choose, setChoose] = useState<ChooseState | null>(null);
  /** آخرُ فعلٍ فشلَ بالشبكة — يُعادُ بمعرّفِه نفسِه. */
  const pendingRetry = useRef<CardActionInput | null>(null);
  const mounted = useRef(true);
  const readSeq = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const seq = ++readSeq.current;
    try {
      const snapshot = await api.read(threadId);
      if (!mounted.current || seq !== readSeq.current) return;
      setView(snapshot === null ? { kind: "none" } : { kind: "ready", snapshot });
    } catch {
      if (!mounted.current || seq !== readSeq.current) return;
      // لا بيانَ قديمًا على الشاشة بعدَ الفشل.
      setView({ kind: "failed" });
    }
  }, [api, threadId]);

  // `refreshKey` إشارةٌ بلا حمولة: كلُّ زيادةٍ قراءةٌ طازجة.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is the signal itself
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const run = useCallback(
    async (input: CardActionInput) => {
      if (busy !== null) return;
      setBusy(input.ref);
      setNotice(null);
      try {
        const result = await api.act(threadId, input);
        if (!mounted.current) return;
        pendingRetry.current = null;
        if (result.kind === "choose") {
          setChoose({ ref: input.ref, candidates: result.candidates });
          return;
        }
        setChoose(null);
        setDraft(null);
        if (result.kind === "already") setNotice("already");
        else if (result.kind === "rejected") setNotice("rejected");
        // `done` و`state_changed` و`gone`: قراءةٌ صامتةٌ تحسمُ ما يُعرَض.
        await load();
      } catch {
        if (!mounted.current) return;
        pendingRetry.current = input;
        setNotice("network");
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [api, busy, load, threadId],
  );

  const start = useCallback(
    (card: CardView, action: CardAction, extra?: { reason?: string; orderId?: string }) => {
      void run({
        type: card.type,
        ref: card.ref,
        action,
        expectedState: card.type === "routine_day" ? card.state : null,
        reason: extra?.reason ?? null,
        orderId: extra?.orderId ?? null,
        clientActionId: newClientActionId(),
      });
    },
    [run],
  );

  return (
    <DirectThreadCardsView
      view={view}
      labels={labels}
      language={language}
      busy={busy}
      notice={notice}
      draft={draft}
      choose={choose}
      {...(onOpenOrder === undefined ? {} : { onOpenOrder })}
      onRetryRead={() => void load()}
      onRetryAction={() => {
        const again = pendingRetry.current;
        if (again !== null) void run(again);
      }}
      onDraft={setDraft}
      onStart={start}
    />
  );
}

export interface DirectThreadCardsViewProps {
  readonly view: ViewState;
  readonly labels: DirectCardsLabels;
  readonly language: string;
  readonly busy: string | null;
  readonly notice: Notice;
  readonly draft: ReasonDraft | null;
  readonly choose: ChooseState | null;
  readonly onOpenOrder?: (orderId: string) => void;
  readonly onRetryRead: () => void;
  readonly onRetryAction: () => void;
  readonly onDraft: (draft: ReasonDraft | null) => void;
  readonly onStart: (
    card: CardView,
    action: CardAction,
    extra?: { reason?: string; orderId?: string },
  ) => void;
}

/** الرسمُ وحدَه — بلا حالٍ ولا شبكة (يُقاسُ في الاختبارِ بلا DOM). */
export function DirectThreadCardsView({
  view,
  labels,
  language,
  busy,
  notice,
  draft,
  choose,
  onOpenOrder,
  onRetryRead,
  onRetryAction,
  onDraft,
  onStart,
}: DirectThreadCardsViewProps) {
  if (view.kind === "none") return null;
  if (view.kind === "loading") {
    return (
      <div className="dcc" aria-busy="true">
        <p className="dcc__quiet">{labels.loading}</p>
      </div>
    );
  }
  if (view.kind === "failed") {
    return (
      <div className="dcc">
        <p className="dcc__error" role="alert">
          {labels.failed}
        </p>
        <button type="button" className="dcc__btn" onClick={onRetryRead}>
          {labels.retry}
        </button>
      </div>
    );
  }
  const { cards } = view.snapshot;
  if (cards.length === 0) return null;

  return (
    <section className="dcc" aria-label={labels.title}>
      {cards.map((card) => {
        const status = stateText(card, labels);
        const isBusy = busy === card.ref;
        const reasonOpen = draft !== null && draft.ref === card.ref;
        const choosing = choose !== null && choose.ref === card.ref;
        return (
          <article key={`${card.type}:${card.ref}`} className="dcc__card">
            <div className="dcc__head">
              <span className="dcc__label">
                {card.type === "routine_day"
                  ? card.label
                  : card.source === "order"
                    ? labels.orderActive
                    : (card.label ?? labels.orderUnlinked)}
              </span>
              {status === null ? null : <span className="dcc__state">{status}</span>}
            </div>
            {card.type === "routine_day" ? (
              <p className="dcc__meta">
                {windowText(
                  labels.window,
                  clock(card.windowStart, language),
                  clock(card.windowEnd, language),
                )}
              </p>
            ) : (
              <p className="dcc__meta">
                {card.order === null
                  ? labels.orderUnlinked
                  : `${card.source === "handoff" ? `${labels.orderLinked} · ` : ""}${labels.orderStatus(card.order.status)}`}
              </p>
            )}

            {reasonOpen ? (
              <form
                className="dcc__reason"
                onSubmit={(event) => {
                  event.preventDefault();
                  const reason = draft.text.trim();
                  if (reason.length === 0) return;
                  onStart(card, draft.action, { reason });
                }}
              >
                <label className="dcc__reason-label" htmlFor={`dcc-reason-${card.ref}`}>
                  {labels.reason}
                </label>
                <input
                  id={`dcc-reason-${card.ref}`}
                  className="dcc__input"
                  value={draft.text}
                  maxLength={CARD_REASON_MAX}
                  onChange={(event) => onDraft({ ...draft, text: event.target.value })}
                />
                <div className="dcc__actions">
                  <button
                    type="submit"
                    className="dcc__btn dcc__btn--primary"
                    disabled={isBusy || draft.text.trim().length === 0}
                  >
                    {labels.reasonSend}
                  </button>
                  <button type="button" className="dcc__btn" onClick={() => onDraft(null)}>
                    {labels.reasonDismiss}
                  </button>
                </div>
              </form>
            ) : (
              <div className="dcc__actions">
                {card.actions.map((action) =>
                  action === "day.link_move_order" ? null : (
                    <button
                      key={action}
                      type="button"
                      className="dcc__btn"
                      disabled={busy !== null}
                      aria-busy={isBusy ? "true" : undefined}
                      onClick={() =>
                        REASON_ACTIONS.includes(action)
                          ? onDraft({
                              ref: card.ref,
                              action: action as ReasonDraft["action"],
                              text: "",
                            })
                          : onStart(card, action)
                      }
                    >
                      {actionText(action, labels)}
                    </button>
                  ),
                )}
                {card.type === "move_order" && card.order !== null && onOpenOrder !== undefined ? (
                  <button
                    type="button"
                    className="dcc__btn dcc__btn--primary"
                    onClick={() => onOpenOrder(card.order?.orderId ?? "")}
                  >
                    {labels.actions.openOrder}
                  </button>
                ) : null}
              </div>
            )}

            {choosing ? (
              <div className="dcc__choose">
                <p className="dcc__meta">{labels.chooseTitle}</p>
                {choose.candidates.map((candidate) => (
                  <button
                    key={candidate.orderId}
                    type="button"
                    className="dcc__btn"
                    disabled={busy !== null}
                    onClick={() =>
                      onStart(card, "day.link_move_order", { orderId: candidate.orderId })
                    }
                  >
                    {`${labels.actions.link} · ${labels.orderStatus(candidate.status)}`}
                  </button>
                ))}
              </div>
            ) : null}
          </article>
        );
      })}

      {notice === "already" ? (
        <p className="dcc__quiet" role="status">
          {labels.already}
        </p>
      ) : null}
      {notice === "rejected" ? (
        <p className="dcc__error" role="alert">
          {labels.rejected}
        </p>
      ) : null}
      {notice === "network" ? (
        <div className="dcc__retry">
          <p className="dcc__error" role="alert">
            {labels.actionFailed}
          </p>
          <button
            type="button"
            className="dcc__btn"
            disabled={busy !== null}
            onClick={onRetryAction}
          >
            {labels.retry}
          </button>
        </div>
      ) : null}
    </section>
  );
}
