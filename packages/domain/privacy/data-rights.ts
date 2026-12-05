/**
 * الغرض: مجالُ حقَّي البيانةِ — «نزِّلْ بياناتي» و«احذفْ حسابي» (`F2-11` ·
 *   `SR-12` · §9.12). **مجالاتٌ مغلقةٌ وأنواعٌ نقيّةٌ** بلا نصٍّ معروضٍ.
 * الحالة: منفَّذٌ فعليّاً — البند `F2-11`.
 * ينتمي إلى: packages/domain/privacy
 * يُستخدم من: `application/privacy/*` · `infrastructure/privacy/*`
 * يُتوقع أن يستخدمه لاحقاً: حقُّ السائقِ في بياناتِه (`SD-12`) — الأصنافُ
 *   ههنا لا تعرفُ دوراً، فلا سطرَ يُزادُ فيها حينَ يُبنى.
 *   **وقد بُنيَ يومَ 2026-09-16 وكانَ التوقّعُ مُخطِئاً جزئيّاً** (`ح-8`): صدَقَ
 *   أنَّ الأصنافَ لا تعرفُ دوراً، ولكنَّ حسابَ السائقِ جاءَ بما لم يكن للراكبِ:
 *   **رصيدٌ في محفظةٍ** يمنعُ المحوَ حتّى يُردَّ، و**أساسُ إبقاءٍ ماليٌّ** لا وجودَ
 *   له في بيانةِ راكبٍ. فزادَ رمزانِ وثلاثةُ أسسٍ — زيادةً لا تبديلاً.
 * الحاكم: docs/adr/0112-erasure-is-a-per-table-judgement-not-a-delete.md
 *
 * ## لماذا **إيصالٌ** لا رسالةُ «تمَّ الحذفُ»
 *
 * «حُذِفَ حسابُكَ» جملةٌ كاذبةٌ في كلِّ منصّةٍ تقولُها: موافقتُكَ باقيةٌ لأنَّها
 * إثباتُ امتثالٍ، وتقييمُكَ للسائقِ باقٍ لأنَّه شهادةٌ لغيرِكَ، وسجلُّ الحذفِ
 * نفسُه باقٍ لأنَّه الدليلُ على أنَّكَ طلبتَ. فالصادقُ أن يُقالَ للإنسانِ
 * **ما مُحيَ وما بقيَ ولِمَ بقيَ**، صفّاً صفّاً وسبباً سبباً. ولذلكَ الجوابُ
 * ههنا بنيةٌ لا جملةٌ، والأسبابُ **رموزٌ من مجالٍ مغلقٍ** تُترجَمُ في الواجهةِ
 * إلى ثلاثِ لغاتٍ — لا نصٌّ عربيٌّ من القاعدةِ يصلُ شاشةَ من لا يقرؤه.
 *
 * ## ولماذا الرفضُ رمزٌ كذلكَ
 *
 * «لا يمكنُ حذفُ حسابِكَ الآنَ» تدفعُ إلى إعادةِ المحاولةِ بلا أملٍ. و
 * `ACTIVE_ORDER` تقولُ للإنسانِ ما يفعلُه: أنهِ رحلتَكَ ثمَّ عُدْ. وهذا ليسَ
 * تلطيفاً بل **فرقٌ بينَ بابٍ مغلقٍ وبابٍ عليه لافتةٌ**.
 */

/** أسبابُ الإبقاءِ — كلُّ سببٍ **مُقابِلٌ لصنفِ استبقاءٍ مُعلَنٍ**، لا اعتذارٌ. */
export const RETENTION_BASES = {
  /** موافقةٌ تُثبِتُ امتثالاً؛ محوُها يمحو الدليلَ على أنَّنا استأذنّا. */
  consentIsComplianceEvidence: "CONSENT_IS_COMPLIANCE_EVIDENCE",
  /** تقييمُكَ شهادةٌ **لغيرِكَ**؛ محوُها يسلبُ سُمعةَ إنسانٍ آخرَ. */
  ratingIsTestimonyForTheOtherParty: "RATING_IS_TESTIMONY_FOR_THE_OTHER_PARTY",
  /** بلاغُ دعمٍ قد يُنازَعُ فيه بعدَ الحذفِ. */
  supportRecordMayBeDisputed: "SUPPORT_RECORD_MAY_BE_DISPUTED",
  /** بلاغُ سلامةٍ قد يُنازَعُ فيه، وقد يخصُّ سلامةَ غيرِكَ. */
  safetyReportMayBeDisputed: "SAFETY_REPORT_MAY_BE_DISPUTED",
  /** سجلُّ التدقيقِ **هوَ** إثباتُ أنَّ هذا الحذفَ وقعَ. */
  auditTrailProvesThisErasure: "AUDIT_TRAIL_PROVES_THIS_ERASURE",
  /**
   * `ADR 0113`. **السببُ الوحيدُ ههنا الذي يبقى به ما يُدينُ صاحبَ الطلبِ**:
   * سائرُ الأسبابِ فوقَه تُبقي حقَّ غيرِه، وهذا يُبقي **حكماً عليه**. ولأنَّ
   * حقَّ المحوِ لو محا الحظرَ لصارَ أرخصَ بابٍ يُنقّى به سِجِلُّ محتالٍ ثمَّ
   * يعودُ إلى الركّابِ أنفسِهم بوجهٍ نظيفٍ. ولا يبقى به معرّفٌ: تجزئةٌ
   * أحاديّةٌ مُفلفَلةٌ، وحكمُ حظرٍ، ومقامُ تقييمٍ، وعدُّ مرّاتٍ — ويُقالُ
   * للإنسانِ **قبلَ** أن يضغطَ لا في الإيصالِ وحدَه.
   */
  blockAndStandingSurviveErasure: "BLOCK_AND_STANDING_SURVIVE_ERASURE",

  /**
   * `WR-45`: إسنادُ الإحالةِ — «مَن أُحيلَ من مَن» — **أصلُ استحقاقٍ ماليٍّ
   * لمسوّقٍ**: محوُه يمزِّقُ دليلَ استحقاقِ إنسانٍ لا يملكُ الفاتورةَ،
   * ويُنزَّلُ لصاحبِهِ (كودٌ لا اسمُ مسوّقٍ). الدفترُ الماليُّ فوقَهُ بأساسِ
   * المالِ المحاسبيِّ نفسِهِ.
   */
  referralIsCommissionProvenance: "REFERRAL_IS_COMMISSION_PROVENANCE",

  // ــ أسسُ حسابِ السائقِ (`SD-12` · `ADR 0125`) — تُزادُ ولا تُبدِّلُ. ــ

  /**
   * **المالُ لا يُمحى ولا يُجهَّلُ**: فاتورةٌ وقيدٌ واستردادٌ وحركةُ
   * محفظةٍ — قيودٌ محاسبيّةٌ تُراجَعُ وتُوازَنُ، ومحوُ صفٍّ منها يجعلُ
   * دفترَ المنصّةِ لا يوازنُ **ولا يوازنُ لأحدٍ أبداً بعدَها**: لا للمنصّةِ
   * ولا للسائقِ نفسِه لو نازعَ. وهوَ أساسٌ يحميه قبلَ أن يحمينا.
   */
  moneyRecordIsAccountingEvidence: "MONEY_RECORD_IS_ACCOUNTING_EVIDENCE",

  /**
   * سجلُّ الحُضورِ **هوَ ما يُثبِتُ أنَّ السائقَ عمِلَ**: منه يُحسَبُ ما
   * يُستحَقُّ ومنه يُنازَعُ فيه، فمحوُه يسلبُ السائقَ دليلَ حقِّه لا دليلَ
   * المنصّةِ عليه.
   */
  attendanceProvesDriverEntitlement: "ATTENDANCE_PROVES_DRIVER_ENTITLEMENT",

  /**
   * قرارُ الإسنادِ — عَرضٌ قُبِلَ أو رُفِضَ أو انقضى وقتُه — **واقعةٌ في
   * رحلةِ راكبٍ لا في حسابِ سائقٍ وحدَه**: به يُعرَفُ لمَ انتطرَ الراكبُ
   * ثلاثَ دوراتٍ، ومحوُه يترُكُ شكوى راكبٍ بلا جوابٍ. ولا يُجهَّلُ لأنَّ لا
   * عمودَ تعريفٍ فيه أصلاً: مُعرِّفٌ داخليٌّ ودورةٌ ومسافةٌ وحالٌ.
   */
  dispatchDecisionIsEvidenceForTheOtherParty: "DISPATCH_DECISION_IS_EVIDENCE_FOR_THE_OTHER_PARTY",
} as const;

export type RetentionBasis = (typeof RETENTION_BASES)[keyof typeof RETENTION_BASES];

const RETENTION_BASIS_SET: ReadonlySet<string> = new Set(Object.values(RETENTION_BASES));

export function isRetentionBasis(value: unknown): value is RetentionBasis {
  return typeof value === "string" && RETENTION_BASIS_SET.has(value);
}

/**
 * أسبابُ رفضِ الحذفِ. **`ACTIVE_ORDER` ليسَ عطباً**: رحلةٌ جاريةٌ فيها سائقٌ
 * ينتظرُ ومالٌ لم يُحسَمْ، وحذفُ الراكبِ في أثنائِها يترُكُ سائقاً بلا مُقابِلٍ.
 */
export const ERASURE_REFUSALS = {
  activeOrder: "ACTIVE_ORDER",
  /**
   * **يبقى ولا يُمحى وإن لم تعُدِ القاعدةُ تردُّه** (`ح-8`): كانَ ردَّ من
   * ليسَ راكباً يومَ كانَ المحوُ للراكبِ وحدَه، وصارَ منذُ `SD-12` موضوعُه من
   * لا دورَ له يمحو نفسَه (`ROLE_NOT_SELF_ERASABLE`). ويُحفَظُ لأنَّ مسارَ
   * الدعمِ يقولُه، ورمزٌ يُحذَفُ من المجالِ يجعلُ دليلاً مكتوباً غيرَ مقروءٍ.
   */
  notARider: "NOT_A_RIDER",
  /**
   * **لا يُمحى حسابٌ فيه مالٌ لصاحبِه**: محفظةٌ فيها رصيدٌ ثمَّ محوٌ
   * تُسقَطُ فيه الهويّةُ يجعلُ المالَ بلا مُطالِبٍ يُعرَفُ — وهوَ كسبٌ للمنصّةِ
   * من حقِّ إنسانٍ مارسَه. **فالمالُ يُردُّ أوّلاً ثمَّ يُمحى**، والرقمُ
   * يُقالُ معَ الرفضِ لا يُخفى: منعٌ بلا رقمٍ يُقرأُ تعلُّلاً.
   */
  walletHasBalance: "WALLET_HAS_BALANCE",
  /**
   * دورٌ لا يمحو نفسَه (`support` · `admin`): حسابُ موظَّفٍ أداةُ عملٍ
   * تُمنَحُ وتُسحَبُ إداريّاً، **ووزرٌ يمحو موظَّفَ دعمٍ نفسَه يمحو معَه
   * من يُحاسَبُ على قراراتِه**.
   */
  roleNotSelfErasable: "ROLE_NOT_SELF_ERASABLE",
  userNotFound: "USER_NOT_FOUND",
  invalidActor: "INVALID_ACTOR",
} as const;

export type ErasureRefusal = (typeof ERASURE_REFUSALS)[keyof typeof ERASURE_REFUSALS];

const ERASURE_REFUSAL_SET: ReadonlySet<string> = new Set(Object.values(ERASURE_REFUSALS));

export function isErasureRefusal(value: unknown): value is ErasureRefusal {
  return typeof value === "string" && ERASURE_REFUSAL_SET.has(value);
}

/** سطرٌ من الإيصالِ: قسمٌ، وكم صفّاً، وبأيِّ أساسٍ بقيَ. */
export interface RetainedSection {
  readonly section: string;
  readonly rows: number;
  readonly basis: RetentionBasis;
}

/**
 * إيصالُ الحذفِ. **الأعدادُ ههنا مقيسةٌ من القاعدةِ لا مُقدَّرةٌ**: كلُّ رقمٍ
 * ناتجُ `row_count` فعليٍّ في المعاملةِ نفسِها التي نفَّذَت المحوَ (`ح-5`).
 */
export interface ErasureReceipt {
  /** ما مُحيَ محواً تامّاً: القسمُ ← عددُ الصفوفِ. */
  readonly erased: Readonly<Record<string, number>>;
  /** ما بقيَ صفُّه وذهبَت هُويّتُه: القسمُ ← عددُ الصفوفِ. */
  readonly anonymized: Readonly<Record<string, number>>;
  /** ما بقيَ كما هوَ، **ومعَه سببُه**. */
  readonly retained: readonly RetainedSection[];
}

/**
 * حالُ محوِ ملفّاتِ المحادثةِ عندَ حذفِ الحسابِ — قرارُ المالكِ (WR-39 ·
 * ADR 0306): **يُقالُ صريحًا ولا يُدَّعى** أبدًا قبلَ حذفِ الملفِّ من المخزنِ
 * فعلًا.
 * - `purged`: حُذفتِ الملفّاتُ كلُّها في هذه المحاولةِ.
 * - `deferred`: بعضُها أو كلُّها لم يُحذَفْ بعدُ (فشلُ المخزنِ أو سقوطُ العاملِ) —
 *   الصفوفُ باقيةٌ قابلةٌ للالتقاطِ والمكنسةُ الدوريّةُ شبكةُ الأمانِ، والمحوُ
 *   نفسُهُ لا يفشلُ بهذا: الحسابُ محوٌّ والوسائطُ على الطريقِ.
 * - `unavailable`: لم تُجرَّ المحاولةُ أصلًا (لا مخزنَ وسائطَ مُهيَّأً) — ولا
 *   ملفّاتِ محادثةٍ تُرفَعُ حينَها أصلًا.
 */
export interface ErasureMediaPurgeStatus {
  readonly status: "purged" | "deferred" | "unavailable";
  /** عددُ الملفّاتِ التي حُذفتْ فعلًا في هذه المحاولةِ — 0 في `unavailable`. */
  readonly attachments: number;
}

export type ErasureOutcome =
  | {
      readonly erased: true;
      readonly erasedAt: string;
      readonly receipt: ErasureReceipt;
      /**
       * المعرّفُ الداخليُّ الثابتُ لصفِّ المستخدمِ — يُعادُ من القاعدةِ ليلتقطَهُ
       * محوُ الوسائطِ بعدَ الإتمامِ (`telegram_id` قد زالَ بالتجهيلِ). **داخليٌّ:
       * لا يُسلسَلُ في ردٍّ ولا يُنشَرُ** — المسارُ ينتقي حقولَهُ حرفيًّا.
       */
      readonly erasureUserId: string | null;
      /** حالُ محوِ الوسائطِ — يَقولُهُ من جرَّبَ المحوَ لا من أنشأَ الإيصالَ. */
      readonly mediaPurge: ErasureMediaPurgeStatus;
    }
  /** حُذِفَ من قبلُ — يُقرأُ نجاحاً لا عطباً: النتيجةُ المطلوبةُ قائمةٌ. */
  | {
      readonly erased: true;
      readonly erasedAt: string;
      readonly receipt: null;
      readonly erasureUserId: string | null;
      readonly mediaPurge: ErasureMediaPurgeStatus;
    }
  | {
      readonly erased: false;
      readonly refusal: ErasureRefusal;
      readonly activeOrders: number;
      /**
       * رصيدُ المحفظةِ بأصغرِ وحدةٍ حينَ يكونُ المالُ هوَ المانعَ، وصفرٌ فيما
       * سواه. **يُقرأُ من مصدرِ حقيقةِ الرصيدِ ولا يُحسَبُ ههنا** (القاعدة 0.6).
       */
      readonly walletBalanceMinor: number;
    };

/**
 * حزمةُ التنزيلِ. **لا تُفسَّرُ أقسامُها في هذه الطبقةِ**: مصدرُ حقيقةِ
 * الأقسامِ سجلُّ `packages/shared/config/erasure-policy.ts` وحدَه، والحاجزُ
 * `scripts/check-erasure-policy.ts` يُقابِلُه بما تبنيه القاعدةُ فعلاً. ولو
 * نُسِخَت أسماءُ الأقسامِ ههنا لصارَت مصدرَ حقيقةٍ ثالثاً (القاعدة 0.6).
 */
export interface DataExportBundle {
  readonly exportedAt: string;
  readonly subject: string;
  readonly sections: Readonly<Record<string, unknown>>;
}

/** أسبابُ تعذُّرِ التنزيلِ — `ACCOUNT_ERASED` دفاعٌ، وشرحُه في المنفذِ. */
export const EXPORT_REFUSALS = {
  userNotFound: "USER_NOT_FOUND",
  accountErased: "ACCOUNT_ERASED",
  invalidActor: "INVALID_ACTOR",
} as const;

export type ExportRefusal = (typeof EXPORT_REFUSALS)[keyof typeof EXPORT_REFUSALS];

const EXPORT_REFUSAL_SET: ReadonlySet<string> = new Set(Object.values(EXPORT_REFUSALS));

export function isExportRefusal(value: unknown): value is ExportRefusal {
  return typeof value === "string" && EXPORT_REFUSAL_SET.has(value);
}

/**
 * اسمُ الملفِّ الذي يُنزَّلُ. **بلا اسمٍ ولا رقمِ هاتفٍ فيه**: اسمُ الملفِّ
 * يظهرُ في مجلَّدِ التنزيلاتِ وفي الإشعارِ وقد يُرى على شاشةٍ مُشارَكةٍ، ووضعُ
 * الهُويّةِ فيه تسريبٌ خارجَ الملفِّ المحميِّ نفسِه.
 */
export function dataExportFileName(exportedAt: string): string {
  const stamp = exportedAt.slice(0, 10).replaceAll("-", "");
  return `wasla-move-my-data-${stamp}.json`;
}
