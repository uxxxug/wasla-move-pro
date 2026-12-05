/**
 * الغرض: «شبكةُ الثقة» في «شبكتي» — التحقّقُ من هويّةٍ ثمَّ بطاقةُ الثقة، والدعواتُ الواردةُ (قبولٌ أو
 *   رفض)، والدوائرُ (إنشاءٌ وتفاصيل)، والجهاتُ بحالاتِها، والتزكياتُ الواردةُ (إظهارٌ أو إخفاءٌ بموافقتِك)
 *   والصادرةُ (سحب) — WR-64 (ADR 0326).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: شاشتَي «شبكتي» للراكبِ والسائق، بعدَ «بطاقة وصلة».
 *
 * - الحدودُ (20 دائرة · 50 عضوًا · 20 دعوةً يوميًّا) يحكمُ بها الخادم؛ تُعرَضُ هنا من `limits` للعلمِ
 *   وحدَه، والرفضُ يصلُ رمزًا من القائمةِ المغلقة.
 * - لا تمسُّ «سائقوني المفضلون» ولا «اربح معنا» ولا «عملائي» (`WR-55`) — تعايشٌ بلا ترحيل.
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/wasla-network.ts";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { NetworkResolve, type NetworkResolveProps } from "./NetworkResolve.tsx";
import type { NetworkFailure, ResolveQuery } from "./network-api.ts";
import { commandMessageKey, PersonTrustSheet } from "./PersonTrustSheet.tsx";
import {
  type CircleOutcome,
  TRUST_NETWORK_API,
  type TrustCircleSummary,
  type TrustCommand,
  type TrustNetworkApi,
  type TrustOverview,
} from "./trust-network-api.ts";

type Translate = ReturnType<typeof miniAppTranslator>;
type Act = (command: TrustCommand) => void;

export type OverviewState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly failure: NetworkFailure }
  | { readonly kind: "ready"; readonly overview: TrustOverview };

export const CIRCLE_NAME_MAX = 40;

const nameOf = (name: string | null, t: Translate) => name ?? t("network.preview.noName");

/** WR-77: صيغةُ المفردِ للعددِ 1 — كانت الإنجليزيّةُ تكتبُ «1 members» والأرديّةُ «1 اراکین». */
function countText(
  t: Translate,
  key: "network.trust.circle.members" | "network.trust.circle.pending",
  count: number,
): string {
  if (count === 1) return t(`${key}_one`);
  return t(key).replace("{count}", String(count));
}

function CircleDetail({
  circleId,
  api,
  act,
  busy,
  revision,
  t,
}: {
  readonly circleId: string;
  readonly api: Pick<TrustNetworkApi, "circle">;
  readonly act: Act;
  readonly busy: boolean;
  readonly revision: number;
  readonly t: Translate;
}) {
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "failed" } | { kind: "ready"; outcome: CircleOutcome }
  >({
    kind: "loading",
  });
  const [code, setCode] = useState("");
  const inputId = useId();
  useEffect(() => {
    let live = true;
    void revision;
    void api.circle(circleId).then((result) => {
      if (live) setState(result.ok ? { kind: "ready", outcome: result.value } : { kind: "failed" });
    });
    return () => {
      live = false;
    };
  }, [api, circleId, revision]);

  if (state.kind === "loading")
    return (
      <p className="wn__hint" aria-busy="true">
        {t("network.loading")}
      </p>
    );
  if (state.kind === "failed")
    return <p className="wn__notice wn__notice--warn">{t("network.trust.failed")}</p>;
  if (!state.outcome.found) return <p className="wn__notice">{t("network.trust.notFound")}</p>;
  const { circle } = state.outcome;
  const invite = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = code.trim();
    if (trimmed.length === 0) return;
    act({ command: "circle.invite", circle_id: circle.id, wasla_code: trimmed });
    setCode("");
  };
  return (
    <div className="wn__circle" data-circle-detail={circle.id}>
      {circle.isOwner ? null : (
        <p className="wn__meta">
          {t("network.trust.circle.owner").replace("{name}", nameOf(circle.ownerFirstName, t))}
        </p>
      )}
      <ul className="wn__list">
        {circle.members.map((m) => (
          <li key={m.waslaCode} className="wn__row">
            <bdi>{nameOf(m.firstName, t)}</bdi>
            <span className="wn__badge">{t(`network.trust.member.${m.status}`)}</span>
            {circle.isOwner ? (
              <button
                type="button"
                className="wn__btn"
                disabled={busy}
                onClick={() =>
                  act({
                    command: "circle.remove_member",
                    circle_id: circle.id,
                    wasla_code: m.waslaCode,
                  })
                }
              >
                {t("network.trust.circle.remove")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {circle.isOwner ? (
        <>
          <form className="wn__field" onSubmit={invite} noValidate>
            <label className="wn__label" htmlFor={inputId}>
              {t("network.trust.circle.inviteLabel")}
            </label>
            <input
              id={inputId}
              className="wn__input wn__input--code"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <button type="submit" className="wn__btn wn__btn--primary" disabled={busy}>
              {t("network.trust.action.invite")}
            </button>
          </form>
          <button
            type="button"
            className="wn__btn wn__btn--danger"
            disabled={busy}
            onClick={() => act({ command: "circle.delete", circle_id: circle.id })}
          >
            {t("network.trust.circle.delete")}
          </button>
        </>
      ) : (
        <div className="wn__actions">
          {(["all", "important", "none"] as const).map((policy) => (
            <button
              key={policy}
              type="button"
              className={
                circle.myNotificationPolicy === policy ? "wn__btn wn__btn--primary" : "wn__btn"
              }
              aria-pressed={circle.myNotificationPolicy === policy}
              disabled={busy}
              onClick={() =>
                act({ command: "circle.notification_policy", circle_id: circle.id, policy })
              }
            >
              {t(`network.trust.policy.${policy}`)}
            </button>
          ))}
          <button
            type="button"
            className="wn__btn wn__btn--danger"
            disabled={busy}
            onClick={() => act({ command: "circle.leave", circle_id: circle.id })}
          >
            {t("network.trust.circle.leave")}
          </button>
        </div>
      )}
    </div>
  );
}

export interface TrustNetworkViewProps {
  readonly state: OverviewState;
  readonly language: MiniAppLanguage;
  readonly busy: boolean;
  readonly message: string | null;
  readonly act: Act;
  readonly openPerson: (query: ResolveQuery) => void;
  readonly openCircle: string | null;
  readonly toggleCircle: (id: string) => void;
  readonly renderCircle: (id: string) => ReactNode;
  readonly retry: () => void;
}

function CreateCircle({
  act,
  busy,
  t,
}: {
  readonly act: Act;
  readonly busy: boolean;
  readonly t: Translate;
}) {
  const [name, setName] = useState("");
  const inputId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    act({ command: "circle.create", name: trimmed });
    setName("");
  };
  return (
    <form className="wn__field" onSubmit={submit} noValidate>
      <label className="wn__label" htmlFor={inputId}>
        {t("network.trust.circle.nameLabel")}
      </label>
      <input
        id={inputId}
        className="wn__input"
        maxLength={CIRCLE_NAME_MAX}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="wn__btn wn__btn--primary" disabled={busy}>
        {t("network.trust.circle.create")}
      </button>
    </form>
  );
}

export function TrustNetworkView({
  state,
  language,
  busy,
  message,
  act,
  openPerson,
  openCircle,
  toggleCircle,
  renderCircle,
  retry,
}: TrustNetworkViewProps) {
  const t = miniAppTranslator(language);
  const titleId = useId();
  if (state.kind === "loading")
    return (
      <p className="wn__hint" aria-busy="true">
        {t("network.loading")}
      </p>
    );
  if (state.kind === "failed")
    return (
      <section className="wn__section wn__section--card" data-trust-network="">
        <p className="wn__notice wn__notice--warn">
          {t(
            state.failure === "rate_limited" ? "network.trust.rateLimited" : "network.trust.failed",
          )}
        </p>
        <button type="button" className="wn__btn" onClick={retry}>
          {t("network.retry")}
        </button>
      </section>
    );
  const { overview } = state;
  const { limits } = overview;
  const circleRow = (c: TrustCircleSummary) => (
    <li key={c.id} className="wn__row wn__row--stack">
      <button
        type="button"
        className="wn__btn wn__btn--link"
        aria-expanded={openCircle === c.id}
        onClick={() => toggleCircle(c.id)}
      >
        <bdi>{c.name}</bdi>
      </button>
      <span className="wn__meta">
        {countText(t, "network.trust.circle.members", c.activeMembers)}
        {c.pendingInvites === null || c.pendingInvites === 0
          ? null
          : ` · ${countText(t, "network.trust.circle.pending", c.pendingInvites)}`}
      </span>
      {openCircle === c.id ? renderCircle(c.id) : null}
    </li>
  );
  return (
    <section
      className="wn__section wn__section--card"
      aria-labelledby={titleId}
      data-trust-network=""
    >
      <h2 className="wn__title" id={titleId}>
        {t("network.trust.title")}
      </h2>
      <div aria-live="polite">
        {message === null ? null : <p className="wn__notice wn__notice--warn">{message}</p>}
      </div>

      {overview.incomingInvites.length === 0 ? null : (
        <section className="wn__group" data-trust-group="invites">
          <h3 className="wn__layer-title">{t("network.trust.invites.title")}</h3>
          <ul className="wn__list">
            {overview.incomingInvites.map((invite) => (
              <li key={invite.circleId} className="wn__row wn__row--stack">
                <span>
                  {t("network.trust.invites.from")
                    .replace("{name}", nameOf(invite.inviterFirstName, t))
                    .replace("{circle}", invite.circleName)}
                </span>
                {invite.note === null ? null : (
                  <p className="wn__meta">
                    <bdi>{invite.note}</bdi>
                  </p>
                )}
                <div className="wn__actions">
                  <button
                    type="button"
                    className="wn__btn wn__btn--primary"
                    disabled={busy}
                    onClick={() =>
                      act({
                        command: "circle.respond",
                        circle_id: invite.circleId,
                        action: "accept",
                      })
                    }
                  >
                    {t("network.trust.invites.accept")}
                  </button>
                  <button
                    type="button"
                    className="wn__btn"
                    disabled={busy}
                    onClick={() =>
                      act({
                        command: "circle.respond",
                        circle_id: invite.circleId,
                        action: "decline",
                      })
                    }
                  >
                    {t("network.trust.invites.decline")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="wn__group" data-trust-group="circles">
        <h3 className="wn__layer-title">{t("network.trust.circles.title")}</h3>
        <p className="wn__meta">
          {t("network.trust.circles.quota")
            .replace("{owned}", String(limits.circlesOwned))
            .replace("{max}", String(limits.circlesMax))
            .replace("{members}", String(limits.membersPerCircleMax))
            .replace("{used}", String(limits.invitesLast24h))
            .replace("{daily}", String(limits.invitesPerDayMax))}
        </p>
        {overview.circles.length === 0 ? (
          <p className="wn__hint">{t("network.trust.circles.empty")}</p>
        ) : (
          <ul className="wn__list">{overview.circles.map(circleRow)}</ul>
        )}
        {limits.circlesOwned >= limits.circlesMax ? null : (
          <CreateCircle act={act} busy={busy} t={t} />
        )}
      </section>

      <section className="wn__group" data-trust-group="contacts">
        <h3 className="wn__layer-title">{t("network.trust.contacts.title")}</h3>
        {overview.contacts.length === 0 ? (
          <p className="wn__hint">{t("network.trust.contacts.empty")}</p>
        ) : (
          <ul className="wn__list">
            {overview.contacts.map((c) => (
              <li key={c.waslaCode} className="wn__row">
                <button
                  type="button"
                  className="wn__btn wn__btn--link"
                  onClick={() => openPerson({ waslaCode: c.waslaCode })}
                >
                  <bdi>{nameOf(c.firstName, t)}</bdi>
                </button>
                <span className="wn__badge">{t(`network.trust.state.${c.state}`)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="wn__group" data-trust-group="endorsements">
        <h3 className="wn__layer-title">{t("network.trust.endorsements.received")}</h3>
        <p className="wn__disclaimer">{t("trust.endorsement.disclaimer")}</p>
        {overview.endorsementsReceived.length === 0 ? (
          <p className="wn__hint">{t("network.trust.endorsement.none")}</p>
        ) : (
          <ul className="wn__list">
            {overview.endorsementsReceived.map((e) => (
              <li key={e.waslaCode} className="wn__row">
                <bdi>{nameOf(e.firstName, t)}</bdi>
                <button
                  type="button"
                  className="wn__btn"
                  aria-pressed={e.displayed}
                  disabled={busy}
                  onClick={() =>
                    act({
                      command: e.displayed ? "endorsement.hide" : "endorsement.display",
                      wasla_code: e.waslaCode,
                    })
                  }
                >
                  {t(
                    e.displayed
                      ? "network.trust.endorsements.hide"
                      : "network.trust.endorsements.display",
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {overview.endorsementsGiven.length === 0 ? null : (
          <>
            <h3 className="wn__layer-title">{t("network.trust.endorsements.given")}</h3>
            <ul className="wn__list">
              {overview.endorsementsGiven.map((e) => (
                <li key={e.waslaCode} className="wn__row">
                  <bdi>{nameOf(e.firstName, t)}</bdi>
                  <button
                    type="button"
                    className="wn__btn"
                    disabled={busy}
                    onClick={() => act({ command: "endorsement.revoke", wasla_code: e.waslaCode })}
                  >
                    {t("network.trust.action.unendorse")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </section>
  );
}

export interface TrustNetworkPanelProps {
  readonly language?: MiniAppLanguage;
  /** للاختبار — الافتراضُ العقدُ القائم. */
  readonly api?: TrustNetworkApi;
  /** للاختبار — يُمرَّرُ إلى «التحقّق من هويّة». */
  readonly resolve?: Omit<NetworkResolveProps, "language" | "onOpenTrust">;
}

export function TrustNetworkPanel({
  language = MINIAPP_DEFAULT_LANGUAGE,
  api = TRUST_NETWORK_API,
  resolve,
}: TrustNetworkPanelProps) {
  const t = miniAppTranslator(language);
  const [state, setState] = useState<OverviewState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [person, setPerson] = useState<ResolveQuery | null>(null);
  const [openCircle, setOpenCircle] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const mounted = useRef(true);
  const issued = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(() => {
    const ticket = ++issued.current;
    void api.overview().then((result) => {
      if (!mounted.current || ticket !== issued.current) return;
      setState(
        result.ok
          ? { kind: "ready", overview: result.value }
          : { kind: "failed", failure: result.failure },
      );
    });
  }, [api]);
  useEffect(load, [load]);

  const act: Act = (command) => {
    setBusy(true);
    setMessage(null);
    void api.command(command).then((outcome) => {
      if (!mounted.current) return;
      setBusy(false);
      const key = commandMessageKey(outcome);
      setMessage(key === null ? null : t(key));
      if (outcome.kind !== "done") return;
      if (command.command === "circle.delete" || command.command === "circle.leave")
        setOpenCircle(null);
      setRevision((n) => n + 1);
      load();
    });
  };

  const circles = state.kind === "ready" ? state.overview.circles : [];
  return (
    <>
      <NetworkResolve language={language} {...resolve} onOpenTrust={setPerson} />
      {person === null ? null : (
        <PersonTrustSheet
          key={"waslaCode" in person ? person.waslaCode : person.qrToken}
          query={person}
          language={language}
          circles={circles}
          api={api}
          onChanged={load}
          onClose={() => setPerson(null)}
        />
      )}
      <TrustNetworkView
        state={state}
        language={language}
        busy={busy}
        message={message}
        act={act}
        openPerson={setPerson}
        openCircle={openCircle}
        toggleCircle={(id) => setOpenCircle((current) => (current === id ? null : id))}
        renderCircle={(id) => (
          <CircleDetail circleId={id} api={api} act={act} busy={busy} revision={revision} t={t} />
        )}
        retry={load}
      />
    </>
  );
}
