/**
 * الغرض: `WR-49` — قراءاتُ لوحةِ العملاءِ في الإدارة: قائمةُ العملاءِ (الركّابِ) بحصيلةِ
 *   طلباتِهم وتقييمِهم، وصفحةُ العميلِ الواحدِ بملفِّه كاملاً وطلباتِه والتقييمَينِ في
 *   الاتّجاهَين — ما قيّمَه به السائقون (`driver_to_rider`) وما قيّمَ هو به السائقين
 *   (`rider_to_driver`) — وتذاكرِه ومَن أحالَه. قراءةٌ محضةٌ: لا كتابةَ هنا، والفعلُ
 *   الوحيدُ في الصفحةِ (الحظرُ) هو مسارُ `/admin/users/:id/blocked` القائمُ بدالّتِه
 *   الذرّيّةِ نفسِها.
 * الحالة: منفّذ فعلياً — أمرُ المالكِ 2026-11-11 (WR-49).
 * ينتمي إلى: apps/gateway/src/admin
 * يُستخدم من: `apps/gateway/src/routes/admin-ui.ts`
 * الحاكم: docs/adr/0007-layering.md — الاستعلامُ هنا والعرضُ في `apps/admin-dashboard`.
 *
 * لماذا استعلاماتٌ متوازيةٌ لا استعلامٌ بوصلاتٍ: ضمُّ الطلباتِ والتقييماتِ والتذاكرِ في
 * صفٍّ واحدٍ يضربُ صفوفَ أحدِها في الآخر فتكذبُ الحصيلة (نفسُ قاعدةِ صفحةِ السائق).
 * والمتوسّطُ المحسوبُ يستثني المُعلَّمَ كدالّةِ القاعدةِ (`recompute_rating_averages`)،
 * ويُعرَضُ المخزَّنُ بجوارِه فيظهرُ الانحرافُ ولا يُخفى.
 */

import type { Sql } from "../../../../packages/infrastructure/db/client.ts";
import type { CustomerDetail, CustomerRow } from "../../../admin-dashboard/src/index.ts";

/** حدودُ العرض: الأحدثُ لا الكلّ — والصفحةُ تقولُ ذلك صراحةً. */
export const CUSTOMERS_LIMIT = 100;
export const CUSTOMER_ORDERS_LIMIT = 30;
export const CUSTOMER_RATINGS_LIMIT = 50;
export const CUSTOMER_TICKETS_LIMIT = 20;

export const CUSTOMER_STATUS_VALUES = ["active", "blocked"] as const;

export interface CustomersQuery {
  readonly cityId: string | null;
  readonly search: string | null;
  /** `active` غيرُ محظورٍ · `blocked` محظور · `null` الكلّ. */
  readonly status: string | null;
  /** عملاءُ متوسّطُ تقييمِ السائقينَ لهم دونَ هذا الحدّ (null = بلا فلتر). */
  readonly lowBelow: number | null;
  readonly limit: number;
}

interface CustomerSqlRow {
  rider_id: string;
  user_id: string;
  full_name: string | null;
  telegram_id: string;
  telegram_username: string | null;
  phone: string | null;
  city_code: string;
  is_blocked: boolean;
  is_erased: boolean;
  also_driver: boolean;
  rating_average: number | null;
  rating_count: number;
  given_average: number | null;
  given_count: number;
  total_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  last_order_at: string | null;
  registered_at: string;
  total_count: number;
}

function toCustomerRow(row: CustomerSqlRow): CustomerRow {
  return {
    riderId: row.rider_id,
    userId: row.user_id,
    fullName: row.full_name,
    telegramId: row.telegram_id,
    telegramUsername: row.telegram_username,
    phone: row.phone,
    cityCode: row.city_code,
    isBlocked: row.is_blocked,
    isErased: row.is_erased,
    alsoDriver: row.also_driver,
    ratingAverage: row.rating_average,
    ratingCount: row.rating_count,
    givenAverage: row.given_average,
    givenCount: row.given_count,
    totalOrders: row.total_orders,
    completedOrders: row.completed_orders,
    cancelledOrders: row.cancelled_orders,
    lastOrderAt: row.last_order_at === null ? null : String(row.last_order_at),
    registeredAt: String(row.registered_at),
  };
}

/**
 * قائمةُ العملاء. «تقييمُ السائقينَ له» محسوبٌ الآنَ من `ratings` (غيرُ المُعلَّم)،
 * لا المخزَّنُ في `riders` — القائمةُ للمراجعةِ، والمراجعةُ على ما يستحقُّه العميلُ فعلاً.
 */
export async function listCustomers(
  sql: Sql,
  query: CustomersQuery,
): Promise<{ rows: readonly CustomerRow[]; total: number }> {
  const search = query.search === null || query.search.trim() === "" ? null : query.search.trim();
  const rows = await sql<CustomerSqlRow[]>`
    with base as (
      select r.id as rider_id, r.user_id, r.created_at as registered_at,
             u.full_name, u.telegram_id::text as telegram_id, u.telegram_username, u.phone,
             u.is_blocked, (u.erased_at is not null) as is_erased,
             c.code as city_code,
             (select count(*) from ratings x
               where x.ratee_user_id = r.user_id and x.direction = 'driver_to_rider'
                 and x.is_flagged = false)::int as rating_count,
             (select avg(x.stars)::float8 from ratings x
               where x.ratee_user_id = r.user_id and x.direction = 'driver_to_rider'
                 and x.is_flagged = false) as rating_average
        from riders r
        join users u on u.id = r.user_id
        join cities c on c.id = r.city_id
       where true
         ${query.cityId === null ? sql`` : sql`and r.city_id = ${query.cityId}::uuid`}
         ${
           query.status === "blocked"
             ? sql`and u.is_blocked`
             : query.status === "active"
               ? sql`and not u.is_blocked`
               : sql``
         }
         ${
           search === null
             ? sql``
             : sql`and (
                 u.full_name ilike ${`%${search}%`}
                 or u.phone ilike ${`%${search}%`}
                 or u.telegram_username ilike ${`%${search.replace(/^@/, "")}%`}
                 or u.telegram_id::text = ${search}
               )`
         }
    ),
    filtered as (
      select * from base
       where ${query.lowBelow === null ? sql`true` : sql`rating_average < ${query.lowBelow}::float8`}
    )
    select f.rider_id, f.user_id, f.full_name, f.telegram_id, f.telegram_username, f.phone,
           f.city_code, f.is_blocked, f.is_erased,
           exists (select 1 from drivers d where d.user_id = f.user_id) as also_driver,
           f.rating_average, f.rating_count,
           (select avg(x.stars)::float8 from ratings x
             where x.rater_user_id = f.user_id and x.direction = 'rider_to_driver') as given_average,
           (select count(*) from ratings x
             where x.rater_user_id = f.user_id and x.direction = 'rider_to_driver')::int as given_count,
           (select count(*) from orders o where o.rider_id = f.rider_id)::int as total_orders,
           (select count(*) from orders o
             where o.rider_id = f.rider_id and o.status = 'completed')::int as completed_orders,
           (select count(*) from orders o
             where o.rider_id = f.rider_id and o.status = 'cancelled')::int as cancelled_orders,
           (select max(o.created_at) from orders o where o.rider_id = f.rider_id) as last_order_at,
           f.registered_at,
           (select count(*) from filtered)::int as total_count
      from filtered f
     order by f.registered_at desc
     limit ${query.limit}
  `;
  return { total: rows[0]?.total_count ?? 0, rows: rows.map(toCustomerRow) };
}

/** أرقامُ الرأسِ في صفحةِ القائمة — على كلِّ العملاءِ في المدينةِ لا على المعروضِ وحدَه. */
export interface CustomersTotals {
  readonly total: number;
  readonly blocked: number;
  readonly withOrders: number;
  readonly averageReceived: number | null;
  readonly averageGiven: number | null;
}

export async function customersTotals(sql: Sql, cityId: string | null): Promise<CustomersTotals> {
  const rows = await sql<
    {
      total: number;
      blocked: number;
      with_orders: number;
      average_received: number | null;
      average_given: number | null;
    }[]
  >`
    select
      (select count(*) from riders r join users u on u.id = r.user_id
        where ${cityId === null ? sql`true` : sql`r.city_id = ${cityId}::uuid`})::int as total,
      (select count(*) from riders r join users u on u.id = r.user_id
        where u.is_blocked
          and ${cityId === null ? sql`true` : sql`r.city_id = ${cityId}::uuid`})::int as blocked,
      (select count(distinct o.rider_id) from orders o
        where ${cityId === null ? sql`true` : sql`o.city_id = ${cityId}::uuid`})::int as with_orders,
      (select avg(x.stars)::float8 from ratings x
        where x.direction = 'driver_to_rider' and x.is_flagged = false
          and ${cityId === null ? sql`true` : sql`x.city_id = ${cityId}::uuid`}) as average_received,
      (select avg(x.stars)::float8 from ratings x
        where x.direction = 'rider_to_driver' and x.is_flagged = false
          and ${cityId === null ? sql`true` : sql`x.city_id = ${cityId}::uuid`}) as average_given
  `;
  const row = rows[0];
  return {
    total: row?.total ?? 0,
    blocked: row?.blocked ?? 0,
    withOrders: row?.with_orders ?? 0,
    averageReceived: row?.average_received ?? null,
    averageGiven: row?.average_given ?? null,
  };
}

interface RatingSqlRow {
  rating_id: string;
  order_id: string;
  stars: number;
  comment: string | null;
  tags: string[] | null;
  is_flagged: boolean;
  created_at: string;
  driver_id: string | null;
  driver_name: string | null;
}

/**
 * العميلُ الواحد. `null` = لا عميلَ بهذا المعرّف (يُجيبُ المسارُ 404 لا صفحةً فارغة).
 */
export async function customerDetail(sql: Sql, riderId: string): Promise<CustomerDetail | null> {
  const [profileRows, orderRows, receivedRows, givenRows, ticketRows, placesRows, referralRows] =
    await Promise.all([
      sql<
        (CustomerSqlRow & {
          language_code: string;
          city_name_ar: string;
          stored_rating_average: number | null;
          stored_rating_count: number;
          flagged_received: number;
          active_orders: number;
          emergency_contact_name: string | null;
          emergency_contact_phone: string | null;
          offers_notifications_enabled: boolean;
          updates_notifications_enabled: boolean;
          driver_id: string | null;
        })[]
      >`
        select r.id as rider_id, r.user_id, r.created_at as registered_at,
               u.full_name, u.telegram_id::text as telegram_id, u.telegram_username, u.phone,
               u.language_code, u.is_blocked, (u.erased_at is not null) as is_erased,
               u.emergency_contact_name, u.emergency_contact_phone,
               u.offers_notifications_enabled, u.updates_notifications_enabled,
               c.code as city_code, c.name_ar as city_name_ar,
               r.rating_average::float8 as stored_rating_average,
               r.rating_count as stored_rating_count,
               (select d.id from drivers d where d.user_id = r.user_id limit 1) as driver_id,
               (select d.id is not null from drivers d where d.user_id = r.user_id limit 1)
                 is true as also_driver,
               (select count(*) from ratings x
                 where x.ratee_user_id = r.user_id and x.direction = 'driver_to_rider'
                   and x.is_flagged = false)::int as rating_count,
               (select avg(x.stars)::float8 from ratings x
                 where x.ratee_user_id = r.user_id and x.direction = 'driver_to_rider'
                   and x.is_flagged = false) as rating_average,
               (select count(*) from ratings x
                 where x.ratee_user_id = r.user_id and x.direction = 'driver_to_rider'
                   and x.is_flagged)::int as flagged_received,
               (select avg(x.stars)::float8 from ratings x
                 where x.rater_user_id = r.user_id and x.direction = 'rider_to_driver') as given_average,
               (select count(*) from ratings x
                 where x.rater_user_id = r.user_id and x.direction = 'rider_to_driver')::int
                 as given_count,
               (select count(*) from orders o where o.rider_id = r.id)::int as total_orders,
               (select count(*) from orders o
                 where o.rider_id = r.id and o.status = 'completed')::int as completed_orders,
               (select count(*) from orders o
                 where o.rider_id = r.id and o.status = 'cancelled')::int as cancelled_orders,
               (select count(*) from orders o
                 where o.rider_id = r.id
                   and o.status in ('searching', 'matched', 'in_progress', 'scheduled'))::int
                 as active_orders,
               (select max(o.created_at) from orders o where o.rider_id = r.id) as last_order_at,
               0::int as total_count
          from riders r
          join users u on u.id = r.user_id
          join cities c on c.id = r.city_id
         where r.id = ${riderId}::uuid
      `,
      sql<
        {
          order_id: string;
          service: string;
          status: string;
          pickup_label: string | null;
          dropoff_label: string | null;
          rider_offer_sar: number | null;
          created_at: string;
          completed_at: string | null;
          cancelled_reason: string | null;
          driver_id: string | null;
          driver_name: string | null;
          stars_from_driver: number | null;
          stars_to_driver: number | null;
        }[]
      >`
        select o.id as order_id, o.service::text as service, o.status::text as status,
               o.pickup_label, o.dropoff_label, o.rider_offer_sar,
               o.created_at, o.completed_at, o.cancelled_reason,
               o.assigned_driver_id as driver_id, du.full_name as driver_name,
               (select x.stars from ratings x
                 where x.order_id = o.id and x.direction = 'driver_to_rider' limit 1)
                 as stars_from_driver,
               (select x.stars from ratings x
                 where x.order_id = o.id and x.direction = 'rider_to_driver' limit 1)
                 as stars_to_driver
          from orders o
          left join drivers d on d.id = o.assigned_driver_id
          left join users du on du.id = d.user_id
         where o.rider_id = ${riderId}::uuid
         order by o.created_at desc
         limit ${CUSTOMER_ORDERS_LIMIT}
      `,
      // تقييمُ السائقينَ للعميل: المُقيِّمُ سائقٌ، والمُقيَّمُ صاحبُ هذا الحساب.
      sql<RatingSqlRow[]>`
        select x.id as rating_id, x.order_id, x.stars, x.comment, x.tags, x.is_flagged,
               x.created_at, d.id as driver_id, ru.full_name as driver_name
          from ratings x
          join riders r on r.user_id = x.ratee_user_id
          left join users ru on ru.id = x.rater_user_id
          left join drivers d on d.user_id = x.rater_user_id
         where r.id = ${riderId}::uuid and x.direction = 'driver_to_rider'
         order by x.created_at desc
         limit ${CUSTOMER_RATINGS_LIMIT}
      `,
      // تقييمُ العميلِ للسائقين: المُقيِّمُ صاحبُ الحساب، والمُقيَّمُ سائق.
      sql<RatingSqlRow[]>`
        select x.id as rating_id, x.order_id, x.stars, x.comment, x.tags, x.is_flagged,
               x.created_at, d.id as driver_id, eu.full_name as driver_name
          from ratings x
          join riders r on r.user_id = x.rater_user_id
          left join users eu on eu.id = x.ratee_user_id
          left join drivers d on d.user_id = x.ratee_user_id
         where r.id = ${riderId}::uuid and x.direction = 'rider_to_driver'
         order by x.created_at desc
         limit ${CUSTOMER_RATINGS_LIMIT}
      `,
      sql<
        {
          ticket_id: string;
          type: string;
          status: string;
          message: string;
          order_id: string | null;
          created_at: string;
          resolution: string | null;
        }[]
      >`
        select t.id as ticket_id, t.type::text as type, t.status::text as status, t.message,
               t.order_id, t.created_at, t.resolution
          from support_tickets t
         where t.rider_id = ${riderId}::uuid
         order by t.created_at desc
         limit ${CUSTOMER_TICKETS_LIMIT}
      `,
      sql<{ kind: string; label: string }[]>`
        select p.kind, p.label
          from saved_places p
          join riders r on r.user_id = p.user_id
         where r.id = ${riderId}::uuid
         order by p.created_at
      `,
      sql<
        {
          marketer_name: string;
          code: string;
          source: string;
          status: string;
          attributed_at: string;
        }[]
      >`
        select m.full_name as marketer_name, a.code, a.source::text as source,
               a.status::text as status, a.attributed_at
          from referral_attributions a
          join riders r on r.user_id = a.user_id
          join referral_marketers m on m.id = a.marketer_id
         where r.id = ${riderId}::uuid
         order by a.attributed_at desc
         limit 1
      `,
    ]);

  const row = profileRows[0];
  if (row === undefined) return null;

  const toRating = (x: RatingSqlRow) => ({
    ratingId: x.rating_id,
    orderId: x.order_id,
    stars: x.stars,
    comment: x.comment,
    tags: x.tags ?? [],
    isFlagged: x.is_flagged,
    createdAt: String(x.created_at),
    driverId: x.driver_id,
    driverName: x.driver_name,
  });

  const referral = referralRows[0];
  return {
    profile: {
      ...toCustomerRow(row),
      languageCode: row.language_code,
      cityNameAr: row.city_name_ar,
      driverId: row.driver_id,
      storedRatingAverage: row.stored_rating_average,
      storedRatingCount: row.stored_rating_count,
      flaggedReceived: row.flagged_received,
      activeOrders: row.active_orders,
      emergencyContactName: row.emergency_contact_name,
      emergencyContactPhone: row.emergency_contact_phone,
      offersNotifications: row.offers_notifications_enabled,
      updatesNotifications: row.updates_notifications_enabled,
      savedPlaces: placesRows.map((p) => ({ kind: p.kind, label: p.label })),
      referral:
        referral === undefined
          ? null
          : {
              marketerName: referral.marketer_name,
              code: referral.code,
              source: referral.source,
              status: referral.status,
              attributedAt: String(referral.attributed_at),
            },
    },
    orders: orderRows.map((o) => ({
      orderId: o.order_id,
      service: o.service,
      status: o.status,
      pickupLabel: o.pickup_label,
      dropoffLabel: o.dropoff_label,
      offerSar: o.rider_offer_sar,
      createdAt: String(o.created_at),
      completedAt: o.completed_at === null ? null : String(o.completed_at),
      cancelledReason: o.cancelled_reason,
      driverId: o.driver_id,
      driverName: o.driver_name,
      starsFromDriver: o.stars_from_driver,
      starsToDriver: o.stars_to_driver,
    })),
    ratingsReceived: receivedRows.map(toRating),
    ratingsGiven: givenRows.map(toRating),
    tickets: ticketRows.map((t) => ({
      ticketId: t.ticket_id,
      type: t.type,
      status: t.status,
      message: t.message,
      orderId: t.order_id,
      createdAt: String(t.created_at),
      resolution: t.resolution,
    })),
  };
}
