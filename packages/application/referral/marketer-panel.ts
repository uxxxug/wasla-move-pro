/**
 * الغرض: لوحةُ المسوّقِ — السائقُ الشريكُ في الميني‌آبِ («إحالاتي وتسويقي») والمسوّقُ
 *   المستقلُّ في لوحةِ الشركاءِ (`/partner`). ملخّصٌ وقائمةُ إحالاتٍ وروابطُ جاهزةٌ
 *   للنسخِ والمشاركةِ. الهويّةُ من الجلسةِ الموقَّعةِ لا من الطلبِ، والقاعدةُ هي
 *   مصدرُ الحسابِ الوحيدُ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/application/referral
 * يُتوقع أن يستخدمه لاحقاً: `apps/gateway/src/routes/referral.ts` (سطحُ السائقِ) ·
 *   `apps/gateway/src/routes/partner.ts` (لوحةُ الشركاءِ)
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { MiniAppSessionReader } from "../identity/ports.ts";
import type {
  MarketerReferralItem,
  MarketerSummary,
  RecruitmentPanel,
  ReferralKind,
  ReferralStore,
} from "./ports.ts";
import {
  isValidReferralCode,
  type ReferralLinkBuilderDeps,
  type ReferralLinks,
  referralLinksFor,
} from "./referral-links.ts";

export interface MarketerPanelDeps {
  readonly sessions: MiniAppSessionReader;
  readonly referrals: ReferralStore;
  /**
   * مزوّدُ مقوّماتِ الروابطِ — دالّةٌ لا قيمةٌ ثابتةٌ: أسماءُ البوتَينِ تُقرأُ من
   * `getMe` المخزَّنةِ (هويّةُ البوتِ منَ البوتِ نفسِهِ لا من إعدادٍ يدويٍّ)،
   * فتُحلُّ لحظةَ قراءةِ اللوحةِ لا عندَ الإقلاعِ.
   */
  readonly links: () => Promise<ReferralLinkBuilderDeps>;
  readonly now: () => Date;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

export type MarketerPanelErrorCode =
  | "SESSION_REQUIRED"
  | "SESSION_REJECTED"
  | "PANEL_NOT_AVAILABLE"
  | "NOT_A_MARKETER";

export interface MarketerPanelView {
  readonly summary: MarketerSummary;
  readonly links: ReferralLinks;
}

/** قراءةُ لوحةِ المسوّقِ من هويّةِ الجلسةِ — أو `NOT_A_MARKETER` لمن لا سجلَّ له. */
export async function readMarketerPanel(
  accessToken: string | undefined,
  deps: MarketerPanelDeps,
): Promise<Result<MarketerPanelView, MarketerPanelErrorCode>> {
  if (accessToken === undefined || accessToken === "") return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(accessToken, deps.now().getTime());
  if (!session.ok) return err("SESSION_REJECTED");

  let summary = await deps.referrals.marketerSummary(session.value.telegramUserId);
  if (!summary.ok) return err("PANEL_NOT_AVAILABLE");
  if (summary.value === null) {
    // سائقٌ سُجِّلَ قبلَ المنظومةِ: أوّلُ فتحٍ للوحةِ يُنشئُ سجلَّ الشريكِ —
    // Idempotent، ومن ليسَ سائقاً يبقى على `NOT_A_MARKETER` (استمارةُ المستقلِّ).
    const provisioned = await deps.referrals.ensureDriverMarketerByTelegram(
      session.value.telegramUserId,
    );
    if (!provisioned.ok) return err("PANEL_NOT_AVAILABLE");
    summary = await deps.referrals.marketerSummary(session.value.telegramUserId);
    if (!summary.ok) return err("PANEL_NOT_AVAILABLE");
    if (summary.value === null) return err("NOT_A_MARKETER");
  }

  return ok({
    summary: summary.value,
    links: referralLinksFor(summary.value.code, await deps.links()),
  });
}

/** قائمةُ إحالاتِ المسوّقِ منَ الجلسةِ — بياناتٌ محدودةٌ تحترمُ الخصوصيّةَ. */
export async function readMarketerReferrals(
  accessToken: string | undefined,
  kind: ReferralKind,
  limit: number,
  offset: number,
  deps: MarketerPanelDeps,
): Promise<Result<readonly MarketerReferralItem[], MarketerPanelErrorCode>> {
  if (accessToken === undefined || accessToken === "") return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(accessToken, deps.now().getTime());
  if (!session.ok) return err("SESSION_REJECTED");

  const items = await deps.referrals.marketerReferrals({
    marketerTelegramId: session.value.telegramUserId,
    kind,
    limit,
    offset,
  });
  if (!items.ok) return err("PANEL_NOT_AVAILABLE");
  return ok(items.value);
}

export interface RegisterIndependentMarketerInput {
  readonly accessToken: string | undefined;
  readonly fullName: unknown;
  readonly cityId: unknown;
  readonly email: unknown;
  readonly phone: unknown;
  readonly termsAccepted: unknown;
  /**
   * `WR-48`: كودُ صاحبِ الدعوةِ إن وصلَ الشريكُ عبرَ `partner_CODE` — مسارٌ احتياطيٌّ
   * يُسجَّلُ زيارةً بالهويّةِ الموقَّعةِ قبلَ التسجيلِ (لو فاتَ البوتَ تسجيلُها)، ولا
   * يُثبِّتُ علاقةً بنفسِه: التثبيتُ في القاعدةِ وحدَها عندَ إنشاءِ السجلّ (First-Touch).
   */
  readonly inviteCode?: unknown;
}

export type IndependentMarketerErrorCode =
  | "SESSION_REQUIRED"
  | "SESSION_REJECTED"
  | "TERMS_NOT_ACCEPTED"
  | "NAME_INVALID"
  | "EMAIL_INVALID"
  | "PHONE_INVALID"
  | "CITY_NOT_AVAILABLE"
  | "ALREADY_REGISTERED"
  | "REGISTRATION_FAILED";

/**
 * تسجيلُ مسوّقٍ مستقلٍّ من لوحةِ الشركاءِ — الهويّةُ منَ الجلسةِ الموقَّعةِ،
 * والموافقةُ على الشروطِ شرطٌ صريحٌ قبلَ أيِّ كتابةٍ.
 */
export async function registerIndependentMarketer(
  input: RegisterIndependentMarketerInput,
  deps: MarketerPanelDeps,
): Promise<
  Result<
    { readonly created: boolean; readonly code: string | null; readonly recruited: boolean },
    IndependentMarketerErrorCode
  >
> {
  if (input.accessToken === undefined || input.accessToken === "") return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(input.accessToken, deps.now().getTime());
  if (!session.ok) return err("SESSION_REJECTED");
  // الموافقةُ على الشروطِ قرارٌ لا يُفترضُ: بدونِها لا تسجيلَ أصلاً.
  if (input.termsAccepted !== true) return err("TERMS_NOT_ACCEPTED");
  if (typeof input.fullName !== "string" || input.fullName.trim().length < 3) {
    return err("NAME_INVALID");
  }
  if (typeof input.cityId !== "string" || input.cityId === "") return err("CITY_NOT_AVAILABLE");
  const email =
    typeof input.email === "string" && input.email.trim() !== "" ? input.email.trim() : null;
  const phone =
    typeof input.phone === "string" && input.phone.trim() !== "" ? input.phone.trim() : null;

  const inviteCode =
    typeof input.inviteCode === "string" ? input.inviteCode.trim().toUpperCase() : "";
  if (inviteCode !== "" && isValidReferralCode(inviteCode)) {
    // أفضلُ جهدٍ: فشلُ الزيارةِ لا يُسقِطُ التسجيل، والقاعدةُ تُكرِّرُ الحمايةَ (ذاتيٌّ/قائم).
    const visit = await deps.referrals.recordRecruitStart({
      telegramId: session.value.telegramUserId,
      code: inviteCode,
      campaignKey: "panel",
    });
    if (!visit.ok) deps.log?.("referral.recruit_invite_ignored", { reason: visit.error });
  }

  const registered = await deps.referrals.registerIndependentMarketer({
    telegramId: session.value.telegramUserId,
    cityId: input.cityId,
    fullName: input.fullName.trim(),
    email,
    phone,
  });
  if (!registered.ok) {
    deps.log?.("referral.independent_registration_rejected", { reason: registered.error });
    return err(registered.error === "STORE_ERROR" ? "REGISTRATION_FAILED" : registered.error);
  }
  deps.log?.("referral.independent_marketer_registered", {
    created: registered.value.created,
    recruited: registered.value.recruited === true,
  });
  return ok({
    created: registered.value.created,
    code: registered.value.code,
    recruited: registered.value.recruited === true,
  });
}

/**
 * `WR-48`: قسمُ «استقطب مسوّقين واربح» — هويّةُ صاحبِ الدعوةِ منَ الجلسةِ الموقَّعةِ،
 * والعدّاداتُ كلُّها منَ القاعدةِ (لا عدَّ في الواجهةِ ولا قيمةَ تُقبَلُ منها).
 */
export async function readRecruitmentPanel(
  accessToken: string | undefined,
  limit: number,
  offset: number,
  deps: MarketerPanelDeps,
): Promise<
  Result<{ readonly panel: RecruitmentPanel; readonly link: string | null }, MarketerPanelErrorCode>
> {
  if (accessToken === undefined || accessToken === "") return err("SESSION_REQUIRED");
  const session = await deps.sessions.read(accessToken, deps.now().getTime());
  if (!session.ok) return err("SESSION_REJECTED");
  const panel = await deps.referrals.marketerRecruitment({
    marketerTelegramId: session.value.telegramUserId,
    limit,
    offset,
  });
  if (!panel.ok) return err("PANEL_NOT_AVAILABLE");
  if (panel.value === null || panel.value.code === "") return err("NOT_A_MARKETER");
  const links = referralLinksFor(panel.value.code, await deps.links());
  return ok({ panel: panel.value, link: links.marketerRecruit ?? null });
}
