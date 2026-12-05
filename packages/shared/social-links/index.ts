/**
 * الغرض: روابطُ حساباتِ وَصْلَة العامّةِ على فيسبوك وإنستغرام — مصدرٌ واحدٌ يقرؤه ترحيبُ البوتِ
 *   وشاشتا «حسابي» في التطبيقِ المصغَّر (WR-57 · ADR 0319).
 * الحالة: منفّذ فعلياً — 2026-11-21.
 * ينتمي إلى: packages/shared/social-links
 * يُستخدم من: packages/application/bots/miniapp-surface.ts، apps/miniapp/src/surfaces/*\/account/AccountScreen.tsx
 *
 * صفحةُ الهبوطِ `deploy/casaos/start-media/start.html` ملفٌّ ساكنٌ يحملُ الرابطَينِ نصّاً، واختبارُ
 * `tests/unit/wr-57-follow-social.test.ts` يُطابقُه بهذا الملفِّ فلا يفترقان.
 * ولو صارَ لصفحةِ فيسبوك اسمُ مستخدمٍ يُبدَّلُ الرابطُ الرقميُّ ههنا وفي الصفحةِ معاً.
 */

export const SOCIAL_LINKS = {
  facebook: "https://www.facebook.com/1317724074768705",
  instagram: "https://www.instagram.com/wassslah",
} as const;

export type SocialNetwork = keyof typeof SOCIAL_LINKS;

export const SOCIAL_NETWORKS: readonly SocialNetwork[] = ["facebook", "instagram"];
