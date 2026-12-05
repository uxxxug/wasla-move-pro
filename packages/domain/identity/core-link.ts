/**
 * الغرض: عقدُ `move.identity.linked` — الحدثُ الذي يُبلِّغُ CORE بأنّ إنساناً
 *   تعرفُه MOVE صارَ له هويّةٌ عندَ CORE، ومعَه معرّفُ وصلةَ الذي أصدرَتْه MOVE.
 *   `ADR 0339` المرحلة `I1`؛ والقرارُ المعماريُّ عندَنا `ADR-W09`.
 * الحالة: منفّذ فعلياً — 2026-12-05. الحمولةُ مُعلَنةٌ هنا، ومخطَّطُ CORE المنقولُ
 *   `docs/contracts/core/move.identity.linked.v1.schema.json` يُقابِلُها حاجزاً
 *   (`scripts/check-core-contract-parity.ts`).
 * ينتمي إلى: domain/identity
 * يُستخدم من: `enqueue_move_identity_linked` في القاعدةِ (عبرَ الحاجزِ لا
 *   بالاستيراد)، ودالّةِ الملءِ `link_wasla_identity_to_core`، وهذا الملفِّ
 *   يقرؤه الحاجزُ والاختبارُ.
 *
 * ## لماذا لا يُضافُ هذا النوعُ إلى `MOVE_EVENT_TYPES`
 *
 * لأنّ تلك القائمةَ **أحداثُ آلةِ حالاتِ المهمّةِ** وحدَها: كلُّ نوعٍ فيها يجبُ أن
 * يقابلَ انتقالاً في `TRANSITIONS` ودالّةً في هجرةِ `W-5`. وربطُ الهويّةِ ليسَ
 * انتقالَ مهمّةٍ ولا يقابلُه انتقال، فإضافتُه هناكَ تُفسِدُ معنى القائمةِ ويُخفِقُ
 * الحاجزُ السادسُ في `check-core-contract-parity` بحقٍّ. فله نوعُه ومفتاحُ منعِ
 * تكرارِه، ويُحرَسُ بحاجزٍ يقرأُ هجرتَه هوَ.
 *
 * ## لماذا `legacy_id` هوَ `user_id` لا رمزُ وصلةَ
 *
 * لأنّ `wasla_code` **يُعرَّفُ عندَ CORE بمعناه** (معرّفٌ عامٌّ ثابتٌ يُطبَعُ
 * ويُمسَحُ ضوئيّاً، `ADR 0021`) — فلا يصلحُ مفتاحاً داخليّاً يتغيّرُ معناه. و
 * `legacy_id` عندَ CORE حقلٌ غامضٌ (`opaque`) يُخزَّنُ كما هوَ، وهوَ الموضعُ
 * الصحيحُ لمفتاحِ MOVE الداخليِّ (`users.id`).
 *
 * ## ما لا يُثبِتُه هذا الملف
 *
 * لا يُثبِتُ أنّ CORE قَبِلَ الحدثَ ولا أنّه خزَّنَ الرمزَ: الإعلانُ يُثبِتُ
 * التطابُعَ مع العقدِ لا الوصولَ. الوصولُ يُقاسُ حيّاً في
 * `scripts/live/core-identity-link-live.ts`.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import { isCanonicalWaslaCode } from "./wasla-code.ts";

/** نوعُ الحدثِ كما في عقدِ CORE المنقولِ — حرفاً. */
export const MOVE_IDENTITY_LINKED_EVENT_TYPE = "move.identity.linked" as const;
/** إصدارُ الحمولةِ — `1` وحدَه مُعلَنٌ اليومَ. */
export const MOVE_IDENTITY_LINKED_VERSION = 1 as const;

/**
 * مفرداتُ القناةِ **مفرداتُ CORE** لا مفرداتُنا: مُدقِّقُ CORE يردُّ ما ليسَ فيها
 * قبلَ أن يبلغَ قيدَ القاعدةِ، فقناةٌ مُخترَعةٌ عندَنا تُرفَضُ عندَه. فلا تُوسَّعُ
 * هذه القائمةُ إلّا بعدَ أن تُوسَّعَ عندَه.
 */
export const CORE_IDENTITY_CHANNELS = ["telegram", "phone", "email", "web", "partner_api"] as const;
export type CoreIdentityChannel = (typeof CORE_IDENTITY_CHANNELS)[number];

/** حمولةُ `move.identity.linked` v1 — أنواعُها كما في المخطَّطِ المنقول. */
export interface MoveIdentityLinkedPayload {
  /** مفتاحُ MOVE الداخليُّ للإنسان (`users.id` كنصٍّ). غامضٌ عندَ CORE. */
  readonly legacy_id: string;
  readonly channel_type: CoreIdentityChannel;
  /** معرّفُ الحسابِ على تلك القناةِ (مستخدمُ تيليجرام مثلاً). */
  readonly external_id: string;
  readonly display_name: string | null;
  /** رمزُ وصلةَ الذي أصدرَتْه MOVE، أو `null` إن لم يُصدَرْ بعد. */
  readonly wasla_code: string | null;
  readonly linked_at: string;
}

/** مدخلاتُ بناءِ الحمولةِ — بلا `linked_at`، فهيَ تُختَمُ عندَ البناء. */
export interface IdentityLinkInput {
  readonly legacyId: string;
  readonly channelType: string;
  readonly externalId: string;
  readonly displayName?: string | null;
  readonly waslaCode?: string | null;
  readonly linkedAt: string;
}

export type IdentityLinkFailure =
  | { readonly code: "EMPTY_LEGACY_ID" }
  | { readonly code: "EMPTY_EXTERNAL_ID" }
  | { readonly code: "UNKNOWN_CHANNEL"; readonly channel: string }
  | { readonly code: "NON_CANONICAL_WASLA_CODE"; readonly waslaCode: string }
  | { readonly code: "BAD_INSTANT"; readonly linkedAt: string };

/** هل القناةُ من مفرداتِ CORE؟ */
export function isCoreIdentityChannel(value: string): value is CoreIdentityChannel {
  return (CORE_IDENTITY_CHANNELS as readonly string[]).includes(value);
}

/**
 * مفتاحُ منعِ التكرارِ: ربطٌ واحدٌ لكلِّ إنسان.
 *
 * ولا يُبنى على `channel_type + external_id` لأنّ الإنسانَ الواحدَ قد يُربَطُ
 * بقناتَينِ (تيليجرام ثمَّ هاتف)، وربطُه مرّتَينِ حقيقتانِ لا تكرارٌ. أمّا
 * `legacy_id` فمفتاحُه الثابتُ، فإعادةُ إرسالِ الربطِ نفسِه لا تُنشئُ صفّاً ثانياً.
 */
export function identityLinkDedupKey(legacyId: string): string {
  return `${MOVE_IDENTITY_LINKED_EVENT_TYPE}:${legacyId}`;
}

const INSTANT_RE = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

/**
 * بناءُ الحمولةِ مع رفضِ ما يرفضُه CORE — **بالقواعدِ نفسِها** لا بتقريبٍ منها:
 * القناةُ من مفرداتِه، والرمزُ إن وُجِدَ قانونيٌّ بحرفه وقاعدتِه، واللحظةُ
 * `date-time` بحسبِ RFC 3339.
 */
export function buildIdentityLinkedPayload(
  input: IdentityLinkInput,
): Result<MoveIdentityLinkedPayload, IdentityLinkFailure> {
  const legacyId = input.legacyId.trim();
  if (legacyId === "") return err({ code: "EMPTY_LEGACY_ID" });
  const externalId = input.externalId.trim();
  if (externalId === "") return err({ code: "EMPTY_EXTERNAL_ID" });
  if (!isCoreIdentityChannel(input.channelType)) {
    return err({ code: "UNKNOWN_CHANNEL", channel: input.channelType });
  }
  const waslaCode = input.waslaCode ?? null;
  if (waslaCode !== null && !isCanonicalWaslaCode(waslaCode)) {
    return err({ code: "NON_CANONICAL_WASLA_CODE", waslaCode });
  }
  if (!INSTANT_RE.test(input.linkedAt)) {
    return err({ code: "BAD_INSTANT", linkedAt: input.linkedAt });
  }
  return ok({
    legacy_id: legacyId,
    channel_type: input.channelType,
    external_id: externalId,
    display_name: input.displayName ?? null,
    wasla_code: waslaCode,
    linked_at: input.linkedAt,
  });
}
