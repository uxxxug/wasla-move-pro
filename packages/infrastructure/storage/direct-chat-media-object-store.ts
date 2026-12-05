/**
 * الغرض: مخزنُ ملفّاتِ المحادثةِ المباشرة (صورٌ وتسجيلاتٌ ومقاطعُ قصيرة) — `WR-73` (ADR 0335).
 *   دلوٌ خاصٌّ **منفصل** `direct-chat-media`: لا `order-chat-media` ولا `driver-documents`،
 *   ومسارٌ من معرّفَين (`direct/<thread>/<attachment>`) لا من اسمِ ملفّ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: infrastructure/storage
 * يُستخدم من: `apps/gateway/src/index.ts` (الرفعُ والقراءةُ عبرَ البوّابة) ·
 *   `apps/workers/src/container.ts` (حذفُ المنتهي واليتيم).
 *
 * ## العقدُ (واجهةُ Supabase Storage)
 *   - الكتابةُ `POST /storage/v1/object/<bucket>/<path>` والحذفُ `DELETE /storage/v1/object/<bucket>`
 *     (`prefixes`) والقراءةُ `GET /storage/v1/object/authenticated/<bucket>/<path>` (معَ `Range`)
 *     — كلُّها بمفتاحِ الخدمةِ على العنوانِ الداخليّ، من البوّابةِ أو العاملِ وحدَهما.
 *   - **لا رابطَ موقَّعَ من المخزنِ يصلُ العميل**: البوّابةُ تُصدِرُ رابطاً قصيراً خاصّاً بها
 *     (`direct-chat-media-link.ts`) وتُعيدُ تفويضَ القارئِ عندَ كلِّ فتحٍ ثمّ تقرأُ من هنا. فلا
 *     يتجاوزُ رابطٌ قديمٌ حظراً ولا انتهاءً، ولا يُقرأُ الدلوُ من الإنترنتِ بحالٍ.
 *   - لا يُسجِّلُ مساراً ولا رابطاً ولا مفتاحاً: الأخطاءُ رموزٌ مصنَّفة.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import { createGuardedFetch, type FetchLike } from "../../shared/wasla/egress-gate.ts";
import { readChatMediaBucket } from "./chat-media-object-store.ts";
import { readSignedReadConfig } from "./signed-read.ts";

export const DEFAULT_DIRECT_CHAT_MEDIA_BUCKET = "direct-chat-media";

/** المسارُ من معرّفَين فقط (`direct/<uuid>/<uuid>`) — لا اسمَ ملفٍّ من العميل. */
const OBJECT_PATH = /^direct\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const SAFE_BUCKET = /^[a-z0-9][a-z0-9._-]{1,62}$/;
/** نطاقُ بايتاتٍ واحدٌ كما يطلبُه مشغّلُ الوسائط (`bytes=a-b` أو `bytes=a-`). */
const SAFE_RANGE = /^bytes=\d{1,10}-(\d{1,10})?$/;
const DEFAULT_TIMEOUT_MS = 15_000;

export type DirectChatMediaStoreFailure =
  | "STORE_UNAVAILABLE"
  | "STORE_REJECTED"
  | "STORE_PATH_INVALID"
  | "STORE_NOT_FOUND";

/** حدُّ الدلو (حاجزٌ ثانٍ بعدَ فحصِ البوّابة): 20 MiB — أكبرُ وسيطٍ هو المقطعُ القصير. */
export const DIRECT_CHAT_MEDIA_BUCKET_MAX_BYTES = 20_971_520;
export const DIRECT_CHAT_MEDIA_BUCKET_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

export interface DirectChatMediaRead {
  readonly status: 200 | 206;
  readonly body: ReadableStream<Uint8Array> | null;
  readonly contentLength: string | null;
  readonly contentRange: string | null;
}

export interface DirectChatMediaObjectStore {
  put(input: {
    readonly objectPath: string;
    readonly bytes: Uint8Array;
    readonly mimeType: string;
  }): Promise<Result<void, DirectChatMediaStoreFailure>>;
  /** حذفٌ متكرّرٌ بلا ضرر: غيابُ الكائنِ نجاح. */
  remove(objectPaths: readonly string[]): Promise<Result<void, DirectChatMediaStoreFailure>>;
  read(input: {
    readonly objectPath: string;
    readonly range: string | null;
  }): Promise<Result<DirectChatMediaRead, DirectChatMediaStoreFailure>>;
}

export interface DirectChatMediaStoreConfig {
  readonly baseUrl: string;
  readonly secretKey: string;
  readonly bucket: string;
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}

/** المفتاحُ الصريحُ وحدَه يفتحُ الرفع (`enabled`)؛ وكلُّ قيمةٍ أخرى إيقاف. */
export function directChatMediaEnabled(env: Record<string, string | undefined>): boolean {
  return (env.DIRECT_CHAT_MEDIA ?? "").trim() === "enabled";
}

/**
 * اسمُ الدلو، أو `null` إن كانَ غيرَ صالحٍ أو يطابقُ دلوَ محادثةِ الطلبِ أو دلوَ وثائقِ السائق —
 * عزلُ الصلاحيّاتِ والمساراتِ لا يُترَكُ لحسنِ الضبط.
 */
export function readDirectChatMediaBucket(env: Record<string, string | undefined>): string | null {
  const bucket = (env.DIRECT_CHAT_MEDIA_BUCKET ?? DEFAULT_DIRECT_CHAT_MEDIA_BUCKET).trim();
  if (!SAFE_BUCKET.test(bucket)) return null;
  const documents = (env.DRIVER_DOCUMENTS_BUCKET ?? "driver-documents").trim();
  const orderChat = readChatMediaBucket(env) ?? (env.ORDER_CHAT_MEDIA_BUCKET ?? "").trim();
  if (bucket === documents || bucket === orderChat || bucket === "order-chat-media") return null;
  return bucket;
}

export function readDirectChatMediaStoreConfig(
  env: Record<string, string | undefined>,
): DirectChatMediaStoreConfig | null {
  const base = readSignedReadConfig(env);
  if (base === null) return null;
  const bucket = readDirectChatMediaBucket(env);
  if (bucket === null) return null;
  return { baseUrl: base.baseUrl, secretKey: base.secretKey, bucket };
}

export function isDirectChatMediaObjectPath(path: string): boolean {
  return OBJECT_PATH.test(path);
}

export class HttpDirectChatMediaObjectStore implements DirectChatMediaObjectStore {
  readonly #config: DirectChatMediaStoreConfig;
  readonly #transport: FetchLike;
  readonly #timeoutMs: number;

  constructor(config: DirectChatMediaStoreConfig) {
    this.#config = config;
    this.#transport =
      config.fetch ??
      createGuardedFetch("supabase-object-storage", undefined, { env: process.env });
    this.#timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  #bucketUrl(prefix: string): string {
    return `${this.#config.baseUrl}/storage/v1/object/${prefix}${encodeURIComponent(this.#config.bucket)}`;
  }

  async put(input: {
    readonly objectPath: string;
    readonly bytes: Uint8Array;
    readonly mimeType: string;
  }): Promise<Result<void, DirectChatMediaStoreFailure>> {
    if (!isDirectChatMediaObjectPath(input.objectPath)) return err("STORE_PATH_INVALID");
    let response: Response;
    try {
      response = await this.#transport(`${this.#bucketUrl("")}/${input.objectPath}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.#config.secretKey}`,
          "content-type": input.mimeType,
          // إعادةُ المحاولةِ بالمعرّفِ نفسِه تكتبُ المسارَ نفسَه — لا نسخةَ ثانية.
          "x-upsert": "true",
          "cache-control": "no-store",
        },
        body: input.bytes,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch {
      return err("STORE_UNAVAILABLE");
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) return ok(undefined);
    if (response.status >= 400 && response.status < 500) return err("STORE_REJECTED");
    return err("STORE_UNAVAILABLE");
  }

  async remove(objectPaths: readonly string[]): Promise<Result<void, DirectChatMediaStoreFailure>> {
    if (objectPaths.length === 0) return ok(undefined);
    if (!objectPaths.every(isDirectChatMediaObjectPath)) return err("STORE_PATH_INVALID");
    let response: Response;
    try {
      response = await this.#transport(this.#bucketUrl(""), {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${this.#config.secretKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ prefixes: objectPaths }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch {
      return err("STORE_UNAVAILABLE");
    }
    await response.body?.cancel().catch(() => undefined);
    // 404: الكائنُ غائبٌ أصلاً — الحذفُ متحقّق.
    if (response.ok || response.status === 404) return ok(undefined);
    return err(response.status < 500 ? "STORE_REJECTED" : "STORE_UNAVAILABLE");
  }

  async read(input: {
    readonly objectPath: string;
    readonly range: string | null;
  }): Promise<Result<DirectChatMediaRead, DirectChatMediaStoreFailure>> {
    if (!isDirectChatMediaObjectPath(input.objectPath)) return err("STORE_PATH_INVALID");
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.#config.secretKey}`,
    };
    if (input.range !== null && SAFE_RANGE.test(input.range)) headers.range = input.range;
    let response: Response;
    try {
      response = await this.#transport(`${this.#bucketUrl("authenticated/")}/${input.objectPath}`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch {
      return err("STORE_UNAVAILABLE");
    }
    if (response.status === 200 || response.status === 206) {
      return ok({
        status: response.status,
        body: response.body,
        contentLength: response.headers.get("content-length"),
        contentRange: response.status === 206 ? response.headers.get("content-range") : null,
      });
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404 || response.status === 400) return err("STORE_NOT_FOUND");
    return err(response.status < 500 ? "STORE_REJECTED" : "STORE_UNAVAILABLE");
  }
}
