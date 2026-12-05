/**
 * الغرض: حالتا استخدامِ «بطاقةِ هويّتي» — `GET /v1/me/wasla-card` و
 *   `POST /v1/me/wasla-card/rotate` (`WR-62` · ADR 0325).
 * الحالة: منفّذ فعلياً — `WR-62` (المرحلة 1A، PR 2).
 * ينتمي إلى: application/identity
 * يُستخدم من: `apps/gateway/src/routes/wasla-card.ts`.
 *
 * ## الترتيبُ الإلزاميُّ
 *
 * 1. المصادقةُ الواحدةُ (`authorizeViewer`): الجلسةُ ثمَّ الحسابُ ثمَّ الحجبُ — فغيرُ المصادَقِ
 *    يتلقّى `401` والمحجوبُ `403` كما في كلِّ مسارٍ، حتى عندَ غيابِ السرّ (`WR-63`).
 * 2. **السرُّ** (`fail-closed`): لا موقِّعَ = `WASLA_QR_UNAVAILABLE` للمصادَقِ قبلَ أيِّ قراءةٍ
 *    للبطاقةِ أو تدوير — فلا يُدوَّرُ إصدارٌ لا يمكنُ توقيعُه، ولا يُعرَضُ QR غيرُ موقَّع.
 * 3. القراءةُ بالمفتاحِ الأساسيِّ أو التدويرُ الذرّيُّ بنداءٍ واحد.
 *
 * ## ما لا تُخرجُه عن قصد
 *
 * لا `users.id` ولا `telegram_id` ولا هاتف: الردُّ أربعةُ حقولٍ — المعرّفُ العامُّ ورمزُ
 * QR الموقَّعُ ورقمُ إصدارِه ولحظةُ آخرِ تدوير.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { WaslaCardRecord, WaslaCardStore, WaslaQrSigner } from "./ports.ts";
import {
  authorizeViewer,
  type ResolveViewerDeps,
  type ViewerPublicErrorCode,
} from "./resolve-viewer.ts";

export type WaslaCardPublicErrorCode =
  | ViewerPublicErrorCode
  | "ACCOUNT_NOT_FOUND"
  | "WASLA_CARD_NOT_FOUND"
  | "WASLA_QR_UNAVAILABLE"
  | "WASLA_CARD_STORE_NOT_AVAILABLE";

export interface WaslaCardDeps {
  readonly viewer: ResolveViewerDeps;
  readonly cards: WaslaCardStore;
  /** يُستدعى في كلِّ طلبٍ: غيابُ السرِّ أو رفضُه = `null`. */
  readonly signer: () => WaslaQrSigner | null;
}

/** صاحبُ الجلسةِ بعدَ المصادقةِ — `userId` مفتاحُ الحدِّ ولا يخرجُ في الردّ. */
export interface NetworkViewer {
  readonly userId: string;
  readonly languageCode: string;
}

/** جسمُ البطاقةِ المعلَنُ — `snake_case` كعقدِ `/v1/me` (ADR 0322). */
export interface WaslaCardView {
  readonly wasla_code: string;
  readonly qr_token: string;
  readonly qr_token_version: number;
  readonly qr_rotated_at: string | null;
}

/**
 * المصادقةُ المشتركةُ لمساراتِ «شبكتي» الثلاثة: الجلسةُ والحسابُ والحجبُ بموضعٍ واحدٍ
 * (`authorizeViewer`)، ثمَّ اشتراطُ حسابٍ مسجَّلٍ له هويّة. غيرُ المسجَّلِ `404` ولا يُنشأُ له صفّ.
 */
export async function identifyNetworkViewer(
  viewer: ResolveViewerDeps,
  accessToken: string | undefined,
): Promise<Result<NetworkViewer, ViewerPublicErrorCode | "ACCOUNT_NOT_FOUND">> {
  const authorized = await authorizeViewer({ accessToken }, viewer);
  if (!authorized.ok) return err(authorized.error.publicCode);
  const identity = authorized.value.identity;
  if (authorized.value.status !== "active" || identity === undefined) {
    return err("ACCOUNT_NOT_FOUND");
  }
  return ok({ userId: identity.userId, languageCode: authorized.value.languageCode });
}

function present(signer: WaslaQrSigner, record: WaslaCardRecord): WaslaCardView {
  return {
    wasla_code: record.waslaCode,
    qr_token: signer.sign({ waslaCode: record.waslaCode, version: record.qrTokenVersion }),
    qr_token_version: record.qrTokenVersion,
    qr_rotated_at: record.qrRotatedAt === null ? null : record.qrRotatedAt.toISOString(),
  };
}

/** `GET /v1/me/wasla-card` — قراءةٌ واحدةٌ بالمفتاحِ الأساسيّ ثمَّ توقيع. */
export async function readWaslaCard(
  deps: WaslaCardDeps,
  signer: WaslaQrSigner,
  viewer: NetworkViewer,
): Promise<Result<WaslaCardView, WaslaCardPublicErrorCode>> {
  const read = await deps.cards.read(viewer.userId);
  if (!read.ok) return err("WASLA_CARD_STORE_NOT_AVAILABLE");
  if (read.value === null) return err("WASLA_CARD_NOT_FOUND");
  return ok(present(signer, read.value));
}

/**
 * `POST /v1/me/wasla-card/rotate` — نداءٌ ذرّيٌّ واحدٌ يزيدُ الإصدارَ ويُعيدُ الصفَّ المحدَّث،
 * ثمَّ توقيعُ الإصدارِ الجديد. نداءانِ متزامنانِ يُنتجانِ إصدارَينِ متتاليَين (القفلُ على الصفِّ
 * في `UPDATE` نفسِه)، والرمزُ القديمُ يُرفَضُ فورًا في `resolve`.
 */
export async function rotateWaslaCard(
  deps: WaslaCardDeps,
  signer: WaslaQrSigner,
  viewer: NetworkViewer,
): Promise<Result<WaslaCardView, WaslaCardPublicErrorCode>> {
  const rotated = await deps.cards.rotate(viewer.userId);
  if (!rotated.ok) return err("WASLA_CARD_STORE_NOT_AVAILABLE");
  if (rotated.value === null) return err("WASLA_CARD_NOT_FOUND");
  return ok(present(signer, rotated.value));
}
