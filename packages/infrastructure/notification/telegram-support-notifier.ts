/**
 * الغرض: بطاقة تذكرة الدعم على تلغرام: هوية صاحبها كاملةً، وحالة اشتراكه كما قُرئت الآن،
 *   وصورة الإيصال مُعاد إرسالها بمعرّفها، وأزرار القرار — ثم تبليغ صاحبها بالنتيجة.
 * الحالة: منفّذ فعلياً — المرحلة 2.4.
 * ينتمي إلى: infrastructure/notification
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/container.ts
 * ملاحظات مستقبلية: تعديل البطاقة بعد الحسم (editMessageText) يُضاف مع لوحة الإدارة؛
 *   معرّف الرسالة محفوظ في support_tickets.group_message_id منذ الآن لهذا الغرض.
 */

import type {
  SupportCard,
  SupportCardPublisher,
  TicketOwnerNotifier,
} from "../../application/dispute/index.ts";
import { liveChatDeepLink } from "../../application/support/live-chat-links.ts";
import type { SubscriptionSnapshot, SupportResolution } from "../../domain/dispute/index.ts";
import { DEFAULT_LANGUAGE, t } from "../../shared/i18n/index.ts";
import { guard } from "../db/client.ts";

/**
 * مُرسِل يدعم الصورة. لا نُنزّل الصورة ولا نُعيد رفعها: تلغرام يقبل معرّف الملف نفسه،
 * فالإيصال يظهر صورةً في القروب بلا تخزين أي ملف عندنا.
 */
export interface SupportSender {
  sendReturningId(chatId: string, text: string, keyboard: unknown): Promise<string | null>;
  sendPhotoReturningId(
    chatId: string,
    fileId: string,
    caption: string,
    keyboard: unknown,
  ): Promise<string | null>;
}

/** قروب المدينة لا لغة له، فالبطاقة بلغة النظام الافتراضية. */
function groupLanguage(): string {
  return DEFAULT_LANGUAGE;
}

function formatDate(value: Date | null): string {
  if (value === null) return "—";
  // تاريخ فقط: الساعة والدقيقة لا تغيّران قرار الدعم وتزيدان ضجيج البطاقة
  return value.toISOString().slice(0, 10);
}

/**
 * ADR 0253: لحظةٌ بتوقيتِ السعوديّةِ (UTC+3 ثابتٌ بلا توقيتٍ صيفيّ) — الدقيقةُ تهمُّ البحثَ عن مفقود.
 */
function formatInstant(value: Date): string {
  const shifted = new Date(value.getTime() + 3 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 16).replace("T", " ")} (UTC+3)`;
}

/**
 * سطر الاشتراك يُبنى من لقطة قُرئت لحظة النشر لا من ذاكرة مؤقتة: موظّف الدعم
 * الذي يقرأ «فعّال» عن اشتراك منتهٍ سيفعّل اشتراكاً مفعّلاً أو يرفض طلباً محقّاً.
 */
const PLAN_LABEL_KEYS: Readonly<Record<string, string>> = {
  both: "driver.plan_both",
  transport: "driver.service_transport",
  delivery: "driver.service_delivery",
};

function subscriptionLine(
  snapshot: SubscriptionSnapshot | null,
  tr: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (snapshot === null) return tr("support.card_no_subscription");
  // `MSG-AUDIT-01`: كانَ السطرُ يُظهِرُ «both — active» خاماً للفريقِ العربيِّ.
  const planKey = PLAN_LABEL_KEYS[snapshot.plan];
  const statusKey = `support.subscription_status_${snapshot.status}`;
  const statusLabel = tr(statusKey);
  const params = {
    plan: planKey === undefined ? snapshot.plan : tr(planKey),
    status: statusLabel === statusKey ? snapshot.status : statusLabel,
    until: formatDate(snapshot.currentPeriodEnd ?? snapshot.trialEndsAt),
  };
  return snapshot.isLive
    ? tr("support.card_subscription", params)
    : tr("support.card_subscription_expired", params);
}

/** سطر الهوية: المعرّف الرقمي دائماً لأنه المفتاح المضمون للوصول للشخص،
 * والمعرّف النصّي معه إن وُجد لأنه أسهل على البشر.
 */
function identityLine(telegramId: string, username: string | null): string {
  return username === null ? telegramId : `@${username} (${telegramId})`;
}

/**
 * `WR-42` — حالةُ الطلبِ المُرفَقِ بلغةِ الفريقِ لا بأكوادِ الجذرِ الخام:
 * «مُسنَد» أبلغُ من «matched» لمن يقررُ. المفتاحُ الغريبُ يظهرُ كما هوَ
 * لا أن يُخفى: الحالةُ المجهولةُ معلومةٌ لا ظنٌّ.
 */
const ORDER_STATUS_LABELS: Readonly<Record<string, string>> = {
  searching: "يبحث عن سائق",
  matched: "مُسنَد",
  in_progress: "جارٍ",
  completed: "مكتمل",
  cancelled: "ملغى",
  aborted: "مقطوع",
};

function orderStatusLabel(status: string | null): string {
  if (status === null) return "—";
  return ORDER_STATUS_LABELS[status] ?? status;
}

function keyboardFor(
  card: SupportCard,
  tr: (key: string) => string,
  liveChatBot: string | null,
): unknown {
  const rows: unknown[][] = card.actions.map((action) => {
    /**
     * `answer` لا زرَّ له (انظر `availableActions`): الردُّ يقتضي نصّاً والزرُّ لا
     * يحملُه. ولا يُكتَبُ فرعٌ يُسمّيهِ زرّاً — ولو وصلَ ههنا لكانَ العطبُ في
     * `availableActions` لا في الوَسمِ، فيُصرَّحُ به ولا يُغطّى بوَسمِ الرفضِ.
     */
    const label =
      action === "claim"
        ? tr("support.claim_button")
        : action === "activate"
          ? tr("support.activate_button")
          : action === "terminate"
            ? tr("support.terminate_button")
            : action === "reject"
              ? tr("support.reject_button")
              : tr("support.answer_needs_command");
    return [{ text: label, callback_data: `sup:${action}:${card.ticket.id}` }];
  });
  // «💬 فتح محادثة» — رابطٌ إلى بوتِ الدعمِ يفتحُ محادثةً خاصّةً مع صاحبِ التذكرةِ نفسِه.
  const chat = liveChatDeepLink(liveChatBot, { kind: "t", id: card.ticket.id });
  if (chat !== null) rows.unshift([{ text: tr("support.chat_button"), url: chat }]);
  return { inline_keyboard: rows };
}

export function createSupportCardPublisher(
  sender: SupportSender,
  options?: { readonly liveChatBot?: string | null },
): SupportCardPublisher {
  const liveChatBot = options?.liveChatBot ?? null;
  return {
    publish: (card: SupportCard) =>
      guard("publisher.supportCard", async (): Promise<string | null> => {
        const tr = t(groupLanguage());
        const ticket = card.ticket;
        const text = tr("support.card", {
          ticket_short: ticket.id.slice(0, 8),
          type:
            ticket.type === "subscription"
              ? tr("support.card_type_subscription")
              : tr("support.card_type_ride"),
          name: ticket.owner.fullName,
          phone: ticket.owner.phone === "" ? "—" : ticket.owner.phone,
          telegram: identityLine(ticket.owner.telegramId, ticket.owner.telegramUsername),
          city: ticket.cityName,
          subscription: subscriptionLine(ticket.subscription, tr),
          message: ticket.message,
        });
        // `WR-42` — سطرُ الطلبِ المُرفَقِ وحالتِه منَ الجذرِ: من يقرأُ البطاقةَ
        // يرى «مُسنَد منذُ يومٍ» لا أن يسألَ الراكبَ عن رقمِ طلبٍ وحالتِه.
        const withOrder =
          ticket.orderId === null
            ? text
            : `${text}\n${tr("support.card_order", {
                order: ticket.orderId.slice(0, 8),
                status: orderStatusLabel(ticket.orderStatus),
              })}`;
        // ADR 0253: سطرُ وقتِ الفقدِ حينَ قدّمَه صاحبُ البلاغِ وحدَه — لا سطرَ «غيرُ معروف».
        const lostAt = ticket.lostAt ?? null;
        const withLost =
          lostAt === null
            ? withOrder
            : `${withOrder}\n${tr("support.card_lost_at", { at: formatInstant(lostAt) })}`;
        const keyboard = keyboardFor(card, tr, liveChatBot);
        // سبيلُ الردِّ يُقالُ على البطاقةِ نفسِها: أمرٌ لا يعرفُه الفريقُ أمرٌ لا وجودَ له.
        const hintKey =
          liveChatDeepLink(liveChatBot, { kind: "t", id: ticket.id }) === null
            ? "support.answer_hint"
            : "support.answer_hint_chat";
        const withHint = `${withLost}\n\n${tr(hintKey, { ticket_short: ticket.id.slice(0, 8) })}`;

        if (ticket.attachmentFileId === null) {
          return sender.sendReturningId(card.groupId, withHint, keyboard);
        }
        return sender.sendPhotoReturningId(
          card.groupId,
          ticket.attachmentFileId,
          withHint,
          keyboard,
        );
      }),
  };
}

function resolutionKey(action: SupportResolution): string {
  if (action === "activate") return "support.resolved_activated";
  if (action === "terminate") return "support.resolved_terminated";
  if (action === "answer") return "support.resolved_answered";
  return "support.resolved_rejected";
}

/**
 * التبليغ يذهب إلى المحادثة الخاصة بمعرّف تلغرام مباشرة: معرّف المستخدم هو نفسه
 * معرّف محادثته الخاصة، فلا حاجة لتخزين معرّف محادثة منفصل.
 */
export function createTicketOwnerNotifier(sender: SupportSender): TicketOwnerNotifier {
  return {
    notifyResolution: (input) =>
      guard("notifier.ticketOwner", async (): Promise<string | null> => {
        // لغة صاحب التذكرة تأتي من القاعدة مع القرار: قرار مصيري كإنهاء اشتراك
        // يجب أن يصل بلغة يقرؤها صاحبه لا بلغة النظام.
        const tr = t(input.language);
        // معرّفُ الرسالةِ يُرجَعُ لا يُهمَلُ: صندوقُ الصادرِ لا يُعلنُ «سُلّمت» إلّا به.
        /**
         * نصُّ الردِّ يُحشَرُ حرفاً كما كتبَه موظّفُ الدعمِ: إعادةُ صياغتِه تُفقِدُ
         * المعنى الأصليَّ — وهوَ حكمُ بطاقةِ الشكوى نفسِه في هذا المِلفِّ. والإطارُ
         * مُترجَمٌ بلغةِ صاحبِه، والنصُّ بلغةِ كاتبِه: ولا يُدَّعى أنَّهما لغةٌ واحدةٌ.
         */
        const text =
          input.action === "answer"
            ? tr(resolutionKey(input.action), { answer: input.note ?? "" })
            : tr(resolutionKey(input.action));
        return await sender.sendReturningId(input.telegramId, text, undefined);
      }),
  };
}
