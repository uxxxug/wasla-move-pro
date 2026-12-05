/**
 * الغرض: `WR-75` (ADR 0337) — حالتا الاستخدام: قراءةُ بطاقاتِ الغرفةِ وتنفيذُ فعلِ بطاقة.
 * الحالة: منفّذ فعلياً — `WR-75`.
 * ينتمي إلى: application/direct-cards
 * يُستخدم من: `apps/gateway/src/routes/direct-chat.ts`.
 *
 * الجلسةُ هنا والحكمُ كلُّه في القاعدة. الإشارةُ `cards:changed` بعدَ تغييرٍ حقيقيٍّ وحدَه (`done`)،
 * ولا إشارةَ على `already` ولا على رفض. ولا شيءَ عن طلبِ البديلِ يدخلُ السجلّ.
 */

import {
  type DirectCardActionRequest,
  type DirectCardOutcome,
  type DirectCardsView,
  isUuid,
  readCardOutcome,
  readCardsView,
} from "../../domain/direct-cards/index.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { MiniAppSessionReader } from "../identity/ports.ts";

export type DirectCardsErrorCode =
  | "SESSION_REQUIRED"
  | "SESSION_EXPIRED"
  | "SESSION_INVALID"
  | "SESSION_NOT_AVAILABLE"
  | "CARD_NOT_FOUND"
  | "CARDS_UNAVAILABLE";

export interface DirectCardsStore {
  readonly view: (telegramUserId: string, threadId: string) => Promise<Result<unknown, "FAILED">>;
  readonly command: (
    telegramUserId: string,
    threadId: string,
    request: DirectCardActionRequest,
  ) => Promise<Result<unknown, "FAILED">>;
}

export interface DirectCardsDeps {
  readonly sessions: MiniAppSessionReader;
  readonly store: DirectCardsStore;
  readonly now: () => Date;
  /** تغيّرٌ حقيقيٌّ في بطاقةٍ: القناةُ تُنبِّهُ طرفَي الغرفةِ بلا حمولة. */
  readonly onChanged?: (threadId: string) => void;
  readonly log?: (event: string, meta: Record<string, unknown>) => void;
}

async function identify(
  deps: DirectCardsDeps,
  accessToken: string | undefined,
): Promise<Result<string, DirectCardsErrorCode>> {
  if (accessToken === undefined || accessToken.length === 0) return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(accessToken, deps.now().getTime());
  if (!session.ok) {
    const reason = session.error.reason;
    if (reason === "EXPIRED") return err("SESSION_EXPIRED");
    if (reason === "NOT_CONFIGURED") return err("SESSION_NOT_AVAILABLE");
    return err("SESSION_INVALID");
  }
  return ok(session.value.telegramUserId);
}

export async function readDirectCards(
  deps: DirectCardsDeps,
  input: { readonly accessToken: string | undefined; readonly threadId: string | undefined },
): Promise<Result<DirectCardsView, DirectCardsErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  if (!isUuid(input.threadId)) return err("CARD_NOT_FOUND");
  const raw = await deps.store.view(who.value, input.threadId.toLowerCase());
  if (!raw.ok) return err("CARDS_UNAVAILABLE");
  const view = readCardsView(raw.value);
  if (view !== null) return ok(view);
  return readCardOutcome(raw.value)?.kind === "not_found"
    ? err("CARD_NOT_FOUND")
    : err("CARDS_UNAVAILABLE");
}

export async function runDirectCardAction(
  deps: DirectCardsDeps,
  input: {
    readonly accessToken: string | undefined;
    readonly threadId: string | undefined;
    readonly request: DirectCardActionRequest;
  },
): Promise<Result<Exclude<DirectCardOutcome, { kind: "not_found" }>, DirectCardsErrorCode>> {
  const who = await identify(deps, input.accessToken);
  if (!who.ok) return who;
  if (!isUuid(input.threadId)) return err("CARD_NOT_FOUND");
  const threadId = input.threadId.toLowerCase();
  const raw = await deps.store.command(who.value, threadId, input.request);
  if (!raw.ok) return err("CARDS_UNAVAILABLE");
  const outcome = readCardOutcome(raw.value);
  if (outcome === null) return err("CARDS_UNAVAILABLE");
  // السجلُّ: معرّفُ فعلِ العميلِ والنوعُ والفعلُ والنتيجةُ وحدَها — لا مرجعَ ولا طلبَ ولا سبب.
  deps.log?.("direct_card.action", {
    client_action_id: input.request.clientActionId,
    type: input.request.type,
    action: input.request.action,
    outcome: outcome.kind,
  });
  if (outcome.kind === "not_found") return err("CARD_NOT_FOUND");
  if (outcome.kind === "done") deps.onChanged?.(threadId);
  return ok(outcome);
}
