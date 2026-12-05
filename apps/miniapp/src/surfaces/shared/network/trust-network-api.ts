/**
 * الغرض: عميلُ شبكةِ الثقة — «شبكتي» (`GET /v1/network/overview`) وبطاقةُ الثقةِ بطبقاتِها الثلاث
 *   (`POST /v1/network/people`) وتفاصيلُ الدائرة (`GET /v1/network/circles/:id`) والأوامرُ
 *   (`POST /v1/network/commands`) — WR-64 (ADR 0326).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network (حزمةُ `wasla-network` المؤجَّلة)
 * يُستخدم من: `TrustNetworkPanel.tsx` و`PersonTrustSheet.tsx`.
 *
 * الحكمُ كلُّه في الخادم (Server-Authoritative): هنا قراءةُ الشكلِ وحدَها، وحقلٌ غريبٌ ⇒ `malformed`.
 * و«لم يُعثر» نتيجةٌ واحدةٌ لكلِّ أسبابِها (`No Block Oracle`) — لا يُعرَضُ سببٌ لم يُرسِله الخادم.
 */

import { ApiError, apiFetch } from "../../../api/client.ts";
import type { NetworkFailure, NetworkResult, ResolveQuery } from "./network-api.ts";
import { failureOf } from "./network-api.ts";

type Raw = Readonly<Record<string, unknown>>;
type Role = "rider" | "driver";

export const RELATIONSHIP_LEVELS = [
  "SAVED_CONTACT",
  "REQUEST_PENDING",
  "CIRCLE_MEMBER",
  "VERIFIED_COUNTERPART",
  "ACTIVE_ENGAGEMENT",
  "RESTRICTED",
  "BLOCKED",
] as const;
export type RelationshipLevel = (typeof RELATIONSHIP_LEVELS)[number] | "NONE";
export type ContactState = "saved" | "restricted" | "blocked";

export interface TrustContact {
  readonly waslaCode: string;
  readonly firstName: string | null;
  readonly role: Role;
  readonly state: ContactState;
}
export interface TrustCircleSummary {
  readonly id: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly activeMembers: number;
  readonly pendingInvites: number | null;
}
export interface TrustInvite {
  readonly circleId: string;
  readonly circleName: string;
  readonly inviterFirstName: string | null;
  readonly note: string | null;
}
export interface TrustEndorsementReceived {
  readonly waslaCode: string;
  readonly firstName: string | null;
  readonly displayed: boolean;
}
export interface TrustEndorsementGiven {
  readonly waslaCode: string;
  readonly firstName: string | null;
}
export interface TrustLimits {
  readonly circlesMax: number;
  readonly membersPerCircleMax: number;
  readonly invitesPerDayMax: number;
  readonly circlesOwned: number;
  readonly invitesLast24h: number;
}
export interface TrustOverview {
  readonly contacts: readonly TrustContact[];
  readonly circles: readonly TrustCircleSummary[];
  readonly incomingInvites: readonly TrustInvite[];
  readonly endorsementsReceived: readonly TrustEndorsementReceived[];
  readonly endorsementsGiven: readonly TrustEndorsementGiven[];
  readonly limits: TrustLimits;
}

export interface TrustPerson {
  readonly waslaCode: string;
  readonly firstName: string | null;
  readonly role: Role;
  readonly level: RelationshipLevel;
  /** بلغةِ السائلِ كما اختارَها الخادم. */
  readonly city: string | null;
  /** الطبقةُ الأولى: توثيقٌ رسميٌّ من المنصّة. */
  readonly verified: boolean;
  readonly vehicleSummary: string | null;
  /** الطبقةُ الثانية: سجلُّ التعاملِ معك ومعدّلُ التقييم. */
  readonly completedWithViewer: number;
  readonly ratingAverage: number | null;
  readonly ratingCount: number;
  /** الطبقةُ الثالثة: تزكياتٌ اختياريّةٌ من أعضاءِ دوائرِك — ليست ضمانًا. */
  readonly endorsedByViewer: boolean;
  readonly endorsers: readonly string[];
  readonly canEndorse: boolean;
}
export type PersonOutcome =
  | { readonly found: false }
  | { readonly found: true; readonly self: true }
  | {
      /** مَن حظرتَه: الاسمُ والدورُ وحدَهما ليُرفَعَ الحظرُ — لا طبقات. */
      readonly found: true;
      readonly self: false;
      readonly blocked: true;
      readonly waslaCode: string;
      readonly firstName: string | null;
      readonly role: Role;
    }
  | {
      readonly found: true;
      readonly self: false;
      readonly blocked: false;
      readonly person: TrustPerson;
    };

export interface TrustCircleMember {
  readonly waslaCode: string;
  readonly firstName: string | null;
  readonly role: Role;
  readonly status: "active" | "invited";
}
export interface TrustCircle {
  readonly id: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly ownerFirstName: string | null;
  readonly myNotificationPolicy: "all" | "important" | "none" | null;
  readonly members: readonly TrustCircleMember[];
}
export type CircleOutcome =
  | { readonly found: false }
  | { readonly found: true; readonly circle: TrustCircle };

export type TrustCommand =
  | {
      readonly command: "relationship.set";
      readonly wasla_code: string;
      readonly state: "saved" | "restricted" | "blocked" | "none";
    }
  | { readonly command: "circle.create"; readonly name: string }
  | { readonly command: "circle.delete" | "circle.leave"; readonly circle_id: string }
  | { readonly command: "circle.invite"; readonly circle_id: string; readonly wasla_code: string }
  | {
      readonly command: "circle.respond";
      readonly circle_id: string;
      readonly action: "accept" | "decline";
    }
  | {
      readonly command: "circle.remove_member";
      readonly circle_id: string;
      readonly wasla_code: string;
    }
  | {
      readonly command: "circle.notification_policy";
      readonly circle_id: string;
      readonly policy: "all" | "important" | "none";
    }
  | {
      readonly command:
        | "endorsement.give"
        | "endorsement.revoke"
        | "endorsement.display"
        | "endorsement.hide";
      readonly wasla_code: string;
    };

/** رفضٌ يعرفُه المستخدم (حدٌّ أو حالة) — رمزٌ من القائمةِ المغلقة، لا نصُّ خادم. */
export const COMMAND_REJECTIONS = [
  "SELF",
  "CIRCLE_NOT_FOUND",
  "CIRCLE_LIMIT",
  "MEMBER_LIMIT",
  "DAILY_INVITE_LIMIT",
  "NOT_ELIGIBLE",
  "ALREADY_MEMBER",
  "ALREADY_INVITED",
  "NOT_A_MEMBER",
  "ENDORSEMENT_NOT_FOUND",
] as const;
export type CommandRejection = (typeof COMMAND_REJECTIONS)[number];
export type CommandOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "not_found" }
  | { readonly kind: "rejected"; readonly reason: CommandRejection }
  | { readonly kind: "failed"; readonly failure: NetworkFailure };

function record(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : null;
}
const isRole = (v: unknown): v is Role => v === "rider" || v === "driver";
const isName = (v: unknown): v is string | null => v === null || typeof v === "string";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isCode = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** يقرأُ مصفوفةً عنصرًا عنصرًا؛ عنصرٌ واحدٌ غريبٌ يُسقِطُ الكلّ. */
function list<T>(value: unknown, item: (raw: Raw) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const entry of value) {
    const raw = record(entry);
    const parsed = raw === null ? null : item(raw);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

export function parseTrustOverview(body: unknown): TrustOverview | null {
  const raw = record(body);
  const limits = record(raw?.limits);
  if (raw === null || limits === null) return null;
  const contacts = list<TrustContact>(raw.contacts, (c) =>
    isCode(c.wasla_code) &&
    isName(c.first_name) &&
    isRole(c.role) &&
    (c.state === "saved" || c.state === "restricted" || c.state === "blocked")
      ? { waslaCode: c.wasla_code, firstName: c.first_name, role: c.role, state: c.state }
      : null,
  );
  const circles = list<TrustCircleSummary>(raw.circles, (c) =>
    isCode(c.id) &&
    typeof c.name === "string" &&
    typeof c.is_owner === "boolean" &&
    isCount(c.active_members) &&
    (c.pending_invites === null || isCount(c.pending_invites))
      ? {
          id: c.id,
          name: c.name,
          isOwner: c.is_owner,
          activeMembers: c.active_members,
          pendingInvites: c.pending_invites,
        }
      : null,
  );
  const incomingInvites = list<TrustInvite>(raw.incoming_invites, (c) =>
    isCode(c.circle_id) &&
    typeof c.circle_name === "string" &&
    isName(c.inviter_first_name) &&
    isName(c.note)
      ? {
          circleId: c.circle_id,
          circleName: c.circle_name,
          inviterFirstName: c.inviter_first_name,
          note: c.note,
        }
      : null,
  );
  const endorsementsReceived = list<TrustEndorsementReceived>(raw.endorsements_received, (c) =>
    isCode(c.wasla_code) && isName(c.first_name) && typeof c.displayed === "boolean"
      ? { waslaCode: c.wasla_code, firstName: c.first_name, displayed: c.displayed }
      : null,
  );
  const endorsementsGiven = list<TrustEndorsementGiven>(raw.endorsements_given, (c) =>
    isCode(c.wasla_code) && isName(c.first_name)
      ? { waslaCode: c.wasla_code, firstName: c.first_name }
      : null,
  );
  const {
    circles_max,
    members_per_circle_max,
    invites_per_day_max,
    circles_owned,
    invites_last_24h,
  } = limits;
  if (
    contacts === null ||
    circles === null ||
    incomingInvites === null ||
    endorsementsReceived === null ||
    endorsementsGiven === null ||
    !isCount(circles_max) ||
    !isCount(members_per_circle_max) ||
    !isCount(invites_per_day_max) ||
    !isCount(circles_owned) ||
    !isCount(invites_last_24h)
  )
    return null;
  return {
    contacts,
    circles,
    incomingInvites,
    endorsementsReceived,
    endorsementsGiven,
    limits: {
      circlesMax: circles_max,
      membersPerCircleMax: members_per_circle_max,
      invitesPerDayMax: invites_per_day_max,
      circlesOwned: circles_owned,
      invitesLast24h: invites_last_24h,
    },
  };
}

const LEVELS: readonly string[] = [...RELATIONSHIP_LEVELS, "NONE"];

/** يقرأُ `NetworkPersonView` كما تُرسِلُه البوابة (`presentPerson`): الطبقاتُ تحتَ `trust`، والحكمُ تحتَ `relationship`. */
export function parsePersonOutcome(body: unknown): PersonOutcome | null {
  const raw = record(body);
  if (raw === null) return null;
  if (raw.found === false) return { found: false };
  if (raw.found !== true) return null;
  if (raw.self === true) return { found: true, self: true };
  const relationship = record(raw.relationship);
  if (raw.self !== false || relationship === null) return null;
  if (!isCode(raw.wasla_code) || !isName(raw.first_name) || !isRole(raw.role_badge)) return null;
  const { level, visibility, can_endorse } = relationship;
  if (typeof level !== "string" || !LEVELS.includes(level) || typeof can_endorse !== "boolean")
    return null;
  if (visibility === "none") {
    if (raw.trust !== null) return null;
    return {
      found: true,
      self: false,
      blocked: true,
      waslaCode: raw.wasla_code,
      firstName: raw.first_name,
      role: raw.role_badge,
    };
  }
  if (visibility !== "card") return null;
  const trust = record(raw.trust);
  const official = record(trust?.official_verification);
  const track = record(trust?.track_record);
  const endorsement = record(trust?.endorsement);
  if (official === null || track === null || endorsement === null) return null;
  if (
    typeof official.verified !== "boolean" ||
    !isName(official.vehicle_summary) ||
    !isName(official.city)
  )
    return null;
  if (!isCount(track.completed_count_with_viewer) || !isCount(track.rating_count)) return null;
  const rating = track.rating_average;
  if (rating !== null && (typeof rating !== "number" || !Number.isFinite(rating))) return null;
  if (typeof endorsement.opt_in_endorsed_by_viewer !== "boolean") return null;
  const endorsers = list<string>(endorsement.endorsed_by_circle_members, (e) =>
    typeof e.display_name === "string" ? e.display_name : null,
  );
  if (endorsers === null) return null;
  return {
    found: true,
    self: false,
    blocked: false,
    person: {
      waslaCode: raw.wasla_code,
      firstName: raw.first_name,
      role: raw.role_badge,
      level: level as RelationshipLevel,
      city: official.city,
      verified: official.verified,
      vehicleSummary: official.vehicle_summary,
      completedWithViewer: track.completed_count_with_viewer,
      ratingAverage: rating,
      ratingCount: track.rating_count,
      endorsedByViewer: endorsement.opt_in_endorsed_by_viewer,
      endorsers,
      canEndorse: can_endorse,
    },
  };
}

export function parseCircleOutcome(body: unknown): CircleOutcome | null {
  const raw = record(body);
  if (raw === null) return null;
  if (raw.found === false) return { found: false };
  const c = record(raw.circle);
  if (c === null) return null;
  const policy = c.my_notification_policy;
  if (
    !isCode(c.id) ||
    typeof c.name !== "string" ||
    typeof c.is_owner !== "boolean" ||
    !isName(c.owner_first_name)
  )
    return null;
  if (policy !== null && policy !== "all" && policy !== "important" && policy !== "none")
    return null;
  const members = list<TrustCircleMember>(c.members, (m) =>
    isCode(m.wasla_code) &&
    isName(m.first_name) &&
    isRole(m.role) &&
    (m.status === "active" || m.status === "invited")
      ? { waslaCode: m.wasla_code, firstName: m.first_name, role: m.role, status: m.status }
      : null,
  );
  if (members === null) return null;
  return {
    found: true,
    circle: {
      id: c.id,
      name: c.name,
      isOwner: c.is_owner,
      ownerFirstName: c.owner_first_name,
      myNotificationPolicy: policy,
      members,
    },
  };
}

async function call<T>(
  run: () => Promise<unknown>,
  parse: (body: unknown) => T | null,
): Promise<NetworkResult<T>> {
  try {
    const parsed = parse(await run());
    return parsed === null ? { ok: false, failure: "malformed" } : { ok: true, value: parsed };
  } catch (error) {
    return { ok: false, failure: failureOf(error) };
  }
}

export function readTrustOverview(): Promise<NetworkResult<TrustOverview>> {
  return call(() => apiFetch<unknown>("/v1/network/overview"), parseTrustOverview);
}

export function readTrustPerson(query: ResolveQuery): Promise<NetworkResult<PersonOutcome>> {
  const body = "waslaCode" in query ? { wasla_code: query.waslaCode } : { qr_token: query.qrToken };
  return call(
    () => apiFetch<unknown>("/v1/network/people", { method: "POST", body }),
    parsePersonOutcome,
  );
}

export async function readTrustCircle(circleId: string): Promise<NetworkResult<CircleOutcome>> {
  try {
    const raw = record(
      await apiFetch<unknown>(`/v1/network/circles/${encodeURIComponent(circleId)}`),
    );
    const parsed = parseCircleOutcome(raw === null ? null : { found: true, circle: raw.circle });
    return parsed === null ? { ok: false, failure: "malformed" } : { ok: true, value: parsed };
  } catch (error) {
    // دائرةٌ لا تظهرُ للسائلِ `404 CIRCLE_NOT_FOUND` واحدةٌ لكلِّ أسبابِها — تُقرأُ «لم يُعثر».
    if (error instanceof ApiError && error.code === "CIRCLE_NOT_FOUND")
      return { ok: true, value: { found: false } };
    return { ok: false, failure: failureOf(error) };
  }
}

/** نتيجةُ أمر: نجاحٌ، أو «لم يُعثر» المحايدة، أو رفضٌ معلومٌ من القائمة، أو فشل. */
export function commandOutcomeOf(body: unknown): CommandOutcome {
  const raw = record(body);
  if (raw?.ok === true) return { kind: "done" };
  if (raw?.found === false) return { kind: "not_found" };
  return { kind: "failed", failure: "malformed" };
}

export function commandFailureOf(error: unknown): CommandOutcome {
  if (error instanceof ApiError && (COMMAND_REJECTIONS as readonly string[]).includes(error.code))
    return { kind: "rejected", reason: error.code as CommandRejection };
  return { kind: "failed", failure: failureOf(error) };
}

export async function runTrustCommand(command: TrustCommand): Promise<CommandOutcome> {
  try {
    return commandOutcomeOf(
      await apiFetch<unknown>("/v1/network/commands", { method: "POST", body: command }),
    );
  } catch (error) {
    return commandFailureOf(error);
  }
}

export interface TrustNetworkApi {
  readonly overview: typeof readTrustOverview;
  readonly person: typeof readTrustPerson;
  readonly circle: typeof readTrustCircle;
  readonly command: typeof runTrustCommand;
}

export const TRUST_NETWORK_API: TrustNetworkApi = {
  overview: readTrustOverview,
  person: readTrustPerson,
  circle: readTrustCircle,
  command: runTrustCommand,
};
