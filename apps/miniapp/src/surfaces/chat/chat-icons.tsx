/**
 * الغرض: `WR-53` (ADR 0315) — أيقوناتُ المحادثةِ رسومًا متّجهةً بدلَ الرموزِ التعبيريّة: تتبعُ لونَ
 *   النصِّ (`currentColor`) فتصحُّ في السمتَين، ولا تتغيّرُ بخطِّ الجهاز. كلُّها `aria-hidden`:
 *   الاسمُ المقروءُ على الزرِّ نفسِه (`aria-label`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderChat.tsx` و`ChatMedia.tsx` و`ChatComposer.tsx`.
 */

import type { ReactNode } from "react";

function Icon({ children, size = 22 }: { readonly children: ReactNode; readonly size?: number }) {
  return (
    <svg
      className="ocht__icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** سهمُ الإرسال — يُقلَبُ في الاتّجاهِ من اليمينِ إلى اليسارِ بـ`.ocht__icon--flip`. */
export function SendIcon() {
  return (
    <svg
      className="ocht__icon ocht__icon--flip"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2 15 12 3.4 13.8z" />
    </svg>
  );
}

export function MicIcon() {
  return (
    <Icon>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </Icon>
  );
}

export function AttachIcon() {
  return (
    <Icon>
      <path d="m21 11.5-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />
    </Icon>
  );
}

export function TrashIcon() {
  return (
    <Icon>
      <path d="M4 7h16" />
      <path d="M10 11v6M14 11v6" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </Icon>
  );
}

export function StopIcon() {
  return (
    <svg className="ocht__icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg className="ocht__icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.8L8.5 3.9A1 1 0 0 0 7 4.8z"
      />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg className="ocht__icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="4.5" width="4" height="15" rx="1.3" fill="currentColor" />
      <rect x="14" y="4.5" width="4" height="15" rx="1.3" fill="currentColor" />
    </svg>
  );
}

export function PhoneIcon() {
  return (
    <Icon size={20}>
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
    </Icon>
  );
}

/** سهمُ الرجوع — يشيرُ إلى «البداية» (يمينًا في العربيّة) بـ`.ocht__icon--flip`. */
export function BackIcon() {
  return (
    <svg
      className="ocht__icon ocht__icon--flip"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

export function ReplyIcon() {
  return (
    <Icon size={20}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </Icon>
  );
}

export function CopyIcon() {
  return (
    <Icon size={20}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </Icon>
  );
}

export function CloseIcon() {
  return (
    <Icon size={20}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Icon>
  );
}

export function ImageIcon() {
  return (
    <Icon size={22}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-5-5L5 21" />
    </Icon>
  );
}

export function VideoIcon() {
  return (
    <Icon size={22}>
      <rect x="2" y="6" width="14" height="12" rx="2.5" />
      <path d="m22 8-6 4 6 4z" />
    </Icon>
  );
}

export function PinIcon() {
  return (
    <Icon size={22}>
      <path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </Icon>
  );
}

export function ChevronDownIcon() {
  return (
    <Icon size={22}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  );
}

export function BlockedIcon() {
  return (
    <Icon size={16}>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.7 5.7 12.6 12.6" />
    </Icon>
  );
}

/** ✓ وصلت · ✓✓ قُرئت. */
export function TicksIcon({ seen }: { readonly seen: boolean }) {
  return (
    <svg
      className="ocht__icon"
      width="18"
      height="12"
      viewBox="0 0 18 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 6.5 4.5 10 11 2" />
      {seen ? <path d="M7.5 10 14 2M6.6 8.9" /> : null}
    </svg>
  );
}

/** `WR-54` — الكاميرا (التقاطُ صورة). */
export function CameraIcon() {
  return (
    <Icon size={22}>
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </Icon>
  );
}

/** `WR-54` — تصويرُ مقطع: كاميرا فيديو بنقطةِ تسجيل. */
export function RecordVideoIcon() {
  return (
    <Icon size={22}>
      <rect x="2" y="6" width="14" height="12" rx="2.5" />
      <path d="m22 8-6 4 6 4z" />
      <circle cx="9" cy="12" r="2" fill="currentColor" />
    </Icon>
  );
}

/** `WR-54` — ملفٌّ من الجهاز. */
export function FileIcon() {
  return (
    <Icon size={22}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </Icon>
  );
}

/** `WR-54` — تبديلُ الكاميرا الأماميّةِ والخلفيّة. */
export function SwitchCameraIcon() {
  return (
    <Icon size={24}>
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <path d="M9 13a3 3 0 0 1 5.2-2" />
      <path d="M15 13a3 3 0 0 1-5.2 2" />
      <path d="m14.5 9.5.2 1.7-1.7.2" />
      <path d="m9.5 16.5-.2-1.7 1.7-.2" />
    </Icon>
  );
}
