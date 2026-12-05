/**
 * الغرض: شاشةُ حسابِ الراكبِ (`SR-12` · البند `F2-11`) — **مُهايئٌ رقيقٌ** فوقَ
 *   اللبِّ المشتركِ، وفيها حقّا البيانةِ اللذانِ يوجبُ القسم 9.12 أن يكونا
 *   **عامِلَينِ لا زرَّينِ صوريَّينِ**.
 * الحالة: منفَّذٌ فعليّاً — البند `F2-11`، ومُهيَّأٌ في `SD-12`. حكمُ CI يُقرأُ
 *   بعدَ الدفعِ.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/account
 * يُستخدم من: `RiderRoot.tsx`.
 * الحاكم: docs/adr/0126-one-account-core-two-roles.md
 *
 * ## ما في نصِّ `SR-12` **ولم يُبنَ**، ولماذا يُقالُ على الشاشةِ (الحكمُ باقٍ)
 *
 * نصُّ البندِ عشرةُ عناصرَ. المبنيُّ منها ستّةٌ، والأربعةُ الباقيةُ — الاسمُ
 * والرقمُ تعديلاً، وجهةُ اتّصالِ الطوارئِ، وتفضيلاتُ الإشعارِ — **لا جدولَ
 * لها في القاعدةِ ولا حدَّ API**. والخياراتُ كانت ثلاثةً: أن تُخترعَ جداولُ
 * لسطحٍ لم يُصمَّمْ، أو أن تُعرَضَ حقولٌ لا تُحفَظُ، أو أن يُقالَ الحدُّ.
 * والثاني أسوأُها: حقلُ «جهةُ اتّصالٍ للطوارئِ» يُملأُ ولا يُحفَظُ **وعدُ
 * سلامةٍ كاذبٌ** يُتَّكَلُ عليه في أخطرِ لحظةٍ. فالحدُّ يُقالُ للإنسانِ نصّاً
 * على الشاشةِ نفسِها، ودَينُه مكتوبٌ في `ROADMAP.md` باسمِه (`ح-5`).
 * وموضعُ قائمتِه الآنَ `account-view.ts` (`RIDER_ACCOUNT_DEBT_KEYS`) كي يقرأَها
 * الحاجزُ ساكناً ولا تبقى حبيسةَ مِلفِّ شاشةٍ.
 *
 * **نُقِضَ بعضُه بالإضافةِ (`ح-8`) — UI-3 / PR 5 · ADR 0238:** صارَ لجهةِ الطوارئِ وتفضيلاتِ الإشعارِ والأماكنِ
 * عقودٌ في البوّابةِ (DEC-39–42)، فبُنِيَت لوحاتٍ على تلكَ العقودِ تقولُ «غيرُ متاحٍ» عندَ 503 ولا تعرضُ حقلاً لا
 * يُحفَظ — فلا وعدَ سلامةٍ كاذب. والباقي دَيناً: تعديلُ الاسمِ والرقمِ وحدَه (لا عقدَ له).
 *
 * ## ولمَ صارَت هذه الشاشةُ سطرَينِ (`ح-8`: الحكمُ محفوظٌ والجسمُ نُقِلَ)
 *
 * كلُّ ما كانَ ههنا — كلمةُ التأكيدِ، وإفصاحُ `ADR 0113` قبلَ الضغطِ، وترتيبُ
 * الإيصالِ، وبقاءُ الإيصالِ حتّى يُغلِقَه صاحبُه — صارَ في
 * `surfaces/account/AccountRights.tsx` **بلا تغييرِ صنفٍ ولا مفتاحٍ ولا سلوكٍ**،
 * لأنَّ سطحَ السائقِ يحتاجُ الحكمَ نفسَه ونسخةٌ ثانيةٌ منه تعني إفصاحاً واجباً
 * يُصحَّحُ في شاشةٍ ويُنسى في أختِها. وقد وقعَ ذلكَ فعلاً ههنا قبلَ اليومَ:
 * انظرْ حاشيةَ `account-view.ts` في أساسِ الإبقاءِ الذي لم يُعرَضْ قطُّ.
 */

import type { MiniAppLanguage } from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import {
  MINIAPP_DEFAULT_LANGUAGE,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import type { SocialNetwork } from "../../../../../../packages/shared/social-links/index.ts";
import { Glyph, IconChevron } from "../../../system/ui/icons.tsx";
import type { AccountRightsProps } from "../../account/AccountRights.tsx";
import { AccountRights } from "../../account/AccountRights.tsx";
import { FollowLinks } from "../../account/FollowLinks.tsx";
import { EmergencyContactPanel } from "../settings/EmergencyContactPanel.tsx";
import type { EmergencyContactResponse } from "../settings/emergency-contact.ts";
import { SavedPlacesPanel } from "../settings/SavedPlacesPanel.tsx";
import type { SavedPlacesApi } from "../settings/saved-places.ts";
import { SosEntry } from "../sos/SosEntry.tsx";
import { riderAccountView } from "./account-view.ts";

// R13: «الأماكن المحفوظة» و«جهة اتصال للطوارئ» شاشتانِ تُفتحانِ من صفِّهما — تُصدَّرانِ من حزمةِ الحسابِ نفسِها
// فلا تُنزَّلُ حزمةٌ ثانيةٌ ولا يُكرَّرُ مكوِّنٌ.
export { EmergencyContactPanel, SavedPlacesPanel };

export interface AccountScreenProps extends Omit<AccountRightsProps, "view"> {
  readonly language?: MiniAppLanguage;
  /** مدخلُ الاستغاثةِ (`PD-020` · `ADR 0159`) — راكبٌ وحدَهُ لا السائقُ. */
  readonly onOpenSos?: () => void;
  /** UI-3 / PR 5: بابُ تفضيلاتِ الإشعارات (R12) — يُرسَمُ إذا كانَ له مُستقبِلٌ فحسب. */
  readonly onOpenNotifications?: () => void;
  /** [B] للاختبار — الافتراضُ العقودُ القائمة. */
  readonly emergencyContact?: {
    readonly read?: () => Promise<EmergencyContactResponse>;
    readonly save?: (input: { readonly name: string; readonly phone: string }) => Promise<unknown>;
  };
  readonly placesApi?: SavedPlacesApi;
  /** R13: صفٌّ يفتحُ «الأماكن المحفوظة» شاشةً — وبلا مُستقبِلٍ تبقى اللوحةُ مدمجةً كما كانَت. */
  readonly onOpenSavedPlaces?: () => void;
  /** R13: صفٌّ يفتحُ «جهة اتصال للطوارئ» شاشةً — وبلا مُستقبِلٍ تبقى اللوحةُ مدمجةً كما كانَت. */
  readonly onOpenEmergencyContact?: () => void;
  /** `WR-55` (ADR 0317) — «سائقوني المفضّلون»: المحادثةُ والاتّصالُ بمن اختارَهم الراكب. */
  readonly onOpenFavorites?: () => void;
  /** `WR-55` — «العودة إلى تيليجرام»: يُغلِقُ التطبيقَ صراحةً. */
  readonly onBackToTelegram?: () => void;
  /** `WR-57` (ADR 0319) — «تابِع وَصْلَة»: يفتحُ صفحةَ فيسبوك أو إنستغرام. */
  readonly onOpenSocial?: (network: SocialNetwork) => void;
}

/**
 * UI-3 / PR 5 (ADR 0238) — R13 حسابي: فوقَ حقَّي البيانةِ واللغةِ (اللبُّ المشترك) لوحتا [B] على عقدَيهما
 * القائمَين — جهةُ اتّصالِ الطوارئ والأماكنُ المحفوظة — وبابُ تفضيلاتِ الإشعارات. كلٌّ منها يقولُ
 * «غيرُ متاحٍ» حينَ يُعيدُ الخادمُ 503، ولا يعرضُ حقلاً لا يُحفَظ.
 */
export function AccountScreen(props: AccountScreenProps) {
  const {
    onOpenSos,
    onOpenNotifications,
    onOpenSavedPlaces,
    onOpenEmergencyContact,
    onOpenFavorites,
    onBackToTelegram,
    onOpenSocial,
    emergencyContact,
    placesApi,
    onOpenSupport,
    ...rights
  } = props;
  const language = props.language;
  const t = miniAppTranslator(language ?? MINIAPP_DEFAULT_LANGUAGE);
  return (
    <AccountRights
      {...rights}
      view={riderAccountView}
      // WR-62 (ADR 0325): «الدعم والمفقودات» أوّلُ بطاقةٍ في «حسابي» بعدَ خروجِ الدعمِ من التبويبات —
      // تفتحُ شاشةَ الدعمِ فوقَه، ولا يُكرَّرُ رابطُه في قائمةِ الروابطِ تحتَها.
      lead={
        onOpenSupport === undefined ? undefined : (
          <nav className="ac__links" aria-label={t("rider.account.supportCard.title")}>
            <button type="button" className="ac__link ac__support" onClick={onOpenSupport}>
              <span className="ac__link-icon">
                <Glyph name="support" />
              </span>
              <span className="ac__link-label">{t("rider.account.supportCard.title")}</span>
              <IconChevron className="ac__link-chevron" />
            </button>
          </nav>
        )
      }
      // مدخلُ الاستغاثةِ (`PD-020` · `ADR 0159`) — يُمرَّرُ عقدةً لا يُنشَرُ
      // إلى الشاشةِ المشتركةِ علمُ الراكبِ: الدورُ يُقرَّرُ هنا لا ههناك.
      header={
        <>
          {onOpenNotifications === undefined &&
          onOpenSavedPlaces === undefined &&
          onOpenEmergencyContact === undefined &&
          onOpenFavorites === undefined ? null : (
            <div className="ac__links">
              {onOpenFavorites === undefined ? null : (
                <button type="button" className="ac__link" onClick={onOpenFavorites}>
                  <span className="ac__link-icon">
                    <Glyph name="heart" />
                  </span>
                  <span className="ac__link-label">{t("rider.account.favorites.open")}</span>
                  <IconChevron className="ac__link-chevron" />
                </button>
              )}
              {onOpenSavedPlaces === undefined ? null : (
                <button type="button" className="ac__link" onClick={onOpenSavedPlaces}>
                  <span className="ac__link-icon">
                    <Glyph name="pin" />
                  </span>
                  <span className="ac__link-label">{t("rider.account.savedPlaces.open")}</span>
                  <IconChevron className="ac__link-chevron" />
                </button>
              )}
              {onOpenEmergencyContact === undefined ? null : (
                <button type="button" className="ac__link" onClick={onOpenEmergencyContact}>
                  <span className="ac__link-icon">
                    <Glyph name="phone" />
                  </span>
                  <span className="ac__link-label">{t("rider.account.emergency.open")}</span>
                  <IconChevron className="ac__link-chevron" />
                </button>
              )}
              {onOpenNotifications === undefined ? null : (
                <button type="button" className="ac__link" onClick={onOpenNotifications}>
                  <span className="ac__link-icon">
                    <Glyph name="bell" />
                  </span>
                  <span className="ac__link-label">
                    {t("rider.account.notificationPrefs.open")}
                  </span>
                  <IconChevron className="ac__link-chevron" />
                </button>
              )}
            </div>
          )}
          {onOpenSos === undefined ? null : <SosEntry onOpen={onOpenSos} language={language} />}
          {onOpenSocial === undefined ? null : (
            <FollowLinks
              label={t("rider.account.follow.label")}
              labels={{
                facebook: t("rider.account.follow.facebook"),
                instagram: t("rider.account.follow.instagram"),
              }}
              onOpen={onOpenSocial}
            />
          )}
          {onBackToTelegram === undefined ? null : (
            <div className="ac__links">
              <button type="button" className="ac__link" onClick={onBackToTelegram}>
                <span className="ac__link-icon">
                  <Glyph name="telegram" />
                </span>
                <span className="ac__link-label">{t("rider.account.backToTelegram")}</span>
              </button>
            </div>
          )}
          {onOpenEmergencyContact === undefined ? (
            <EmergencyContactPanel
              {...(language === undefined ? {} : { language })}
              {...(emergencyContact?.read === undefined ? {} : { read: emergencyContact.read })}
              {...(emergencyContact?.save === undefined ? {} : { save: emergencyContact.save })}
            />
          ) : null}
          {onOpenSavedPlaces === undefined ? (
            <SavedPlacesPanel
              {...(language === undefined ? {} : { language })}
              {...(placesApi === undefined ? {} : { api: placesApi })}
            />
          ) : null}
        </>
      }
    />
  );
}
