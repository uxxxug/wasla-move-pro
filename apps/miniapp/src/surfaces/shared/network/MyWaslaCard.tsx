/**
 * الغرض: «بطاقة وصلة» (Screen 01) — مشتركةٌ للراكبِ والسائق: رمزُ QR الموقَّعُ، ورمزُ وصلة النصّيُّ
 *   بنسخِه، وتدويرُ QR بتأكيدٍ صريح — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `rider/network/NetworkRootScreen.tsx` و`driver/network/DriverNetworkScreen.tsx`.
 *
 * - **QR يُرسَمُ عنصرَ `<svg><path>` في React** من `qrPathData` — لا `innerHTML` ولا صورةٌ بعيدة.
 * - `503 WASLA_QR_UNAVAILABLE` ⇒ لوحُ QR **مخفيٌّ** ورسالةٌ صريحة؛ لا QR فارغٌ ولا وهميّ. ويبقى
 *   الرمزُ النصّيُّ ظاهرًا قابلًا للنسخ (عقدُ ADR 0325) من حالةِ المشاهدِ المحمَّلةِ بعدَ المصادقة
 *   (`ViewerView.network.waslaCode` من `GET /v1/me` في الموجّه) — بلا طلبٍ جديدٍ ولا تخزين —
 *   ويُخفى زرُّ التدويرِ لأنَّ التدويرَ بلا سرٍّ يُرفَضُ بـ503 نفسِه. وإن غابَ الرمزُ من حالةِ
 *   المشاهدِ أيضًا فالرسالةُ وحدَها — لا رمزَ مختلَقًا.
 * - `429` على التدوير ⇒ رسالةٌ مهذّبةٌ والبطاقةُ القائمةُ باقيةٌ كما هي.
 */

import { latinDigitsLocale } from "../../../system/latin-digits.ts";
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/wasla-network.ts";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { encodeQrText } from "../../../../../../packages/shared/qr/encoder.ts";
import {
  QR_MODULE_COLOR,
  QR_PLATE_COLOR,
  qrPathData,
  qrViewBoxSize,
} from "../../../../../../packages/shared/qr/svg.ts";
import {
  NETWORK_API,
  type NetworkApi,
  type NetworkFailure,
  type WaslaCard,
} from "./network-api.ts";

type CardApi = Pick<NetworkApi, "read" | "rotate">;

export interface MyWaslaCardProps {
  readonly language?: MiniAppLanguage;
  /**
   * معرّفُ وصلةَ من حالةِ المشاهدِ المحمَّلة (`ViewerView.network.waslaCode`) — يمرُّ من
   * الموجّهِ بعدَ نجاحِ المصادقة، ويُعرَضُ وحدَه عندَ `503 WASLA_QR_UNAVAILABLE`.
   */
  readonly waslaCode?: string | null;
  /** للاختبار — الافتراضُ العقودُ القائمة. */
  readonly api?: CardApi;
}

export type CardState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly failure: NetworkFailure }
  /** `503 WASLA_QR_UNAVAILABLE`: الرمزُ النصّيُّ وحدَه — بلا QR ولا تدوير. */
  | { readonly kind: "code_only"; readonly waslaCode: string }
  | { readonly kind: "ready"; readonly card: WaslaCard };

export type RotateState =
  | "idle"
  | "confirming"
  | "rotating"
  | "rotated"
  | "rate_limited"
  | "failed";

/**
 * حالةُ البطاقةِ بعدَ قراءتِها: `503 WASLA_QR_UNAVAILABLE` ⇒ `code_only` بمعرّفِ المشاهدِ المحمَّل
 * إن وُجد، وإلّا الرسالةُ وحدَها. نداءٌ واحدٌ فقط (`read`) — لا قراءةَ لـ`/v1/me` هنا.
 */
export async function loadWaslaCardState(
  api: Pick<CardApi, "read">,
  viewerCode: string | null,
): Promise<CardState> {
  const result = await api.read();
  if (result.ok) return { kind: "ready", card: result.value };
  if (result.failure !== "qr_unavailable") return { kind: "failed", failure: result.failure };
  return codeOnlyOr(viewerCode);
}

function codeOnlyOr(code: string | null): CardState {
  return code === null
    ? { kind: "failed", failure: "qr_unavailable" }
    : { kind: "code_only", waslaCode: code };
}

/** حالُ زرِّ النسخ — «تم النسخ» لا تظهرُ إلّا بعدَ نجاحٍ مؤكَّدٍ من الحافظة (`WR-63`). */
export type CopyState = "idle" | "copied" | "failed";

/**
 * نسخُ الرمزِ النصّيّ؛ يَعِدُ بـ`true` إن أكّدت الحافظةُ الكتابةَ وحدَها، و`false` إن رفضَ
 * المتصفّحُ أو غابت الحافظةُ أو رمى النداءُ متزامنًا — فلا تُدَّعى نسخةٌ لم تقع. لا يرمي أبدًا.
 */
export function copyWaslaCode(
  code: string,
  clipboard: Pick<Clipboard, "writeText"> | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.clipboard,
): Promise<boolean> {
  if (typeof clipboard?.writeText !== "function") return Promise.resolve(false);
  try {
    return clipboard.writeText(code).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

/** QR من الرمزِ الموقَّع؛ `null` إن تعذّرَ ترميزُه (رمزٌ أطولُ من الإصدار 10) فلا يُرسَمُ شيءٌ وهميّ. */
export function waslaQrPicture(
  token: string,
): { readonly size: number; readonly d: string } | null {
  const encoded = encodeQrText(token);
  if (!encoded.ok) return null;
  return { size: qrViewBoxSize(encoded.matrix), d: qrPathData(encoded.matrix) };
}

function formatDate(iso: string, language: MiniAppLanguage): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(latinDigitsLocale(language), { dateStyle: "medium" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

export function MyWaslaCard({
  language = MINIAPP_DEFAULT_LANGUAGE,
  waslaCode: viewerCode = null,
  api = NETWORK_API,
}: MyWaslaCardProps) {
  const [state, setState] = useState<CardState>({ kind: "loading" });
  const [rotate, setRotate] = useState<RotateState>("idle");
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(() => {
    setState({ kind: "loading" });
    void loadWaslaCardState(api, viewerCode).then((next) => {
      if (mounted.current) setState(next);
    });
  }, [api, viewerCode]);

  useEffect(() => {
    load();
  }, [load]);

  const code = waslaCodeOf(state);

  const copy = useCallback(() => {
    if (code === null) return;
    void copyWaslaCode(code).then((done) => {
      if (!mounted.current) return;
      setCopyState(done ? "copied" : "failed");
      // الفشلُ يبقى ظاهرًا حتى المحاولةِ التالية: المستخدمُ يحتاجُ أن يقرأَ «انسخْه يدويًّا».
      if (done) {
        window.setTimeout(() => {
          if (mounted.current) setCopyState("idle");
        }, 1600);
      }
    });
  }, [code]);

  const confirmRotate = useCallback(() => {
    setRotate("rotating");
    void api.rotate().then((result) => {
      if (!mounted.current) return;
      if (result.ok) {
        setState({ kind: "ready", card: result.value });
        setRotate("rotated");
        return;
      }
      if (result.failure === "qr_unavailable") {
        // السرُّ غابَ بينَ القراءةِ والتدوير: يبقى الرمزُ المعروضُ ويُخفى QR والتدوير.
        setState((current) => codeOnlyOr(waslaCodeOf(current) ?? viewerCode));
        setRotate("idle");
        return;
      }
      setRotate(result.failure === "rate_limited" ? "rate_limited" : "failed");
    });
  }, [api, viewerCode]);

  return (
    <MyWaslaCardView
      language={language}
      state={state}
      rotate={rotate}
      copy={copyState}
      onRetry={load}
      onCopy={copy}
      onRotateAsk={() => setRotate("confirming")}
      onRotateConfirm={confirmRotate}
      onRotateCancel={() => setRotate("idle")}
    />
  );
}

function waslaCodeOf(state: CardState): string | null {
  if (state.kind === "ready") return state.card.waslaCode;
  if (state.kind === "code_only") return state.waslaCode;
  return null;
}

export interface MyWaslaCardViewProps {
  readonly language: MiniAppLanguage;
  readonly state: CardState;
  readonly rotate: RotateState;
  readonly copy: CopyState;
  readonly onRetry: () => void;
  readonly onCopy: () => void;
  readonly onRotateAsk: () => void;
  readonly onRotateConfirm: () => void;
  readonly onRotateCancel: () => void;
}

/** العرضُ وحدَه بحالةٍ صريحة — يُختبَرُ بلا DOM (`renderToStaticMarkup`). */
export function MyWaslaCardView({
  language,
  state,
  rotate,
  copy,
  onRetry,
  onCopy,
  onRotateAsk,
  onRotateConfirm,
  onRotateCancel,
}: MyWaslaCardViewProps) {
  const t = miniAppTranslator(language);
  const titleId = useId();
  const card = state.kind === "ready" ? state.card : null;
  const picture = useMemo(() => (card === null ? null : waslaQrPicture(card.qrToken)), [card]);

  return (
    <section className="wn__section wn__section--card" aria-labelledby={titleId}>
      <h2 className="wn__title" id={titleId}>
        {t("network.card.title")}
      </h2>
      {state.kind === "loading" ? (
        <p className="wn__hint" aria-busy="true">
          {t("network.card.loading")}
        </p>
      ) : null}
      {state.kind === "failed" ? (
        state.failure === "qr_unavailable" ? (
          <p className="wn__notice wn__notice--warn" role="status">
            {t("network.card.qrUnavailable")}
          </p>
        ) : (
          <div className="wn__notice wn__notice--warn" role="alert">
            <p className="wn__hint">{t("network.card.failed")}</p>
            <button type="button" className="wn__btn" onClick={onRetry}>
              {t("network.retry")}
            </button>
          </div>
        )
      ) : null}
      {state.kind === "code_only" ? (
        <>
          <p className="wn__notice wn__notice--warn" role="status">
            {t("network.card.qrUnavailable")}
          </p>
          <WaslaCodeBlock language={language} code={state.waslaCode} />
          <div className="wn__actions">
            <button type="button" className="wn__btn wn__btn--primary" onClick={onCopy}>
              {copy === "copied" ? t("network.card.copied") : t("network.card.copy")}
            </button>
          </div>
          <CopyFeedback language={language} copy={copy} />
        </>
      ) : null}
      {card !== null ? (
        <>
          <p className="wn__hint">{t("network.card.hint")}</p>
          {picture === null ? (
            <p className="wn__notice wn__notice--warn" role="status">
              {t("network.card.qrUnavailable")}
            </p>
          ) : (
            <div className="wn__qr">
              <svg
                className="wn__qr-svg"
                viewBox={`0 0 ${picture.size} ${picture.size}`}
                role="img"
                aria-label={t("network.card.qrLabel")}
                shapeRendering="crispEdges"
              >
                <rect width={picture.size} height={picture.size} fill={QR_PLATE_COLOR} />
                <path d={picture.d} fill={QR_MODULE_COLOR} />
              </svg>
            </div>
          )}
          <p className="wn__meta">
            {t("network.card.version").replace("{version}", String(card.qrTokenVersion))}
            {card.qrRotatedAt === null
              ? null
              : (() => {
                  const date = formatDate(card.qrRotatedAt, language);
                  return date === null
                    ? null
                    : ` · ${t("network.card.rotatedAt").replace("{date}", date)}`;
                })()}
          </p>
          <WaslaCodeBlock language={language} code={card.waslaCode} />
          <div className="wn__actions">
            <button type="button" className="wn__btn wn__btn--primary" onClick={onCopy}>
              {copy === "copied" ? t("network.card.copied") : t("network.card.copy")}
            </button>
            <button
              type="button"
              className="wn__btn"
              onClick={onRotateAsk}
              disabled={rotate === "confirming" || rotate === "rotating"}
            >
              {t("network.card.rotate")}
            </button>
          </div>
          <CopyFeedback language={language} copy={copy} />
          {rotate === "confirming" || rotate === "rotating" ? (
            <div className="wn__confirm" role="alertdialog" aria-label={t("network.card.rotate")}>
              <p className="wn__hint">{t("network.card.rotateConfirm")}</p>
              <div className="wn__actions">
                <button
                  type="button"
                  className="wn__btn wn__btn--primary"
                  onClick={onRotateConfirm}
                  disabled={rotate === "rotating"}
                >
                  {t("network.card.rotateYes")}
                </button>
                <button
                  type="button"
                  className="wn__btn"
                  onClick={onRotateCancel}
                  disabled={rotate === "rotating"}
                >
                  {t("network.card.rotateNo")}
                </button>
              </div>
            </div>
          ) : null}
          {rotate === "rotated" ? (
            <p className="wn__notice wn__notice--ok" role="status">
              {t("network.card.rotated")}
            </p>
          ) : null}
          {rotate === "rate_limited" ? (
            <p className="wn__notice wn__notice--warn" role="status">
              {t("network.card.rateLimited")}
            </p>
          ) : null}
          {rotate === "failed" ? (
            <p className="wn__notice wn__notice--warn" role="alert">
              {t("network.card.failed")}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function WaslaCodeBlock({
  language,
  code,
}: {
  readonly language: MiniAppLanguage;
  readonly code: string;
}) {
  const t = miniAppTranslator(language);
  return (
    <div className="wn__code">
      <span className="wn__code-label">{t("network.card.codeLabel")}</span>
      <bdi className="wn__code-value" dir="ltr">
        {code}
      </bdi>
    </div>
  );
}

/**
 * أثرُ النسخ: نجاحٌ مؤكَّدٌ يُعلَنُ لقارئِ الشاشةِ وحدَه (الزرُّ يقولُه)، والفشلُ رسالةٌ ظاهرةٌ
 * تدعو إلى النسخِ اليدويِّ من المعرّفِ المعروضِ (قابلٌ للتحديدِ كاملًا) — بلا انهيار.
 */
function CopyFeedback({
  language,
  copy,
}: {
  readonly language: MiniAppLanguage;
  readonly copy: CopyState;
}) {
  const t = miniAppTranslator(language);
  if (copy === "failed") {
    return (
      <p className="wn__notice wn__notice--warn" role="status">
        {t("network.card.copyFailed")}
      </p>
    );
  }
  return (
    <p className="wn__live" aria-live="polite">
      {copy === "copied" ? t("network.card.copied") : ""}
    </p>
  );
}
