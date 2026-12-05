/**
 * WR-50 (أمرُ المالكِ 2026-11-16): «فتح محادثة» مع أيِّ سائقٍ أو عميلٍ من لوحةِ الإدارة.
 *
 * طريقانِ يُكمِلُ أحدُهما الآخر (ADR 0312):
 *   ــ زرُّ رابطٍ إلى بوتِ الدعمِ يفتحُ المحادثةَ في تيليجرام (هاتفٌ أو سطحُ مكتب)، والردودُ تصلُ هناك.
 *   ــ نموذجُ إرسالٍ في صفحةِ الشخصِ يرسلُ من المتصفّحِ مباشرةً عبرَ بوتِه هو، وتصلُ نسخةٌ والردودُ
 *     إلى بوتِ الدعمِ. الصلاحيّةُ والتدقيقُ في القاعدةِ كما في البوت.
 * والرابطُ يُبنى في الموجِّهِ لا هنا (هذه طبقةُ عرضٍ لا تعرفُ اسمَ البوتِ ولا صيغةَ الرابط).
 */
import { escapeHtml, section } from "../layout.ts";

export interface ContactOptions {
  /** رابطُ المحادثةِ في بوتِ الدعمِ لمستخدمٍ، أو `null` حينَ لا بوتَ مُعَدّاً. */
  readonly chatLink: (userId: string) => string | null;
  /** نموذجُ الإرسالِ من المتصفّحِ متاحٌ (بوتُ الدعمِ مُعَدٌّ وحسابُ المسؤولِ مرتبطٌ بتيليجرام). */
  readonly canSend: boolean;
}

export const CONTACT_MESSAGE_LIMIT = 4000;

/** زرُّ «فتح محادثة» في صفِّ القائمة — لا شيءَ حينَ لا بوت. */
export function contactLink(contact: ContactOptions | undefined, userId: string): string {
  const href = contact?.chatLink(userId) ?? null;
  if (href === null) return "";
  return `<a class="contact-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">فتح محادثة</a>`;
}

/** قسمُ «تواصل» في صفحةِ الشخص: الزرُّ ونموذجُ الإرسال. */
export function contactSection(
  contact: ContactOptions | undefined,
  options: {
    readonly userId: string;
    readonly name: string;
    readonly back: string;
    readonly csrfToken: string;
    readonly isErased?: boolean;
  },
): string {
  if (contact === undefined) return "";
  const link = contactLink(contact, options.userId);
  if (link === "" && !contact.canSend) return "";
  if (options.isErased === true) {
    return section("تواصل", `<p class="card-hint">الحسابُ ممسوحٌ — لا تواصل.</p>`);
  }
  const form = contact.canSend
    ? `<form method="post" class="contact-panel" action="/admin/users/${escapeHtml(options.userId)}/message">
  <input type="hidden" name="csrf" value="${escapeHtml(options.csrfToken)}">
  <input type="hidden" name="back" value="${escapeHtml(options.back)}">
  <label>رسالة إلى «${escapeHtml(options.name)}» (تصلُه ببوتِه، وردُّه يصلُك في بوتِ الدعم)
    <textarea name="text" maxlength="${CONTACT_MESSAGE_LIMIT}" required aria-label="نصّ الرسالة"></textarea>
  </label>
  <div><button type="submit">إرسال</button></div>
</form>`
    : "";
  const hint =
    link === ""
      ? ""
      : `<p class="card-hint">«فتح محادثة» يفتحُ بوتَ الدعمِ في تيليجرام على هذا الشخص؛ اكتب هناك وتصلُك ردودُه.</p>`;
  return section("تواصل", `<div class="contact-panel"><div>${link}</div>${hint}${form}</div>`);
}

/** نصُّ الإشعارِ بعدَ الإرسالِ من اللوحة (`?chat=<code>`). */
export function contactNotice(code: string): {
  readonly kind: "ok" | "error";
  readonly text: string;
} {
  switch (code) {
    case "sent":
      return { kind: "ok", text: "أُرسلت الرسالة ووصلت. الردود تصلك في بوت الدعم." };
    case "saved":
      return {
        kind: "error",
        text: "حُفظت الرسالة لكن تعذّر إيصالها — غالباً أوقف المستخدم البوت أو لم يبدأه.",
      };
    case "USER_UNREACHABLE":
      return { kind: "error", text: "لا حساب تيليجرام مرتبط بهذا المستخدم." };
    case "ACTOR_NOT_AUTHORIZED":
    case "ACTOR_NOT_FOUND":
      return { kind: "error", text: "حسابك لا يملك صلاحية الدعم." };
    case "MESSAGE_INVALID":
      return { kind: "error", text: "الرسالة فارغة أو أطول من 4000 حرف." };
    case "TARGET_NOT_FOUND":
      return { kind: "error", text: "لم يُعثر على المستخدم." };
    case "UNAVAILABLE":
      return { kind: "error", text: "بوت الدعم غير مُعَدّ على الخادم." };
    default:
      return { kind: "error", text: "تعذّر الإرسال. حاول مرة أخرى." };
  }
}
