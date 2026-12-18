/**
 * الغرض: **مصدرُ الحقيقةِ الوحيدُ لسياسةِ الاستبقاءِ** — تصنيفُ كلِّ جدولٍ في
 *   المخطّطِ، ومُدَدُ `DEC-15` المعتمدةُ. البند `F7-06`، العائق `CAP-010`،
 *   `ADR-0075`.
 * الحالة: منفّذ فعلياً — 2026-09-10 · البند `F7-06`.
 * ينتمي إلى: shared/config
 * يُستخدم من: `packages/application/geo/archive-location-partitions.ts`،
 *   `apps/workers/src/container.ts`، والحاجزُ `scripts/check-retention-policy.ts`.
 * ملاحظات مستقبلية: `F12-10` (امتثالُ PDPL) هوَ من يحسمُ مُدَدَ الأصنافِ
 *   الموسومةِ `pending-decision`؛ ولا تُحسَمُ ههنا بيدِ منفِّذٍ.
 *
 * ## لماذا ملفٌّ واحدٌ لا رقمٌ عندَ كلِّ مُستعمِلٍ
 *
 * لأنَّ سياسةَ الاستبقاءِ **إقرارٌ قانونيٌّ يُعلَنُ للجهةِ الرقابيّةِ**، لا ضبطاً
 * تقنيّاً. فرقمانِ مختلفانِ في موضعَينِ يعنيانِ أنَّ ما يُعلَنُ للجهةِ غيرُ ما
 * يفعلُه العاملُ — وذاكَ أسوأُ من ألّا تكونَ سياسةٌ أصلاً، لأنَّ الأوّلَ نقصٌ
 * والثانيَ إقرارٌ كاذبٌ. ولذلكَ الأرقامُ ههنا وحدَها، والحاجزُ يمنعُ جدولاً
 * جديداً من الدخولِ بلا تصنيفٍ.
 *
 * ## ولماذا التصنيفُ قائمةٌ مغلقةٌ تشملُ الجداولَ كلَّها
 *
 * لأنَّ الخطرَ في الاستبقاءِ ليسَ جدولاً صُنِّفَ خطأً — بل جدولاً **لم يُنظَرْ فيه
 * أصلاً** فبقيَ ينمو إلى الأبدِ ولا أحدَ يذكرُ أنّه موجودٌ. فالقائمةُ المغلقةُ
 * تجعلُ إضافةَ جدولٍ جديدٍ **قراراً واعياً** يُسقِطُ CI حتّى يُصنَّفَ صاحبُه.
 * والتصنيفُ لا يعني حذفاً: أكثرُ الأصنافِ ههنا «لا يُحذَفُ».
 */

/**
 * أصنافُ الاستبقاءِ. الصنفُ يُجيبُ سؤالاً واحداً: **هل يجوزُ إخراجُ صفٍّ من هذا
 * الجدولِ من القاعدةِ، ومتى؟**
 */
export const RETENTION_CLASSES = {
  /**
   * سجلٌّ ماليٌّ: **لا يُحذَفُ ولا يُؤرشَفُ خارجاً**. الحدُّ الأدنى ستُّ سنواتٍ
   * مأخوذٌ من متطلّباتِ حفظِ سجلّاتِ الفوترةِ، ومعَه شرطُ الحفظِ داخلَ المملكةِ —
   * فأيُّ تخزينٍ خارجيٍّ لهذه الجداولِ ممنوعٌ حتّى يُحسَمَ `F12-15`/`DEC-01`.
   */
  financialSixYears: "financial-min-6y-in-kingdom",

  /**
   * تاريخُ الموقعِ: ساخنٌ في القاعدةِ مدّةَ `LOCATION_HOT_DAYS`، ثمَّ **يُؤرشَفُ
   * خارجَ القاعدةِ ويُسقَطُ قِسمُه**. وهذا وحدَه ما نفَّذَه `F7-06` — بقرارِ
   * `DEC-15` لا باجتهادِ منفِّذٍ.
   */
  locationHotThenArchive: "location-hot-then-archive",

  /**
   * سجلُّ التدقيقِ: **بلا حدٍّ حتّى `F12-10`** — بقرارِ `DEC-15` صريحاً. وليسَ
   * إهمالاً: حذفُ سجلِّ تدقيقٍ يُتلِفُ الدليلَ الذي يُثبِتُ الامتثالَ نفسَه،
   * فتأجيلُ حسمِه إلى بندِ الامتثالِ هوَ الموضعُ الصحيحُ لا التسويفُ.
   */
  auditUnboundedUntilCompliance: "audit-unbounded-until-f12-10",

  /**
   * جدولُ حالةٍ أو مرجعٍ: عمرُه عمرُ الكيانِ الذي يصفُه، فلا سياسةَ زمنيّةً له.
   * حذفُ مدينةٍ أو خطّةٍ أو سائقٍ حدَثٌ تجاريٌّ لا وظيفةُ صيانةٍ ليليّةٍ.
   */
  lifecycleBound: "lifecycle-bound-no-timer",

  /**
   * يحكمُ نفسَه بآلةٍ قائمةٍ خارجَ هذا الملفِّ (نسخُ القاعدةِ تُقلَّمُ في مهمّةِ
   * النسخِ نفسِها). مُعلَنٌ ههنا كي لا يُظَنَّ منسيّاً.
   */
  selfGoverned: "self-governed-elsewhere",

  /**
   * **صُنِّفَ ولم يُحسَمْ**: جدولٌ ينمو ولا مدّةَ معتمدةً له. ليسَ إهمالاً بل
   * إقرارٌ مكتوبٌ بأنّه يُنتظِرُ `F12-10`. ولا يجوزُ لمهمّةٍ أن تحذفَ منه شيئاً
   * قبلَ ذلكَ — والحاجزُ يمنعُ.
   */
  pendingDecision: "pending-decision-f12-10",
} as const;

export type RetentionClass = (typeof RETENTION_CLASSES)[keyof typeof RETENTION_CLASSES];

/**
 * `DEC-15` — القرارُ المعتمَدُ من المالكِ بتاريخِ 2026-09-10. الأرقامُ ههنا
 * **قرارٌ مُعلَنٌ**، لا اشتقاقٌ ولا توصيةُ منفِّذٍ.
 */
export const DEC_15 = {
  /** المدّةُ الساخنةُ لتاريخِ الموقعِ في PostgreSQL — يوماً. */
  locationHotDays: 14,
  /** المصيرُ بعدَ الساخنِ: أرشفةٌ خارجَ القاعدةِ (لا إتلافٌ مباشرٌ). */
  locationDisposition: "archive-outside-database",
  /** سجلُّ التدقيقِ: لا مدّةَ — `null` قرارٌ لا سهوٌ. */
  auditLogDays: null,
} as const;

/** المدّةُ الساخنةُ لتاريخِ الموقعِ. لا يُكتَبُ هذا الرقمُ في موضعٍ آخرَ. */
export const LOCATION_HOT_DAYS = DEC_15.locationHotDays;

/**
 * أقصى عددِ صفوفٍ في ملفِّ أرشيفٍ واحدٍ. ليسَ ذوقاً: الملفُّ يُبنى في الذاكرةِ
 * قبلَ رفعِه، ويومٌ واحدٌ عندَ نموذجِ السعةِ المُعلَنِ مئاتُ ملايينِ الصفوفِ.
 * فالتجزئةُ إلى أجزاءٍ هيَ ما يجعلُ المهمّةَ تعملُ في عاملٍ محدودِ الذاكرةِ بدلَ
 * أن تسقطَ بلا سببٍ ظاهرٍ عندَ أوّلِ مدينةٍ مزدحمةٍ.
 */
export const ARCHIVE_PART_ROWS = 50_000;

/**
 * أقصى عددِ أيّامٍ يُعالَجُ في شوطٍ واحدٍ. متأخّرٌ متراكمٌ يُعالَجُ على أيّامٍ لا
 * دفعةً واحدةً تشغلُ القاعدةَ ساعاتٍ.
 */
export const ARCHIVE_MAX_DAYS_PER_RUN = 3;

/**
 * تصنيفُ كلِّ جدولٍ. **قائمةٌ مغلقةٌ**: جدولٌ في هجرةٍ وليسَ ههنا يُسقِطُ الحاجزَ،
 * واسمٌ ههنا بلا جدولٍ يُسقِطُه أيضاً (مُدخلٌ ميّتٌ يُوهِمُ أنَّ شيئاً حُسِمَ).
 */
export const TABLE_RETENTION: Readonly<Record<string, RetentionClass>> = {
  /**
   * `SEC-20`: طلبُ استردادِ حسابٍ بمراجعةٍ إداريّةٍ صريحةٍ — سجلُّ القرارِ
   * (مَن راجعَ · السببُ · الوقتُ) **دليلُ مراجعةٍ** لا أثرَ تشغيلٍ: حذفُهُ
   * يمحو شهادةَ أنَّ ربطَ هويّةٍ خارجيّةٍ بمستخدمٍ داخليٍّ مرَّ بمراجعةٍ بشريّةٍ.
   * ولا مدّةَ محسومةً بعدُ (`pendingDecision`)، و`F12-10` يحكُمُ في أرشفتِهِ.
   */
  account_recovery_requests: RETENTION_CLASSES.pendingDecision,
  /**
   * `SEC-21` · `ADR 0176`: اعتمادُ البابِ الموازي (break-glass) — كلمةُ سرٍّ
   * مُهضَمةٌ وسرُّ TOTP مُشفَّرٌ وعدّاداتُ إقفالٍ. **عمرُهُ عمرُ الحسابِ**: حذفُ
   * المستخدمِ يأخذُهُ بـ`on delete cascade` المُعلَنِ، وتركُهُ بعدَ الحذفِ
   * بابٌ معلّقٌ بلا صاحبٍ. ولا مهمّةَ ليليّةً تُخرِجُهُ: تعطيلُهُ صريحٌ
   * مُدقَّقٌ لا تقادمٌ صامتٌ يُطفِئُ بابَ نجاةٍ بلا أثرٍ.
   */
  admin_break_glass_credentials: RETENTION_CLASSES.lifecycleBound,
  admin_login_codes: RETENTION_CLASSES.pendingDecision,
  /**
   * `F7-08` · `CAP-011`: لقطةُ عدَّاداتِ لوحةِ الإدارةِ — **صفٌّ واحدٌ لكلِّ
   * مدينةٍ ونافذةٍ يُحدَّثُ في موضعِه**، فالجدولُ **لا ينمو** ولا مدّةَ زمنيّةً
   * له تُحسَمُ. وعمرُ الصفِّ عمرُ مدينتِه حرفاً: `on delete cascade` على
   * `city_id` يُسقِطُه معَها، ولا مهمّةَ صيانةٍ تحذفُ منه شيئاً.
   *
   * وليسَ هذا تصنيفاً متسامحاً: الجدولُ **مُشتَقٌّ بالكامِلِ** ولا بيانةَ إنسانٍ
   * فيه — لا اسمَ ولا هاتفَ ولا معرِّفَ مستخدمٍ — فحذفُ صفٍّ منه لا يمحو دليلاً
   * ولا يُخفي أثراً، ويُعادُ بناؤه كلُّه من الجداولِ الأصليّةِ بشوطٍ واحدٍ.
   * ولذلكَ **لا يدخلُ في محوِ البيانةِ الشخصيّةِ** أصلاً.
   */
  admin_metric_snapshots: RETENTION_CLASSES.lifecycleBound,
  admin_sessions: RETENTION_CLASSES.pendingDecision,
  /**
   * `F12-09`: طلبُ تزويدِ الهيئةِ بالبياناتِ — سجلُّ طلبٍ مُسجَّلٌ بموعدِهِ
   * وحالتِهِ وحزمتِه. ينمو معَ الطلباتِ ولا مدّةَ محسومةً له بعدُ (`pendingDecision`)،
   * و`F12-10` يَحكُمُ في أرشفتِهِ.
   */
  authority_data_requests: RETENTION_CLASSES.pendingDecision,
  agent_decisions: RETENTION_CLASSES.pendingDecision,
  agent_outcomes: RETENTION_CLASSES.pendingDecision,
  attendance_log: RETENTION_CLASSES.pendingDecision,
  audit_log: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  /**
   * `WR-90`: نافذةُ توفّرٍ إعلانٌ قابلٌ للإلغاءِ لموردٍ — عمرُها عمرُ الموردِ
   * الذي تصفُه، ولا معنى لبقائها بعدَه. فلا مؤقِّتَ يحذفُ منها.
   */
  booking_availability_windows: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-90`: الحجزُ سجلُّ التزامٍ على فترةٍ — يبقى ما دامَ موردُه قائمًا لأنّ
   * حذفَه يُفرِغُ سجلَّ ما وقعَ فعلًا. والتنظيفُ قرارُ دورةِ حياةٍ لا مؤقِّت.
   */
  bookings: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-90` الشريحة 2: قائمةُ أسبابِ التدخّلِ الإداريِّ — بياناتٌ مرجعيّةٌ تعيشُ
   * ما عاشَ المنتج، ولا بيانةَ شخصٍ فيها.
   */
  booking_rating_admin_reasons: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-90` الشريحة 2: سجلُّ تدقيقِ التقييمِ للإلحاقِ فقط (مشغِّلٌ يرفضُ التعديلَ
   * والحذف) — كسائرِ سجلّاتِ التدقيقِ حتّى يحكمَ `F12-10`.
   */
  booking_rating_audit: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  /**
   * `WR-90` الشريحة 2: التقييمُ يحملُ تعليقًا يكتبُه المستخدمُ فهو بيانةٌ شخصيّةٌ
   * محتمَلة؛ ولا مدّةَ محسومةً بعدُ، فيُعلَّقُ على قرارِ `F12-10` لا يُخترَع.
   */
  booking_ratings: RETENTION_CLASSES.pendingDecision,
  /**
   * `WR-89`: كتالوجُ المجالاتِ والأنواعِ لكلِّ مدينة — بياناتٌ مرجعيّةٌ تعيشُ ما عاشَ
   * المنتج، ولا بيانةَ شخصٍ فيها.
   */
  service_domains: RETENTION_CLASSES.lifecycleBound,
  service_kinds: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-89`: العرضُ موردُ حجزٍ تشيرُ إليه الحجوزاتُ بمفتاحٍ أجنبيّ؛ يبقى ما بقيَت،
   * ونهايتُه حالةُ `archived` لا حذف. التنظيفُ قرارُ دورةِ حياةٍ لا مؤقِّت.
   */
  service_offerings: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-91`: فئاتُ المزوّدين والخطط — مرجعيّةٌ تعيشُ ما عاشَ المنتج؛ والخطّةُ تنتهي `retired` لا حذفًا.
   */
  provider_types: RETENTION_CLASSES.lifecycleBound,
  provider_subscription_plans: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-91`: الاشتراكُ ونتائجُ دفعِه ونيّاتُ قيدِه في دفترِ `move_pro` أثرٌ ماليٌّ لعقدٍ —
   * ستُّ سنينَ بحدٍّ أدنى كـ`subscriptions`؛ والعدّادُ أساسُ الفوترةِ والنزاعِ فيتبعُها.
   */
  provider_subscriptions: RETENTION_CLASSES.financialSixYears,
  provider_subscription_usage: RETENTION_CLASSES.financialSixYears,
  provider_subscription_payment_results: RETENTION_CLASSES.financialSixYears,
  provider_subscription_ledger_intents: RETENTION_CLASSES.financialSixYears,
  /**
   * `WR-91`: سجلُّ الإلحاقِ لتغييراتِ الخططِ والاشتراكات — تدقيقٌ بلا حدٍّ حتّى قرارِ `F12-10`.
   */
  provider_subscription_events: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  /**
   * `WR-89`/`WR-90` (`20261215150100`): صفّا الربطِ بالحساب — يعيشانِ ما عاشَ الحسابُ
   * والعرضُ أو الحجز، ويُحذَفانِ بالمحوِ (`erase_my_account`) أو بحذفِ ما يربطانِه
   * (`on delete cascade`). لا مؤقِّتَ يحذفُ منهما.
   */
  move_offering_providers: RETENTION_CLASSES.lifecycleBound,
  move_booking_customers: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-96` (`20261220120000`): المواردُ التشغيليّةُ وربطُها وإشغالُها. الموردُ يُتقاعَدُ ولا
   * يُحذَف (الإشغالاتُ التاريخيّةُ تشيرُ إليه)، والإشغالُ يزولُ بإلغاءِ حجزِه أو إكمالِه،
   * وصفُّ الملكيّةِ يُحذَفُ بالمحو. لا مؤقِّتَ يحذفُ منها.
   */
  move_resources: RETENTION_CLASSES.lifecycleBound,
  move_resource_owners: RETENTION_CLASSES.lifecycleBound,
  move_offering_resources: RETENTION_CLASSES.lifecycleBound,
  move_resource_claims: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-87` (`20261226100000`): مرآةُ ربطِ CORE تعيشُ ما عاشَ الحسابُ وتُحذَفُ بالمحو؛ وسجلُّها
   * الإلحاقيُّ تدقيقٌ بلا إنسانٍ كـ`booking_rating_audit`، لا مؤقِّتَ يحذفُ منه.
   */
  move_core_account_links: RETENTION_CLASSES.lifecycleBound,
  move_core_account_link_events: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  /**
   * `WR-87` (`20261227100000`): طلبُ المحوِ عندَ CORE وسجلُّ انتقالاتِه. **المدّةُ لا تُحسَمُ ههنا**
   * (`DIRECTIVE §12`): الطلبُ `pending-decision` حتى يقرّرَ المالكُ متى يُحذَفُ المكتملُ، والسجلُّ تدقيقٌ
   * بلا إنسانٍ كأخيه.
   */
  move_core_erasure_requests: RETENTION_CLASSES.pendingDecision,
  move_core_erasure_events: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  /**
   * `F12-08`: سجلُّ حوادثِ اختراقِ البياناتِ الشخصيّةِ — المادةُ ٢٤ من اللائحةِ
   * التنفيذيّةِ لـPDPL تُلزِمُ بالاحتفاظِ بنسخِ البلاغاتِ والإجراءاتِ
   * التصحيحيّةِ والأدلّةِ. ولا مدّةَ محسومةً بعدُ (`pendingDecision`)،
   * و`F12-10` يَحكُمُ في أرشفتِهِ.
   */
  breach_incidents: RETENTION_CLASSES.pendingDecision,
  broadcast_campaigns: RETENTION_CLASSES.pendingDecision,
  broadcast_recipients: RETENTION_CLASSES.pendingDecision,
  cities: RETENTION_CLASSES.lifecycleBound,
  /**
   * `F12-10`: سجلُّ أنشطةِ معالجةِ البياناتِ الشخصيّةِ — المادةُ ٣١ من PDPL
   * تُلزِمُ بالاحتفاظِ بسجلّاتِ أنشطةِ المعالجةِ. ولا مدّةَ محسومةً بعدُ
   * (`pendingDecision`)، وحين يُحسَمُ النقلُ خارجَ المملكةِ يُحدَّدُ.
   */
  pdpl_processing_activities: RETENTION_CLASSES.pendingDecision,
  /**
   * `F12-10`: طلباتُ أصحابِ البياناتِ — المادةُ ٤ من PDPL.
   */
  pdpl_data_subject_requests: RETENTION_CLASSES.pendingDecision,
  /**
   * `F12-10`: تقييماتُ أثرِ المعالجةِ — المادةُ ٢٢ من PDPL.
   */
  pdpl_dpia_assessments: RETENTION_CLASSES.pendingDecision,
  /**
   * `F12-10`: سجلُّ النقلِ خارجَ المملكةِ — المادةُ ٢٩ من PDPL.
   */
  pdpl_cross_border_transfers: RETENTION_CLASSES.pendingDecision,
  /**
   * `F2-03`: حدُّ منطقةِ الخدمةِ بيانةُ **مرجعٍ** يملكُها المشغِّلُ لا أثرُ
   * مستخدمٍ — عمرُها عمرُ المدينةِ. ولا مهمّةَ تحذفُ منها صفّاً: الإصدارُ
   * القديمُ هوَ ما يُفسَّرُ به قبولٌ مضى، وحذفُه يمحو تفسيرَ قرارٍ اتُّخِذَ.
   * والإيقافُ يكونُ بـ`is_active = false` لا بحذفٍ (سجلٌّ إضافيٌّ لا ماحٍ).
   */
  city_service_areas: RETENTION_CLASSES.lifecycleBound,
  /**
   * `W-5`: صندوقُ واردِ أحداثِ CORE — سجلُّ ما استُهلِكَ، وهوَ **دليلُ منعِ
   * التكرارِ نفسُه**: حذفُ صفٍّ منه يجعلُ إعادةَ تسليمٍ قديمةً تُطبَّقُ ثانيةً.
   * فلا مدّةَ له قبلَ `F12-10`.
   */
  core_event_inbox: RETENTION_CLASSES.pendingDecision,
  db_backups: RETENTION_CLASSES.selfGoverned,
  driver_availability: RETENTION_CLASSES.lifecycleBound,
  driver_capabilities: RETENTION_CLASSES.lifecycleBound,
  /**
   * `F3-01`: وثائقُ السائقِ — صفُّها **حكمُ أهليّةٍ قائمٌ** لا أثرُ حدثٍ: بحالتِه
   * يُحجَبُ السائقُ أو يُفتَحُ له صفُّ العرضِ اليومَ. فلا مؤقِّتَ يحذفُ منه: حذفُ
   * صفٍّ منتهيَ الصلاحيّةِ **يفتحُ الحجبَ** بدلَ أن يُبقِيَه — أي يُقلِبُ الحكمَ
   * إلى نقيضِه بصمتٍ. والانتهاءُ يُقاسُ بـ`expires_at` لا بالحذفِ (`ADR 0115`).
   * ومسارُ الإخراجِ الشرعيُّ واحدٌ: محوُ حسابِ صاحبِه (`erasure-policy.ts`)،
   * ومعَه يُحذَفُ الجسمُ من المخزنِ لا الصفُّ وحدَه.
   */
  /**
   * `PD-042` · `ADR 0256`: منحُ مراجِعِ الوثائق — عمرُه عمرُ الحساب (`on delete cascade`)،
   * والسحبُ ختمٌ مدقَّقٌ لا تقادمٌ صامت.
   */
  driver_document_reviewers: RETENTION_CLASSES.lifecycleBound,
  driver_documents: RETENTION_CLASSES.lifecycleBound,
  driver_location_history: RETENTION_CLASSES.locationHotThenArchive,
  /**
   * `F2-03`: دليلُ المعالمِ بيانةُ **مرجعٍ** مملوكةٌ للمستودعِ ومصادرُها مكتوبةٌ
   * في الهجرةِ — لا صفَّ فيها لمستخدمٍ ولا أثرَ مهمّةٍ، فلا مؤقِّتَ يحذفُ منها.
   * والمعلَمُ الذي يُغلَقُ يُوقَفُ بـ`is_active = false`: نقطةٌ قَبِلَتها القاعدةُ
   * أمسِ بوصفِ «قربَ كذا» لا يُترَكُ وصفُها بلا مرجعٍ يُقرأُ.
   */
  destination_landmarks: RETENTION_CLASSES.lifecycleBound,
  drivers: RETENTION_CLASSES.lifecycleBound,
  // PD-001/ADR 0157: عضويّةُ قروبِ غيرِ المشتركينَ تُقَيَّدُ بدورةِ حياةِ الحسابِ
  // نفسِها — فالقرارُ الحاكمُ لدخولِ السوقِ لا يُدَّعى لهُمومُ الطلباتِ العابرةِ.
  /**
   * ADR 0243: أوّلُ تقديرِ وصولٍ لكلِّ (طلب، ساق) — يتبعُ الطلبَ (`on delete cascade`)، ونافذةُ
   * القياسِ نفسُها 30 يوماً؛ فلا مؤقّتَ حذفٍ مستقلٌّ قبلَ قرارِ الاستبقاءِ العامِّ للطلبات.
   */
  escalation_card_closures: RETENTION_CLASSES.lifecycleBound,
  eta_observations: RETENTION_CLASSES.lifecycleBound,
  group_memberships: RETENTION_CLASSES.lifecycleBound,
  job_heartbeats: RETENTION_CLASSES.pendingDecision,
  ledger_entries: RETENTION_CLASSES.financialSixYears,
  /**
   * `WR-45`: دفترُ عمولاتِ الإحالاتِ — **سجلٌّ ماليٌّ لا يُحذَفُ ولا يُؤرشَفُ
   * خارجاً**: كلُّ تغييرِ رصيدٍ قيدٌ فيه، فحذفُهُ يمحو أثرَ قرارٍ ماليٍّ. والصرفُ
   * النقديُّ خارجَ المنصةِ (لا بوّابةَ دفعٍ) يجعلُ الدفترَ هوَ الإثباتَ الوحيدَ
   * لاستحقاقِ المسوّقِ — الحدُّ الأدنى ستُّ سنواتٍ داخلَ المملكةِ كإخوانِهِ
   * الماليّينَ.
   */
  commission_ledger: RETENTION_CLASSES.financialSixYears,
  /**
   * `WR-45`: قيودُ صرفِ العمولاتِ — **مرافقةُ الدفترِ الماليِّ**: إيصالُ قرارٍ
   * إداريٍّ بالصرفِ، فحذفُهُ يُفصلُ الدفترَ عن مصيرِهِ المُعلَن.
   */
  commission_payouts: RETENTION_CLASSES.financialSixYears,
  location_archive_manifest: RETENTION_CLASSES.lifecycleBound,
  /** `W-5`: صندوقُ صادرِ أحداثِ MOVE — كصندوقِ الإشعاراتِ: ينمو ولا مدّةَ محسومةً. */
  move_event_outbox: RETENTION_CLASSES.pendingDecision,
  notification_kind_policy: RETENTION_CLASSES.lifecycleBound,
  notification_outbox: RETENTION_CLASSES.pendingDecision,
  /**
   * `W-4`: المهمّةُ التشغيليّةُ — عمرُها عمرُ التنفيذِ الذي تصفُه، وحذفُها حدَثٌ
   * تجاريٌّ (أو أثرٌ لحذفِ التنفيذِ في CORE) لا وظيفةُ صيانةٍ ليليّةٍ.
   */
  operational_jobs: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-04`: محادثةُ الطلبِ وموضعُ قراءتِها — تُحجَبُ عن الطرفينِ بعدَ سبعةِ أيّامٍ
   * من انتهاءِ الطلبِ (`order_chat_read_window`)، ومدّةُ بقاءِ الصفِّ نفسِه لم تُحسَمْ.
   */
  order_message_reads: RETENTION_CLASSES.pendingDecision,
  /**
   * `WR-34` (ADR 0305): مرفقاتُ المحادثةِ (صورٌ وتسجيلات) — يحكمُها عاملُ
   * `sweep-chat-media`: يُحذَفُ الملفُّ بعدَ سبعةِ أيّامٍ من انتهاءِ الطلبِ أو
   * ثلاثينَ يوماً من رفعِه، والمعلَّقُ بعدَ ربعِ ساعة. والصفُّ يبقى أثراً بلا ملفّ.
   * `WR-40` (ADR 0307): بايتاتُ الدلوِّ نفسِها خارجَ النسخِ الاحتياطيّةِ
   * (المحلّيّةِ والخارجيّةِ) — الحذفُ نهائيٌّ لا عودةَ منه من الأرشيف، وأسبقيّةُ
   * المحوِ الفوريِّ (ADR 0306) على هذا الاستبقاءِ موثّقةٌ في `erasure-policy.ts`.
   */
  /**
   * `WR-52` (ADR 0314) — سجلُّ المكالمةِ الصوتيّةِ بينَ طرفَي الطلب: حالةٌ وتوقيتاتٌ بلا صوت.
   * يتبعُ الطلبَ (`on delete cascade`) وسطرُه في المحادثةِ رسالةٌ كأخواتِها — `pendingDecision` كـ`order_messages`.
   */
  order_calls: RETENTION_CLASSES.pendingDecision,
  /**
   * `WR-55` (ADR 0317) — المحادثةُ المباشرةُ بينَ الراكبِ والسائقِ المفضّل: علاقةٌ ورسائلُها ومكالماتُها.
   * عُمرُها قرارُ مالكٍ كمحادثةِ الطلب (`order_messages`) — `pendingDecision` حتّى يُحسَم.
   */
  direct_threads: RETENTION_CLASSES.pendingDecision,
  direct_messages: RETENTION_CLASSES.pendingDecision,
  direct_calls: RETENTION_CLASSES.pendingDecision,
  /**
   * `WR-73` (ADR 0335) — وسائطُ المحادثةِ المباشرة: 30 يومًا من وقتِ الرفعِ ثابتةً (`expires_at`
   * مقيَّدٌ بقيدٍ في القاعدة)، تكنسُها `sweep-direct-chat-media`. القرارُ للوسائطِ وحدَها: النصُّ
   * والمكالماتُ أعلاه تبقى `pendingDecision`.
   */
  direct_chat_attachments: RETENTION_CLASSES.selfGoverned,
  order_chat_attachments: RETENTION_CLASSES.selfGoverned,
  order_messages: RETENTION_CLASSES.pendingDecision,
  order_offers: RETENTION_CLASSES.pendingDecision,
  /**
   * `LOAD-01 Recovery` — إيصالاتُ لوحِ العروضِ: دليلُ وصولِ عرضٍ إلى سائقٍ عبرَ
   * اللوحِ (إقرارُ العميلِ بعدَ تطبيقِ اللقطةِ). عمرُهُ عمرُ دليلِ التسليمِ
   * نفسِهِ ولا مدّةً محسومةً بعدُ — `pendingDecision` كأختِهِ `order_offers`
   * و`notification_outbox` (يحكمُ `F12-10` في أرشفتِهِ).
   */
  driver_offers_board_receipts: RETENTION_CLASSES.pendingDecision,
  /** ADR 0287 — إيصالاتُ أحداثِ الرحلةِ في Mini App: عمرُ دليلِ التسليمِ كأختِها. */
  rider_trip_event_receipts: RETENTION_CLASSES.pendingDecision,
  orders: RETENTION_CLASSES.lifecycleBound,
  payment_transactions: RETENTION_CLASSES.financialSixYears,
  platform_settings: RETENTION_CLASSES.lifecycleBound,
  /** WR-84 — محاولةُ استردادٍ عندَ المزوّد: سجلٌّ ماليٌّ يتبعُ `payment_transactions`. */
  provider_refunds: RETENTION_CLASSES.financialSixYears,
  queue_backpressure_events: RETENTION_CLASSES.pendingDecision,
  ratings: RETENTION_CLASSES.lifecycleBound,
  riders: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-45`: كياناتُ الإحالةِ (المسوّقونَ والكودانُ والحملاتُ والإسنادُ
   * والتقدّمُ) — **عمرُها عمرُ صاحبِها**: صفٌّ وصفةٌ لكيانٍ قائمٍ (مسوّقٍ أو
   * مستخدمٍ)، فحذفُ المستخدمِ يُسقِطُ إسنادَهُ بـ`on delete cascade`، ولا
   * مهمّةَ ليليّةً تُخرِجُ صفاً من وصفةِ كيانٍ.
   */
  referral_marketers: RETENTION_CLASSES.lifecycleBound,
  referral_codes: RETENTION_CLASSES.lifecycleBound,
  referral_campaigns: RETENTION_CLASSES.lifecycleBound,
  referral_attributions: RETENTION_CLASSES.lifecycleBound,
  referral_progress: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-48`: علاقةُ استقطابِ المسوّقِ (صاحبُ الدعوةِ ← المستقطَبُ) — صفةُ كيانٍ
   * قائمٍ كإسنادِ المستخدمِ، والتصحيحُ الإداريُّ يوسِمُ ولا يحذف.
   */
  referral_marketer_recruitments: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-45`: أحداثُ الإحالةِ التحليليّةُ (الزياراتُ وأحداثُ الطلباتِ
   * والاشتراكاتِ) — **تنمو ولا مدّةَ معتمدةً لها بعدُ**: هيَ دليلُ التأهيلِ
   * لا وصفةَ كيانٍ، فالحذفُ الزمنيُّ يُسقِطُ إثباتَ العدِّ — يُصنَّفُ
   * `pendingDecision` حتّى يحكُمَ `F12-10`، ولا تمسُّهُ أيُّ مهمّةٍ قبلَهُ.
   */
  referral_visits: RETENTION_CLASSES.pendingDecision,
  referral_order_events: RETENTION_CLASSES.pendingDecision,
  referral_subscription_events: RETENTION_CLASSES.pendingDecision,
  /**
   * `WR-45`: سجلُّ تدقيقِ منظومةِ الإحالاتِ — كسجلِّ التدقيقِ الأصليِّ:
   * **بلا حدٍّ حتّى `F12-10`**، فحذفُهُ يمحو الدليلَ الذي يُثبِتُ أنَّ كلَّ
   * تغييرِ رصيدٍ مرَّ بقرارٍ موثَّقٍ.
   */
  referral_audit_log: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  safety_incident_deliveries: RETENTION_CLASSES.pendingDecision,
  safety_incidents: RETENTION_CLASSES.pendingDecision,
  subscription_invoices: RETENTION_CLASSES.financialSixYears,
  subscription_notices: RETENTION_CLASSES.pendingDecision,
  subscription_refunds: RETENTION_CLASSES.financialSixYears,
  subscription_wallet_entries: RETENTION_CLASSES.financialSixYears,
  subscription_wallets: RETENTION_CLASSES.financialSixYears,
  subscriptions: RETENTION_CLASSES.financialSixYears,
  /**
   * `WR-50` (ADR 0312): محادثةُ الدعمِ المباشرةُ — كالتذاكرِ ورسائلِها:
   * `pendingDecision` حتّى يحكُمَ `F12-10`، ولا تمسُّها أيُّ مهمّةٍ قبلَه.
   */
  support_conversation_messages: RETENTION_CLASSES.pendingDecision,
  support_conversations: RETENTION_CLASSES.pendingDecision,
  support_staff_focus: RETENTION_CLASSES.pendingDecision,
  support_tickets: RETENTION_CLASSES.pendingDecision,
  ticket_messages: RETENTION_CLASSES.pendingDecision,
  telegram_update_jobs: RETENTION_CLASSES.pendingDecision,
  telegram_update_receipts: RETENTION_CLASSES.pendingDecision,
  tracking_sessions: RETENTION_CLASSES.pendingDecision,
  trip_tracking_tokens: RETENTION_CLASSES.pendingDecision,
  unsubscribed_claims: RETENTION_CLASSES.pendingDecision,
  unsubscribed_negotiations: RETENTION_CLASSES.pendingDecision,
  /**
   * `F2-01`: سجلُّ الموافقاتِ. **سجلُّ تدقيقٍ بالمعنى الحرفيِّ لا جدولُ حالةٍ**،
   * ولذا لم يُصنَّفْ `lifecycleBound` معَ أنَّه يشيرُ إلى `users`: قيمتُه أنَّه
   * يُثبِتُ **ما كانَ** — أنَّ هذا المستخدمَ وافقَ على هذا الإصدارِ في هذه
   * اللحظةِ — وحذفُه بانتهاءِ دورةِ حياةِ شيءٍ يُتلِفُ عينَ الدليلِ الذي
   * يُطلَبُ في النزاعِ. ولا `pendingDecision` أيضاً: تلكَ تقولُ «ينمو ولا مدّةَ
   * معتمدةً»، وههنا **المدّةُ محسومةٌ مبدئيّاً بأنَّها لا تُحَدُّ**، والباقي
   * للبندِ `F12-10` أن يقولَ هل يُؤرشَفُ وكيفَ. وحذفُ الحسابِ (القسم 9.12) حينَ
   * يُنفَّذُ يُحسَمُ فيه هناكَ: أنَّ المستخدمَ يُحذَفُ لا يعني أنَّ إثباتَ موافقتِه
   * يُمحى، وذاكَ تعارضٌ حقيقيٌّ لا يُفصَلُ فيه من ملفِّ استبقاءٍ.
   */
  /**
   * `F2-02`: مكانٌ حفظَه المستخدمُ بنفسِه — عمرُه عمرُ حسابِه لا مدّةٌ زمنيّةٌ.
   * ولا مهمّةَ تحذفُ منه صفّاً: من حفظَ منزلَه لا يتوقّعُ أن يذوبَ بعدَ شهورٍ،
   * وحذفُه يُعيدُ عليه كتابةَ ما كتبَ. وأمّا حذفُ الحسابِ (القسم 9.12) فيأخذُه
   * معَه بـ`on delete cascade` المُعلَنِ في الهجرةِ نفسِها.
   */
  /**
   * `ADR 0113`: فِلفِلُ التجزئةِ. صفٌّ واحدٌ **أبديٌّ بالضرورةِ**: إخراجُه
   * يُبطِلُ كلَّ أثرِ حظرٍ مكتوبٍ بلا رجعةٍ، فهوَ عمرُ المنصّةِ لا عمرُ مدّةٍ.
   */
  identity_hash_pepper: RETENTION_CLASSES.lifecycleBound,

  /**
   * `ADR 0113`: أثرُ الهُويّةِ بعدَ التجهيلِ. **لا مهمّةَ ليليّةٌ تُخرِجُه**:
   * الأثرُ الذي يُمحى بعدَ مدّةٍ هوَ عفوٌ مؤقَّتٌ عن محتالٍ يكفيه أن ينتظرَ.
   * وليسَ صنفُه `audit-unbounded` لأنَّه ليسَ دليلَ امتثالٍ بل حاجزَ سلامةٍ
   * حيٌّ يُقرأُ في كلِّ تسجيلٍ — وعمرُه عمرُ الحاجزِ.
   */
  identity_marks: RETENTION_CLASSES.lifecycleBound,

  /** `WR-64` (ADR 0326): شبكةُ الثقة — تعيشُ بعمرِ الحسابِ وتُمحى أو تُجهَّلُ في `erase_my_account`. */
  network_relationships: RETENTION_CLASSES.lifecycleBound,
  circles: RETENTION_CLASSES.lifecycleBound,
  circle_members: RETENTION_CLASSES.lifecycleBound,
  network_endorsements: RETENTION_CLASSES.lifecycleBound,
  circle_consent_log: RETENTION_CLASSES.lifecycleBound,
  /** `WR-66` (ADR 0328): رحلاتُ الدائرةِ المتكرّرة — تعيشُ بعمرِ الحسابِ وتُمحى في `erase_my_account`. */
  managed_dependents: RETENTION_CLASSES.lifecycleBound,
  mobility_routines: RETENTION_CLASSES.lifecycleBound,
  mobility_routine_passengers: RETENTION_CLASSES.lifecycleBound,
  mobility_routine_days: RETENTION_CLASSES.lifecycleBound,
  trip_status_viewers: RETENTION_CLASSES.lifecycleBound,
  saved_places: RETENTION_CLASSES.lifecycleBound,
  user_consents: RETENTION_CLASSES.auditUnboundedUntilCompliance,
  user_notifications: RETENTION_CLASSES.pendingDecision,
  users: RETENTION_CLASSES.lifecycleBound,
  /** `WR-60` (ADR 0322): معرّفُ وصلةَ العامُّ — يعيشُ بعمرِ الحسابِ ويُمحى في `erase_my_account`. */
  wasla_identities: RETENTION_CLASSES.lifecycleBound,
  /**
   * `WR-60` (ADR 0322): تجزئاتُ المعرّفاتِ المحذوفةِ وحدَها — تبقى ما بقيَ احتمالُ أن يُولَّدَ الرمزُ
   * نفسُه، أي ما بقيَت المنصّة. لا مؤقِّتَ: إخراجُ صفٍّ منها يُعيدُ رمزًا ممحوًّا إلى التداول.
   */
  wasla_code_tombstones: RETENTION_CLASSES.lifecycleBound,
  webhook_events: RETENTION_CLASSES.pendingDecision,
};

/**
 * الجداولُ التي **يُمنَعُ** إخراجُ صفٍّ منها من القاعدةِ إخراجاً آليّاً. تُقرَأُ
 * من التصنيفِ لا تُكتَبُ يدويّاً، فلا تتباعدُ القائمتانِ.
 */
export function isAutomatedRemovalForbidden(table: string): boolean {
  const cls = TABLE_RETENTION[table];
  return cls !== RETENTION_CLASSES.locationHotThenArchive;
}
