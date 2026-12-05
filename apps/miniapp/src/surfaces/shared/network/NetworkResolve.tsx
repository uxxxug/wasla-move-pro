/**
 * الغرض: «التحقّق من هويّة» — رمزُ وصلة نصًّا أو مسحُ QR، ثمَّ بطاقةُ معاينةٍ **للقراءةِ فقط**
 *   (الاسمُ الأوّل · شارةُ الدور · حالةُ التوثيق · المدينة) — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: شاشتَي «شبكتي» للراكبِ والسائق.
 *
 * - **No Block Oracle:** «لم يُعثر» رسالةٌ واحدةٌ محايدةٌ لكلِّ أسبابِها؛ لا يُميَّزُ حسابٌ محجوبٌ أو
 *   محذوفٌ أو رمزٌ غيرُ صالحٍ أو QR مدوَّرٌ — الخادمُ يردُّ الجسمَ نفسَه والعميلُ لا يزيد.
 * - لا زرَّ إضافةٍ ولا تزكيةٍ ولا دائرةٍ هنا؛ `WR-64` يضيفُ «عرض بطاقة الثقة» حينَ يمرِّرُ المستعمِلُ
 *   `onOpenTrust` — والأفعالُ كلُّها في `PersonTrustSheet`.
 * - «مسح QR» مخفيٌّ حيثُ لا يدعمُه العميل (`hasCapability("scanQr")`)، والبحثُ النصّيُّ يبقى.
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/wasla-network.ts";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { hasCapability, scanQrOnce, type TgOutcome } from "../../../tg/index.ts";
import {
  NETWORK_API,
  type NetworkApi,
  type NetworkContact,
  type NetworkFailure,
  type ResolveQuery,
} from "./network-api.ts";

export interface NetworkResolveProps {
  readonly language?: MiniAppLanguage;
  /** للاختبار — الافتراضُ العقدُ القائم. */
  readonly api?: Pick<NetworkApi, "resolve">;
  /** للاختبار — الافتراضُ قدرةُ عميلِ تيليجرام وماسحُه. */
  readonly canScan?: () => boolean;
  readonly scan?: (prompt: string) => Promise<TgOutcome<string>>;
  /** WR-64: يفتحُ بطاقةَ الثقةِ للاستعلامِ نفسِه بعدَ العثور. */
  readonly onOpenTrust?: (query: ResolveQuery) => void;
}

type ResolveState =
  | { readonly kind: "idle" }
  | { readonly kind: "empty" }
  | { readonly kind: "searching" }
  | { readonly kind: "not_found" }
  | { readonly kind: "found"; readonly contact: NetworkContact; readonly query: ResolveQuery }
  | { readonly kind: "failed"; readonly failure: NetworkFailure; readonly via: "code" | "qr" };

function failureKey(failure: NetworkFailure, via: "code" | "qr"): string {
  if (failure === "qr_unavailable" && via === "qr") return "network.resolve.qrUnavailable";
  if (failure === "rate_limited") return "network.resolve.rateLimited";
  return "network.resolve.failed";
}

export function ContactPreview({
  contact,
  language,
}: {
  readonly contact: NetworkContact;
  readonly language: MiniAppLanguage;
}) {
  const t = miniAppTranslator(language);
  const verified = contact.verification === "verified";
  return (
    <article className="wn__preview" aria-label={t("network.preview.label")}>
      <p className="wn__name">
        <bdi>{contact.firstName ?? t("network.preview.noName")}</bdi>
      </p>
      <div className="wn__badges">
        <span className="wn__badge">{t(`network.preview.role.${contact.role}`)}</span>
        {contact.verification === null ? null : (
          <span className={verified ? "wn__badge wn__badge--verified" : "wn__badge"}>
            {t(verified ? "network.preview.verified" : "network.preview.unverified")}
          </span>
        )}
      </div>
      <p className="wn__meta">{t("network.preview.city").replace("{city}", contact.city)}</p>
    </article>
  );
}

export function NetworkResolve({
  language = MINIAPP_DEFAULT_LANGUAGE,
  api = NETWORK_API,
  canScan = () => hasCapability("scanQr"),
  scan = scanQrOnce,
  onOpenTrust,
}: NetworkResolveProps) {
  const t = miniAppTranslator(language);
  const titleId = useId();
  const inputId = useId();
  const [code, setCode] = useState("");
  const [state, setState] = useState<ResolveState>({ kind: "idle" });
  const [scannable] = useState(canScan);
  const mounted = useRef(true);
  const issued = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    (query: ResolveQuery) => {
      const ticket = ++issued.current;
      const via = "waslaCode" in query ? "code" : "qr";
      setState({ kind: "searching" });
      void api.resolve(query).then((result) => {
        if (!mounted.current || ticket !== issued.current) return;
        if (!result.ok) {
          setState({ kind: "failed", failure: result.failure, via });
          return;
        }
        setState(
          result.value.found
            ? { kind: "found", contact: result.value.contact, query }
            : { kind: "not_found" },
        );
      });
    },
    [api],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = code.trim();
    if (trimmed.length === 0) {
      setState({ kind: "empty" });
      return;
    }
    run({ waslaCode: trimmed });
  };

  const scanOnce = () => {
    void scan(t("network.resolve.scanPrompt")).then((outcome) => {
      if (!mounted.current || !outcome.ok) return;
      run({ qrToken: outcome.value });
    });
  };

  const busy = state.kind === "searching";
  return (
    <section className="wn__section wn__section--card" aria-labelledby={titleId}>
      <h2 className="wn__title" id={titleId}>
        {t("network.resolve.title")}
      </h2>
      <p className="wn__hint">{t("network.resolve.hint")}</p>
      <form className="wn__field" onSubmit={submit} noValidate>
        <label className="wn__label" htmlFor={inputId}>
          {t("network.resolve.label")}
        </label>
        <input
          id={inputId}
          className="wn__input wn__input--code"
          dir="ltr"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={32}
          value={code}
          onInput={(event) => setCode((event.target as HTMLInputElement).value)}
          onChange={(event) => setCode((event.target as HTMLInputElement).value)}
        />
        <div className="wn__actions">
          <button type="submit" className="wn__btn wn__btn--primary" disabled={busy}>
            {t("network.resolve.submit")}
          </button>
          {scannable ? (
            <button type="button" className="wn__btn" onClick={scanOnce} disabled={busy}>
              {t("network.resolve.scan")}
            </button>
          ) : null}
        </div>
      </form>
      <div aria-live="polite">
        {state.kind === "searching" ? (
          <p className="wn__hint" aria-busy="true">
            {t("network.resolve.searching")}
          </p>
        ) : null}
        {state.kind === "empty" ? (
          <p className="wn__notice wn__notice--warn">{t("network.resolve.empty")}</p>
        ) : null}
        {state.kind === "not_found" ? (
          <p className="wn__notice">{t("network.resolve.notFound")}</p>
        ) : null}
        {state.kind === "failed" ? (
          <p className="wn__notice wn__notice--warn">{t(failureKey(state.failure, state.via))}</p>
        ) : null}
        {state.kind === "found" ? (
          <ContactPreview contact={state.contact} language={language} />
        ) : null}
        {state.kind === "found" && onOpenTrust !== undefined ? (
          <button type="button" className="wn__btn" onClick={() => onOpenTrust(state.query)}>
            {t("network.trust.open")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
