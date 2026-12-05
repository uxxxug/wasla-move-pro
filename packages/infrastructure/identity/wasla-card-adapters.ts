/**
 * الغرض: محوّلاتُ «بطاقةِ هويّتي» و«شبكتي» — مخزنُ البطاقةِ (قراءةٌ بالمفتاحِ الأساسيِّ
 *   وتدويرٌ ذرّيٌّ)، ودليلُ المعاينةِ بعبارةٍ واحدة، ومُزوِّدُ الموقِّعِ من السرِّ (`WR-62` · ADR 0325).
 * الحالة: منفّذ فعلياً — `WR-62` (المرحلة 1A، PR 2).
 * ينتمي إلى: infrastructure/identity
 * يُستخدم من: `apps/gateway/src/index.ts` عبرَ حقنِ التبعيات.
 *
 * ## لماذا عبارةُ المعاينةِ واحدةٌ مُرشِّحةٌ
 *
 * الحجبُ (`is_blocked`) والمحوُ (`erased_at`) والدورُ (`rider`/`driver`) شروطٌ في `where`،
 * لا فحوصٌ بعدَ القراءة: كلُّ رمزٍ يبلغُ القاعدةَ يُنفِّذُ هذه العبارةَ وحدَها، فلا يختلفُ عددُ
 * الاستعلاماتِ ولا شكلُها بينَ «غيرُ موجودٍ» و«محجوبٍ» (`No Block Oracle`). والفهرسُ الفريدُ
 * `wasla_identities_code_unique` قائمٌ منذُ `20261129120000`، فلا هجرةَ للقراءة.
 */

import type {
  NetworkContactCandidate,
  NetworkContactDirectory,
  NetworkContactDirectoryFailure,
  WaslaCardRecord,
  WaslaCardStore,
  WaslaCardStoreFailure,
  WaslaQrSignedClaims,
  WaslaQrSigner,
} from "../../application/identity/ports.ts";
import { parseWaslaQrToken } from "../../domain/identity/qr-token.ts";
import {
  readWaslaQrSigningSecret,
  type WaslaQrSigningSecret,
} from "../../shared/config/wasla-qr-secret.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";
import { signWaslaQrToken, verifyWaslaQrToken } from "./wasla-qr-token.ts";

interface CardRow {
  readonly wasla_code: string;
  readonly qr_token_version: number;
  readonly qr_rotated_at: Date | string | null;
}

/** قراءةٌ واحدةٌ بالمفتاحِ الأساسيِّ `user_id` — مُصدَّرةٌ ليقرأَها اختبارُ التكامل. */
export const WASLA_CARD_SQL = `select wasla_code, qr_token_version, qr_rotated_at
  from wasla_identities
 where user_id = $1::uuid`;

/** نداءٌ ذرّيٌّ واحدٌ (`UPDATE … RETURNING` داخلَ الدالّة). */
export const WASLA_CARD_ROTATE_SQL = `select wasla_code, qr_token_version, qr_rotated_at
  from rotate_wasla_qr_token($1::uuid)`;

/**
 * عبارةُ المعاينةِ الواحدة. `WR-64` (ADR 0326): ومَن حظرَ السائلَ (`$2`) يُرشَّحُ في `where` نفسِها
 * فيعودُ «غيرَ موجود» كسائرِ الحالاتِ السبع بلا عبارةٍ زائدة؛ و`$2` الفارغُ لا يُرشِّحُ شيئًا. `left join drivers` بشرطِ الدورِ كي لا يُقرأَ صفُّ سائقٍ لراكب،
 * والمدينةُ مدينةُ الحسابِ الحاليّةُ (`users.city_id`) لا مدينةُ الإصدار.
 */
export const NETWORK_CONTACT_SQL = `select wi.qr_token_version, u.full_name, u.role::text as role,
       (d.verification_status = 'verified') as driver_verified,
       c.name_ar as city_name_ar, c.name_en as city_name_en
  from wasla_identities wi
  join users u on u.id = wi.user_id
  join cities c on c.id = u.city_id
  left join drivers d on d.user_id = u.id and u.role = 'driver'
 where wi.wasla_code = $1
   and u.is_blocked = false
   and u.erased_at is null
   and u.role in ('rider', 'driver')
   and not exists (
     select 1 from network_relationships nr
      where nr.owner_user_id = u.id and nr.counterpart_user_id = $2::uuid and nr.state = 'blocked'
   )`;

interface ContactRow {
  readonly qr_token_version: number;
  readonly full_name: string | null;
  readonly role: string;
  readonly driver_verified: boolean | null;
  readonly city_name_ar: string;
  readonly city_name_en: string;
}

function recordFrom(row: CardRow | undefined): WaslaCardRecord | null {
  if (row === undefined) return null;
  const rotated = row.qr_rotated_at;
  return {
    waslaCode: row.wasla_code,
    qrTokenVersion: Number(row.qr_token_version),
    qrRotatedAt: rotated === null ? null : rotated instanceof Date ? rotated : new Date(rotated),
  };
}

const STORE_FAILED: WaslaCardStoreFailure = { code: "WASLA_CARD_STORE_FAILED" };
const DIRECTORY_FAILED: NetworkContactDirectoryFailure = { code: "NETWORK_DIRECTORY_FAILED" };

/** `uuid` نصّيٌّ صالحٌ وحدَه يُرسَلُ إلى القاعدة — وغيرُه «لا صفّ» لا خطأُ تحويل. */
function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function createWaslaCardStore(sql: Sql): WaslaCardStore {
  const run = async (
    statement: string,
    userId: string,
  ): Promise<Result<WaslaCardRecord | null, WaslaCardStoreFailure>> => {
    if (!isUuid(userId)) return ok(null);
    try {
      const rows = await sql.unsafe<CardRow[]>(statement, [userId]);
      return ok(recordFrom(rows[0]));
    } catch {
      // لا يُمرَّرُ نصُّ خطأِ القاعدةِ ولا المعرّفُ إلى الأعلى.
      return err(STORE_FAILED);
    }
  };
  return {
    read: (userId) => run(WASLA_CARD_SQL, userId),
    rotate: (userId) => run(WASLA_CARD_ROTATE_SQL, userId),
  };
}

export function createNetworkContactDirectory(sql: Sql): NetworkContactDirectory {
  return {
    findByWaslaCode: async (
      waslaCode: string,
      viewerId?: string,
    ): Promise<Result<NetworkContactCandidate | null, NetworkContactDirectoryFailure>> => {
      let rows: ContactRow[];
      try {
        const viewer = viewerId !== undefined && isUuid(viewerId) ? viewerId : null;
        rows = await sql.unsafe<ContactRow[]>(NETWORK_CONTACT_SQL, [waslaCode, viewer]);
      } catch {
        return err(DIRECTORY_FAILED);
      }
      const row = rows[0];
      if (row === undefined) return ok(null);
      if (row.role !== "rider" && row.role !== "driver") return ok(null);
      return ok({
        qrTokenVersion: Number(row.qr_token_version),
        fullName: row.full_name,
        role: row.role,
        driverVerified: row.role === "driver" ? row.driver_verified === true : null,
        cityNameAr: row.city_name_ar,
        cityNameEn: row.city_name_en,
      });
    },
  };
}

/** موقِّعٌ من سرٍّ مقبول — التوقيعُ والتحقّقُ من `wasla-qr-token.ts` بلا نسخ. */
export function createWaslaQrSigner(secret: WaslaQrSigningSecret): WaslaQrSigner {
  return {
    sign: (claims: WaslaQrSignedClaims) => signWaslaQrToken(secret, claims),
    verifySignature: (token: string) => {
      const parsed = parseWaslaQrToken(token);
      if (!parsed.ok) return null;
      // الإصدارُ الحاليُّ يُقارَنُ بعدَ القراءةِ في حالةِ الاستخدام؛ ههنا التوقيعُ وحدَه.
      const verified = verifyWaslaQrToken(secret, token, () => parsed.value.version);
      return verified.ok ? verified.value : null;
    },
  };
}

/**
 * مُزوِّدٌ يقرأُ السرَّ **في كلِّ طلب** (`fail-closed`): لا يُخبَّأُ موقِّعٌ من سرٍّ زالَ، ولا
 * يُسقِطُ غيابُ السرِّ الإقلاعَ — تُردُّ عملياتُ QR وحدَها بـ`503`.
 */
export function createWaslaQrSignerProvider(
  source: Readonly<Record<string, string | undefined>> = process.env,
): () => WaslaQrSigner | null {
  return () => {
    const secret = readWaslaQrSigningSecret(source);
    return secret.ok ? createWaslaQrSigner(secret.value) : null;
  };
}
