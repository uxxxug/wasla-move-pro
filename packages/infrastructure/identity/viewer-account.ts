/**
 * الغرض: قراءةُ دورِ صاحبِ الجلسةِ وحجبِه من `users` بمعرّفِ تيليجرام — محوّلٌ
 *   **للقراءةِ وحدَها** لمنفذِ `ViewerAccountReader` (البند `F1-05`).
 * الحالة: منفّذ فعلياً — البند `F1-05`.
 * ينتمي إلى: infrastructure/identity
 * يُتوقع أن يستخدمه لاحقاً: `apps/gateway/src/index.ts` عبر حقنِ التبعياتِ فقط.
 * ملاحظات مستقبلية: ربطُ المستخدمِ وإنشاؤه عندَ أوّلِ جلسةٍ (القسم 9.8 خطوة 4) **ليس
 *   ههنا بقرارِ مالكِ المنتجِ في `F1-05`**: بندٌ لاحقٌ يقرّر مدينتَه ودورَه
 *   الافتراضيَّ. والتسجيلُ الفعليُّ اليومَ يقع في `directories.ts` عبرَ البوت.
 *
 * لماذا لا يكتب هذا المحوّلُ شيئاً؟ لأنّ عبارةَ `select` وحدَها في هذا الملفِّ
 * تجعل «لا حالةَ أعمالٍ تُنشأ من التطبيقِ المصغَّر» (ADR 0035 §2) **مفروضاً
 * بالكودِ لا موصوفاً في وثيقة**.
 */

import type {
  ViewerAccount,
  ViewerAccountReader,
  ViewerIdentity,
  ViewerLookupFailure,
  ViewerRole,
} from "../../application/identity/ports.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

export interface AccountRow {
  readonly role: string;
  readonly is_blocked: boolean;
  readonly language_code: string;
  /** `WR-60`: أعمدةُ الهويّةِ — اختياريّةٌ كي يبقى صفٌّ بلا هويّةٍ (بدائلُ اختبار) مقروءًا. */
  readonly user_id?: string | null;
  readonly wasla_code?: string | null;
  readonly has_rider_profile?: boolean | null;
  readonly has_verified_driver_profile?: boolean | null;
}

/**
 * `WR-60` (ADR 0322): عبارةُ الحسابِ الوحيدةُ — `select` وحدَها. انضمامُ `wasla_identities`
 * بمفتاحِه الأساسيِّ، والقدرتانِ بـ`exists` على `riders.user_id` و`drivers.user_id` الفريدَين؛
 * فلا مسحَ ولا كتابة. مُصدَّرةٌ ليقرأَها اختبارُ التكاملِ ولا تُنسخ.
 */
export const VIEWER_ACCOUNT_SQL = `select u.role::text as role, u.is_blocked, u.language_code,
       u.id::text as user_id, wi.wasla_code,
       exists (select 1 from riders r where r.user_id = u.id) as has_rider_profile,
       exists (select 1 from drivers d where d.user_id = u.id and d.verification_status = 'verified') as has_verified_driver_profile
  from users u
  left join wasla_identities wi on wi.user_id = u.id
 where u.telegram_id = $1`;

/** قيمُ نوعِ `user_role` في القاعدة — مصدرُها المخطَّطُ لا اجتهادُ العميل. */
const KNOWN_ROLES: readonly ViewerRole[] = ["rider", "driver", "support", "admin"];

function readRole(value: string): ViewerRole | null {
  return KNOWN_ROLES.find((role) => role === value) ?? null;
}

function lookupFailed(reason: ViewerLookupFailure["reason"]): ViewerLookupFailure {
  return { code: "VIEWER_LOOKUP_FAILED", reason };
}

/**
 * `users.telegram_id` عمودُ `bigint`، ومعرّفُ الجلسةِ نصٌّ. فالنصُّ غيرُ الرقميِّ
 * **لا يُرسَل إلى القاعدةِ أصلاً**: لا صفَّ يمكن أن يطابقه، وإرسالُه يورِّث خطأَ
 * تحويلٍ يُقرأ خطأَ خادمٍ لا «لا صفَّ».
 */
export function asTelegramId(value: string): string | null {
  return /^[0-9]{1,19}$/.test(value) ? value : null;
}

/**
 * صفٌّ إلى حسابٍ — **المصدرُ الوحيدُ** لهذا التحويلِ: يستعملُه هذا المحوّلُ وقراءةُ الإقلاعِ
 * المُدمَجةُ (`session-bootstrap-snapshot.ts`) فلا يتباعدُ حكمُ الدورِ المجهولِ بينهما.
 */
export function accountFromRow(
  row: AccountRow | undefined,
): Result<ViewerAccount | null, ViewerLookupFailure> {
  if (row === undefined) return ok(null);

  const role = readRole(row.role);
  if (role === null) {
    // دورٌ في القاعدةِ لا يعرفه الكودُ: يُعلَن خطأً ولا يُخشَّن إلى `rider`.
    // الترقيةُ الخاطئةُ والتخفيضُ الخاطئُ كلاهما خطر، والصمتُ أخطرُ منهما.
    return err(lookupFailed("UNSUPPORTED_ROLE"));
  }

  const identity = identityFromRow(row);
  return ok({
    role,
    isBlocked: row.is_blocked === true,
    languageCode: row.language_code,
    ...(identity === null ? {} : { identity }),
  });
}

/** `WR-60`: الهويّةُ من الصفِّ، أو `null` إن لم يحملْ معرّفَ المستخدم. */
function identityFromRow(row: AccountRow): ViewerIdentity | null {
  if (typeof row.user_id !== "string" || row.user_id.length === 0) return null;
  return {
    userId: row.user_id,
    waslaCode: typeof row.wasla_code === "string" ? row.wasla_code : null,
    hasRiderProfile: row.has_rider_profile === true,
    hasVerifiedDriverProfile: row.has_verified_driver_profile === true,
  };
}

export function createViewerAccountReader(sql: Sql): ViewerAccountReader {
  return {
    findByTelegramUserId: async (
      telegramUserId: string,
    ): Promise<Result<ViewerAccount | null, ViewerLookupFailure>> => {
      const telegramId = asTelegramId(telegramUserId);
      if (telegramId === null) return ok(null);

      let rows: AccountRow[];
      try {
        rows = await sql.unsafe<AccountRow[]>(VIEWER_ACCOUNT_SQL, [telegramId]);
      } catch {
        // لا يُمرَّر نصُّ خطأِ القاعدةِ ولا المعرّفُ إلى الأعلى: سببٌ مصنَّفٌ وحدَه.
        return err(lookupFailed("READER_ERROR"));
      }

      return accountFromRow(rows[0]);
    },
  };
}
