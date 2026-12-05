/**
 * الغرض: بطاقةُ الثقةِ بطبقاتِها الثلاث — التوثيقُ الرسميّ، ثمَّ سجلُّ التعاملِ والتقييم، ثمَّ تزكياتُ
 *   أعضاءِ دوائرِك الاختياريّة مع تنبيهِ «ليست ضمانًا» — وأفعالُ الحفظِ والتقييدِ والحظرِ والتزكيةِ
 *   والدعوةِ إلى دائرة — WR-64 (ADR 0326).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `TrustNetworkPanel.tsx`.
 *
 * - **Server-Authoritative:** ما يظهرُ من الأفعالِ يتبعُ ما يُرسِلُه الخادم (`can_endorse` · `level`)،
 *   وكلُّ فعلٍ أمرٌ يحكمُ فيه الخادمُ ثمَّ تُعادُ قراءةُ البطاقة؛ لا تحديثَ متفائل.
 * - **No Block Oracle:** «لم يُعثر» رسالةٌ واحدةٌ محايدة — كما في `NetworkResolve`.
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/wasla-network.ts";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { miniAppTranslator } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import type { NetworkFailure, ResolveQuery } from "./network-api.ts";
import {
  type CommandOutcome,
  type PersonOutcome,
  TRUST_NETWORK_API,
  type TrustCircleSummary,
  type TrustCommand,
  type TrustNetworkApi,
  type TrustPerson,
} from "./trust-network-api.ts";

type Translate = ReturnType<typeof miniAppTranslator>;

export type SheetState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly failure: NetworkFailure }
  | { readonly kind: "ready"; readonly outcome: PersonOutcome };

/** مفتاحُ رسالةِ نتيجةِ الأمر — رفضٌ معلومٌ بمفتاحِه، و«لم يُعثر» واحدة، وما سواهما فشلٌ عامّ. */
export function commandMessageKey(outcome: CommandOutcome): string | null {
  if (outcome.kind === "done") return null;
  if (outcome.kind === "not_found") return "network.trust.notFound";
  if (outcome.kind === "rejected") return `network.trust.reject.${outcome.reason}`;
  return outcome.failure === "rate_limited" ? "network.trust.rateLimited" : "network.trust.failed";
}

export function TrustLayers({
  person,
  language,
}: {
  readonly person: TrustPerson;
  readonly language: MiniAppLanguage;
}) {
  const t = miniAppTranslator(language);
  const city = person.city;
  return (
    <div className="wn__layers">
      <section className="wn__layer" data-trust-layer="official">
        <h3 className="wn__layer-title">{t("network.trust.layer.official")}</h3>
        <p className="wn__meta">
          {t(person.verified ? "network.preview.verified" : "network.trust.official.none")}
          {person.vehicleSummary === null ? null : (
            <>
              {" · "}
              <bdi>{person.vehicleSummary}</bdi>
            </>
          )}
        </p>
        {city === null ? null : (
          <p className="wn__meta">{t("network.preview.city").replace("{city}", city)}</p>
        )}
      </section>
      <section className="wn__layer" data-trust-layer="track">
        <h3 className="wn__layer-title">{t("network.trust.layer.track")}</h3>
        <p className="wn__meta">
          {t("network.trust.track.completed").replace(
            "{count}",
            String(person.completedWithViewer),
          )}
        </p>
        <p className="wn__meta">
          {person.ratingAverage === null || person.ratingCount === 0
            ? t("network.trust.track.noRating")
            : t("network.trust.track.rating")
                .replace("{rating}", person.ratingAverage.toFixed(1))
                .replace("{count}", String(person.ratingCount))}
        </p>
      </section>
      <section className="wn__layer" data-trust-layer="endorsement">
        <h3 className="wn__layer-title">{t("network.trust.layer.endorsement")}</h3>
        {person.endorsers.length === 0 ? (
          <p className="wn__meta">{t("network.trust.endorsement.none")}</p>
        ) : (
          <p className="wn__meta" data-endorsers="">
            {/* أسماءٌ أولى فحسب — لا معرّفَ لكلٍّ منها يصلُحُ مفتاحًا، فتُعرَضُ سطرًا واحدًا. */}
            <bdi>{person.endorsers.join(" · ")}</bdi>
          </p>
        )}
        {person.endorsedByViewer ? (
          <p className="wn__meta">{t("network.trust.endorsement.mine")}</p>
        ) : null}
        <p className="wn__disclaimer">{t("trust.endorsement.disclaimer")}</p>
      </section>
    </div>
  );
}

function PersonActions({
  person,
  circles,
  busy,
  act,
  t,
}: {
  readonly person: TrustPerson;
  readonly circles: readonly TrustCircleSummary[];
  readonly busy: boolean;
  readonly act: (command: TrustCommand) => void;
  readonly t: Translate;
}) {
  const code = person.waslaCode;
  const owned = circles.filter((c) => c.isOwner);
  const [target, setTarget] = useState(owned[0]?.id ?? "");
  const selectId = useId();
  const set = (state: "saved" | "restricted" | "blocked" | "none") =>
    act({ command: "relationship.set", wasla_code: code, state });
  const saved = person.level === "SAVED_CONTACT";
  const restricted = person.level === "RESTRICTED";
  return (
    <div className="wn__actions" data-person-actions="">
      {saved ? (
        <button type="button" className="wn__btn" disabled={busy} onClick={() => set("none")}>
          {t("network.trust.action.unsave")}
        </button>
      ) : restricted ? null : (
        <button
          type="button"
          className="wn__btn wn__btn--primary"
          disabled={busy}
          onClick={() => set("saved")}
        >
          {t("network.trust.action.save")}
        </button>
      )}
      {restricted ? (
        <button type="button" className="wn__btn" disabled={busy} onClick={() => set("none")}>
          {t("network.trust.action.unrestrict")}
        </button>
      ) : (
        <button type="button" className="wn__btn" disabled={busy} onClick={() => set("restricted")}>
          {t("network.trust.action.restrict")}
        </button>
      )}
      <button
        type="button"
        className="wn__btn wn__btn--danger"
        disabled={busy}
        onClick={() => set("blocked")}
      >
        {t("network.trust.action.block")}
      </button>
      {person.endorsedByViewer ? (
        <button
          type="button"
          className="wn__btn"
          disabled={busy}
          onClick={() => act({ command: "endorsement.revoke", wasla_code: code })}
        >
          {t("network.trust.action.unendorse")}
        </button>
      ) : person.canEndorse ? (
        <button
          type="button"
          className="wn__btn"
          disabled={busy}
          onClick={() => act({ command: "endorsement.give", wasla_code: code })}
        >
          {t("network.trust.action.endorse")}
        </button>
      ) : null}
      {owned.length === 0 || restricted ? null : (
        <div className="wn__field">
          <label className="wn__label" htmlFor={selectId}>
            {t("network.trust.action.inviteTo")}
          </label>
          <select
            id={selectId}
            className="wn__input"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            {owned.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="wn__btn"
            disabled={busy || target === ""}
            onClick={() => act({ command: "circle.invite", circle_id: target, wasla_code: code })}
          >
            {t("network.trust.action.invite")}
          </button>
        </div>
      )}
    </div>
  );
}

export function PersonTrustView({
  state,
  circles,
  busy,
  message,
  act,
  language,
  onClose,
}: {
  readonly state: SheetState;
  readonly circles: readonly TrustCircleSummary[];
  readonly busy: boolean;
  readonly message: string | null;
  readonly act: (command: TrustCommand) => void;
  readonly language: MiniAppLanguage;
  readonly onClose?: (() => void) | undefined;
}) {
  const t = miniAppTranslator(language);
  const titleId = useId();
  let body: ReactNode;
  if (state.kind === "loading")
    body = (
      <p className="wn__hint" aria-busy="true">
        {t("network.loading")}
      </p>
    );
  else if (state.kind === "failed")
    body = (
      <p className="wn__notice wn__notice--warn">
        {t(state.failure === "rate_limited" ? "network.trust.rateLimited" : "network.trust.failed")}
      </p>
    );
  else if (!state.outcome.found) body = <p className="wn__notice">{t("network.trust.notFound")}</p>;
  else if (state.outcome.self) body = <p className="wn__notice">{t("network.trust.self")}</p>;
  else if (state.outcome.blocked) {
    const { waslaCode, firstName } = state.outcome;
    body = (
      <>
        <p className="wn__name">
          <bdi>{firstName ?? t("network.preview.noName")}</bdi>
        </p>
        <p className="wn__notice">{t("network.trust.blockedByYou")}</p>
        <div className="wn__actions">
          <button
            type="button"
            className="wn__btn"
            disabled={busy}
            onClick={() =>
              act({ command: "relationship.set", wasla_code: waslaCode, state: "none" })
            }
          >
            {t("network.trust.action.unblock")}
          </button>
        </div>
      </>
    );
  } else {
    const { person } = state.outcome;
    body = (
      <>
        <p className="wn__name">
          <bdi>{person.firstName ?? t("network.preview.noName")}</bdi>
        </p>
        <div className="wn__badges">
          <span className="wn__badge">{t(`network.preview.role.${person.role}`)}</span>
          {person.level === "NONE" ? null : (
            <span className="wn__badge">{t(`network.trust.level.${person.level}`)}</span>
          )}
        </div>
        <TrustLayers person={person} language={language} />
        <PersonActions person={person} circles={circles} busy={busy} act={act} t={t} />
      </>
    );
  }
  return (
    <section
      className="wn__section wn__section--card"
      aria-labelledby={titleId}
      data-trust-sheet=""
    >
      <h2 className="wn__title" id={titleId}>
        {t("network.trust.card.title")}
      </h2>
      {body}
      <div aria-live="polite">
        {message === null ? null : <p className="wn__notice wn__notice--warn">{message}</p>}
      </div>
      {onClose === undefined ? null : (
        <button type="button" className="wn__btn" onClick={onClose}>
          {t("network.trust.close")}
        </button>
      )}
    </section>
  );
}

export interface PersonTrustSheetProps {
  readonly query: ResolveQuery;
  readonly language: MiniAppLanguage;
  readonly circles?: readonly TrustCircleSummary[];
  readonly api?: Pick<TrustNetworkApi, "person" | "command">;
  /** بعدَ كلِّ أمرٍ ناجح — لتُعيدَ «شبكتي» قراءتَها. */
  readonly onChanged?: () => void;
  readonly onClose?: () => void;
}

export function PersonTrustSheet({
  query,
  language,
  circles = [],
  api = TRUST_NETWORK_API,
  onChanged,
  onClose,
}: PersonTrustSheetProps) {
  const t = miniAppTranslator(language);
  const [state, setState] = useState<SheetState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
    void api.person(query).then((result) => {
      if (!mounted.current || ticket !== issued.current) return;
      setState(
        result.ok
          ? { kind: "ready", outcome: result.value }
          : { kind: "failed", failure: result.failure },
      );
    });
  }, [api, query]);
  useEffect(load, [load]);

  const act = (command: TrustCommand) => {
    setBusy(true);
    setMessage(null);
    void api.command(command).then((outcome) => {
      if (!mounted.current) return;
      setBusy(false);
      const key = commandMessageKey(outcome);
      setMessage(key === null ? null : t(key));
      if (outcome.kind === "done") {
        onChanged?.();
        load();
      }
    });
  };

  return (
    <PersonTrustView
      state={state}
      circles={circles}
      busy={busy}
      message={message}
      act={act}
      language={language}
      onClose={onClose}
    />
  );
}
