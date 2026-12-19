/**
 * الغرض: يثبتُ على PostgreSQL حقيقيٍّ كتالوجَ القدرةِ (WR-89) وربطَ الحجزِ به وإعادةَ
 *   الحجزِ الذرّيّة (WR-90): أنواعٌ تُضافُ بالبياناتِ بلا هجرة، وسماتٌ تُحكَمُ في القاعدةِ
 *   بتكافؤٍ معَ نسخةِ النطاق، وحجزُ العرضِ تحتَ التزامنِ لا يُثبِّتُ إلّا واحدًا، وإعادةُ
 *   الحجزِ الفاشلةُ تتركُ القديمَ كما كان.
 * الحالة: منفّذ فعلياً — يُشغَّلُ في CI على قاعدةِ PostgreSQL، ويُتخطّى محليًّا بلا
 *   `TEST_DATABASE_URL` (مُسجَّلٌ في `scripts/lib/skip-registry.ts`).
 * ينتمي إلى: tests/integration
 *
 * ## كيف يُقاسُ التزامنُ فعلًا
 *   كلُّ طلبٍ متوازٍ يفتحُ اتّصالَه المستقلَّ (`max: 1`) فيصيرُ له backendٌ في الخادم؛
 *   ويُعادُ السباقُ جولاتٍ لأنَّ نجاحَ جولةٍ واحدةٍ قد يكونُ تسلسلًا صدفة.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type {
  CatalogFailure,
  CatalogRepository,
} from "../../packages/application/catalog/ports.ts";
import {
  type AttributeSpec,
  attributeSpecError,
  attributesError,
  canTransitionOffering,
  OFFERING_STATUSES,
  type OfferingStatus,
} from "../../packages/domain/catalog/service-catalog.ts";
import { createPostgresCatalogRepository } from "../../packages/infrastructure/catalog/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import type { Result } from "../../packages/shared/result/index.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

/** البذرةُ المعتمدةُ لكلِّ مدينة (WR-89 + توسعةُ Discover 2026-12-19). */
const SEEDED_KINDS = [
  "car",
  "van",
  "bus",
  "motorcycle",
  "bicycle",
  "pickup_truck",
  "delivery_van",
  "truck",
  "flatbed",
  "heavy_equipment",
  "tire_service",
  "battery_jumpstart",
  "plumber",
  "electrician",
  "ac_maintenance",
  "ev_charging",
  "mobile_car_wash",
  "staff_shuttle",
] as const;

const HOUR_MS = 3_600_000;
const DAY_START = Date.UTC(2026, 11, 21, 6, 0, 0);
const at = (hours: number): Date => new Date(DAY_START + hours * HOUR_MS);
const uniqueCode = (prefix: string): string =>
  `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;

let sql: Sql;
let catalog: CatalogRepository;
let cityId = "";
let otherCityId = "";

function requiredUrl(): string {
  if (DATABASE_URL === undefined) throw new Error("TEST_DATABASE_URL missing");
  return DATABASE_URL;
}

/** اتّصالٌ مستقلٌّ لكلِّ طلبٍ — وإلّا قِيسَ الترتيبُ لا التزامن. */
async function withConnection<T>(run: (repository: CatalogRepository) => Promise<T>): Promise<T> {
  const connection = createSql({ connectionString: requiredUrl(), max: 1 });
  try {
    return await run(createPostgresCatalogRepository(connection));
  } finally {
    await connection.end();
  }
}

function unwrap<T>(result: Result<T, CatalogFailure>): T {
  if (!result.ok) throw new Error(`unexpected failure: ${result.error.code}`);
  return result.value;
}

function failCode<T>(result: Result<T, CatalogFailure>): string {
  return result.ok ? "OK" : result.error.code;
}

const TRUCK_SPEC: AttributeSpec = {
  payload_kg: { type: "number", min: 1, max: 40000, required: true },
  axles: { type: "integer", min: 2, max: 6 },
  equipment: { type: "enum_set", values: ["lift", "crane"] },
  covered: { type: "boolean" },
};

/** نوعٌ جديدٌ بلا هجرة، ثمّ عرضٌ منشورٌ له نافذةُ توفّرٍ 06:00–18:00. */
async function publishedOffering(kindCode?: string): Promise<{ id: string; kind: string }> {
  const kind = kindCode ?? uniqueCode("kind");
  if (kindCode === undefined) {
    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "cargo",
        labelAr: "شاحنة اختبار",
        attributeSpec: TRUCK_SPEC,
        bookable: true,
        isActive: true,
      }),
    );
  }
  const offering = unwrap(
    await catalog.createOffering({
      cityId,
      providerRef: "prov-a",
      kindCode: kind,
      attributes: { payload_kg: 5000, equipment: ["lift"] },
    }),
  );
  unwrap(await catalog.setOfferingStatus(offering.id, "prov-a", "published"));
  unwrap(
    await catalog.addOfferingAvailability({
      offeringId: offering.id,
      providerRef: "prov-a",
      startsAt: at(0),
      endsAt: at(12),
    }),
  );
  return { id: offering.id, kind };
}

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL });
  catalog = createPostgresCatalogRepository(sql);
  const cities = await sql<{ id: string }[]>`select id from cities order by code limit 2`;
  if (cities.length < 2 || !cities[0] || !cities[1]) throw new Error("two cities required");
  cityId = cities[0].id;
  otherCityId = cities[1].id;
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

describeIf("WR-89 — كتالوجُ القدرةِ على قاعدةٍ حقيقيّة", () => {
  it("البذرةُ لكلِّ مدينة: ستّةُ مجالاتٍ وثمانيةَ عشرَ نوعًا، ومواصفاتُها صالحةٌ بحكمِ النطاق", async () => {
    const counts = await sql<{ cities: number; domains: number; kinds: number }[]>`
      select (select count(*)::int from cities) as cities,
             (select count(*)::int from (select city_id from service_domains
                group by city_id having count(*) >= 6) t) as domains,
             (select count(*)::int from (select city_id from service_kinds
                where code = any(${[...SEEDED_KINDS]}::text[])
                group by city_id having count(*) = ${SEEDED_KINDS.length}) t) as kinds`;
    expect(counts[0]?.domains).toBe(counts[0]?.cities);
    expect(counts[0]?.kinds).toBe(counts[0]?.cities);

    const specs = await sql<{ code: string; attribute_spec: unknown }[]>`
      select code, attribute_spec from service_kinds where city_id = ${cityId}::uuid`;
    for (const row of specs) expect(attributeSpecError(row.attribute_spec)).toBeNull();

    // مدينةٌ تُنشأُ بعدَ الهجرةِ تُبذَرُ لحظةَ الإنشاءِ بالمُنبِّه، وتُحذَفُ بكتالوجِها ما لم تكن لها عروض.
    const probeCode = `ZC${crypto.randomUUID().replaceAll("-", "").slice(0, 4).toUpperCase()}`;
    const probe = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${probeCode}, 'مدينة اختبار', 'Probe city', false) returning id`;
    const probeId = probe[0]?.id ?? "";
    try {
      const seeded = await sql<{ domains: number; kinds: number }[]>`
        select (select count(*)::int from service_domains where city_id = ${probeId}::uuid) as domains,
               (select count(*)::int from service_kinds where city_id = ${probeId}::uuid) as kinds`;
      expect(seeded[0]).toEqual({ domains: 6, kinds: SEEDED_KINDS.length });
    } finally {
      await sql`delete from cities where id = ${probeId}::uuid`;
    }
    const left = await sql<{ n: number }[]>`
      select count(*)::int as n from service_kinds where city_id = ${probeId}::uuid`;
    expect(left[0]?.n).toBe(0);
  });

  it("Discover لا يقتصرُ على نموذجٍ واحد: سيّارةٌ وتوصيلٌ ودرّاجةٌ وشاحنةٌ وحافلةٌ ومعدّاتٌ وخدمةٌ متخصّصةٌ وأسطولٌ في كلِّ مدينة", async () => {
    // كلُّ فئةٍ طلبَها المالكُ نوعٌ مبذورٌ قابلٌ للحجزِ في مجالِه، لكلِّ مدينةٍ قائمة.
    const required: readonly (readonly [category: string, code: string, domain: string])[] = [
      ["cars", "car", "people_mobility"],
      ["buses", "bus", "people_mobility"],
      ["delivery vehicles", "delivery_van", "cargo"],
      ["bikes", "motorcycle", "cargo"],
      ["bikes", "bicycle", "cargo"],
      ["trucks", "truck", "cargo"],
      ["equipment", "heavy_equipment", "vehicle_assist"],
      ["specialised services", "tire_service", "vehicle_assist"],
      ["specialised services", "mobile_car_wash", "vehicle_energy"],
      ["companies / fleets", "staff_shuttle", "fleet"],
    ];
    const rows = await sql<{ code: string; domain_code: string; cities: number }[]>`
      select code, domain_code, count(distinct city_id)::int as cities
        from service_kinds
       where code = any(${required.map(([, code]) => code)}::text[]) and is_active and bookable
       group by code, domain_code`;
    const [{ n: cityCount } = { n: 0 }] = await sql<{ n: number }[]>`
      select count(*)::int as n from cities`;
    const missing = required
      .filter(([, code, domain]) => {
        const row = rows.find((r) => r.code === code);
        return row === undefined || row.domain_code !== domain || row.cities !== cityCount;
      })
      .map(([category, code, domain]) => `${category}: ${domain}/${code}`);
    expect(missing).toEqual([]);

    // المجالُ المؤسسيُّ لم يَعُد فارغًا: لكلِّ مجالٍ مبذورٍ نوعٌ واحدٌ على الأقلّ.
    const empty = await sql<{ code: string }[]>`
      select d.code from service_domains d
       where d.city_id = ${cityId}::uuid
         and not exists (select 1 from service_kinds k
                          where k.city_id = d.city_id and k.domain_code = d.code)`;
    expect(empty.map((row) => row.code)).toEqual([]);

    // المعدّاتُ تُوصَفُ بسماتِها لا بنوعٍ لكلِّ آلة: عرضٌ بلا نوعِ المعدّةِ يُرفَض.
    const [spec] = await sql<{ attribute_spec: AttributeSpec }[]>`
      select attribute_spec from service_kinds
       where city_id = ${cityId}::uuid and code = 'heavy_equipment'`;
    expect(spec).toBeDefined();
    expect(attributesError(spec?.attribute_spec as AttributeSpec, {})).not.toBeNull();
    expect(
      attributesError(spec?.attribute_spec as AttributeSpec, { equipment_type: ["forklift"] }),
    ).toBeNull();
  });

  it("تكافؤُ لغةِ السمات: حكمُ القاعدةِ يطابقُ حكمَ النطاقِ في كلِّ حالة", async () => {
    const cases: { spec: unknown; attrs: unknown | null }[] = [
      { spec: TRUCK_SPEC, attrs: { payload_kg: 10 } },
      { spec: TRUCK_SPEC, attrs: {} },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 0 } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 40000.5 } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12.5, axles: 3 } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, axles: 3.5 } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, axles: 3.0 } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: "12" } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, color: "red" } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, equipment: [] } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, equipment: ["lift", "crane"] } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, equipment: ["lift", "lift"] } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, equipment: ["boat"] } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, equipment: "lift" } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, covered: true } },
      { spec: TRUCK_SPEC, attrs: { payload_kg: 12, covered: 1 } },
      { spec: TRUCK_SPEC, attrs: [] },
      { spec: TRUCK_SPEC, attrs: null },
      { spec: {}, attrs: {} },
      { spec: {}, attrs: { any: 1 } },
      { spec: [], attrs: null },
      { spec: { Bad: { type: "integer" } }, attrs: null },
      { spec: { a: { type: "string" } }, attrs: null },
      { spec: { a: { type: "integer", min: 5, max: 1 } }, attrs: null },
      { spec: { a: { type: "integer", min: "1" } }, attrs: null },
      { spec: { a: { type: "integer", required: "yes" } }, attrs: null },
      { spec: { a: { type: "enum_set", values: [] } }, attrs: null },
      { spec: { a: { type: "enum_set", values: ["Ok"] } }, attrs: null },
      { spec: { a: { type: "enum_set", values: [1] } }, attrs: null },
      { spec: { a: { type: "boolean", min: 3 } }, attrs: { a: false } },
      { spec: { a: "integer" }, attrs: null },
    ];
    for (const { spec, attrs } of cases) {
      const rows =
        attrs === null
          ? await sql<{ error: string | null }[]>`
              select service_attributes_error(${sql.json(spec as never)}::jsonb, null) as error`
          : await sql<{ error: string | null }[]>`
              select service_attributes_error(${sql.json(spec as never)}::jsonb,
                ${sql.json(attrs as never)}::jsonb) as error`;
      const domain = attrs === null ? attributeSpecError(spec) : attributesError(spec, attrs);
      expect({ spec, attrs, error: rows[0]?.error ?? null }).toEqual({
        spec,
        attrs,
        error: domain,
      });
    }
  });

  it("نوعٌ جديدٌ بالبياناتِ بلا هجرة، ومواصفةٌ تضيقُ بعدَ الإنشاءِ تمنعُ النشر، والمدينةُ عازلة", async () => {
    const kind = uniqueCode("tow");
    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "vehicle_assist",
        labelAr: "ونش سحب",
        attributeSpec: { max_vehicle_kg: { type: "number", min: 1, max: 9000 } },
        bookable: true,
        isActive: true,
      }),
    );
    const draft = unwrap(
      await catalog.createOffering({ cityId, providerRef: "p1", kindCode: kind, attributes: {} }),
    );
    expect(draft.status).toBe("draft");
    expect(draft.resourceRef).toBe(`offering:${draft.id}`);

    // النوعُ غيرُ موجودٍ في المدينةِ الأخرى: الكتالوجُ لكلِّ مدينة.
    const elsewhere = await catalog.createOffering({
      cityId: otherCityId,
      providerRef: "p1",
      kindCode: kind,
      attributes: {},
    });
    expect(failCode(elsewhere)).toBe("UNKNOWN_KIND");

    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "vehicle_assist",
        labelAr: "ونش سحب",
        attributeSpec: { max_vehicle_kg: { type: "number", min: 1, max: 9000, required: true } },
        bookable: true,
        isActive: true,
      }),
    );
    expect(failCode(await catalog.setOfferingStatus(draft.id, "p1", "published"))).toBe(
      "INVALID_ATTRIBUTES",
    );
    expect(
      failCode(
        await catalog.upsertKind({
          cityId,
          code: kind,
          domainCode: "no_such_domain",
          labelAr: "x",
          attributeSpec: {},
          bookable: true,
          isActive: true,
        }),
      ),
    ).toBe("UNKNOWN_DOMAIN");
  });

  it("آلةُ حالةِ العرض: المزوّدُ وحدَه يُغيِّر، والأرشيفُ نهائيّ، والنوعُ المعطَّلُ لا يُنشَر", async () => {
    const { id, kind } = await publishedOffering();
    expect(failCode(await catalog.setOfferingStatus(id, "intruder", "paused"))).toBe(
      "OFFERING_PROVIDER_MISMATCH",
    );
    expect(failCode(await catalog.setOfferingStatus(id, "prov-a", "draft"))).toBe(
      "ILLEGAL_OFFERING_TRANSITION",
    );
    const same = unwrap(await catalog.setOfferingStatus(id, "prov-a", "published"));
    expect(same.changed).toBe(false);
    unwrap(await catalog.setOfferingStatus(id, "prov-a", "paused"));

    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "cargo",
        labelAr: "شاحنة اختبار",
        attributeSpec: TRUCK_SPEC,
        bookable: true,
        isActive: false,
      }),
    );
    expect(failCode(await catalog.setOfferingStatus(id, "prov-a", "published"))).toBe(
      "KIND_INACTIVE",
    );
    unwrap(await catalog.setOfferingStatus(id, "prov-a", "archived"));
    expect(failCode(await catalog.setOfferingStatus(id, "prov-a", "published"))).toBe(
      "ILLEGAL_OFFERING_TRANSITION",
    );
    expect(
      failCode(
        await catalog.addOfferingAvailability({
          offeringId: id,
          providerRef: "prov-a",
          startsAt: at(20),
          endsAt: at(22),
        }),
      ),
    ).toBe("OFFERING_NOT_BOOKABLE");
  });

  it("تكافؤُ آلةِ الحالة: كلُّ انتقالٍ من ستّةَ عشرَ يحكمُه الطرفانِ حكمًا واحدًا", async () => {
    const { kind } = await publishedOffering();
    const pathTo: Record<OfferingStatus, readonly OfferingStatus[]> = {
      draft: [],
      published: ["published"],
      paused: ["published", "paused"],
      archived: ["archived"],
    };
    for (const from of OFFERING_STATUSES) {
      for (const to of OFFERING_STATUSES) {
        const offering = unwrap(
          await catalog.createOffering({
            cityId,
            providerRef: "prov-a",
            kindCode: kind,
            attributes: { payload_kg: 10 },
          }),
        );
        for (const step of pathTo[from])
          unwrap(await catalog.setOfferingStatus(offering.id, "prov-a", step));
        const result = await catalog.setOfferingStatus(offering.id, "prov-a", to);
        const expected =
          from === to
            ? "OK"
            : canTransitionOffering(from, to)
              ? "OK"
              : "ILLEGAL_OFFERING_TRANSITION";
        expect({ from, to, got: failCode(result) }).toEqual({ from, to, got: expected });
        if (result.ok) expect(result.value.changed).toBe(from !== to);
      }
    }
  });

  it("حجزُ العرض: غيرُ المنشورِ مرفوض، والمفتاحُ نفسُه إعادةٌ مطابقة، ولعرضٍ آخرَ تعارض", async () => {
    const a = await publishedOffering();
    const b = await publishedOffering(a.kind);
    const key = crypto.randomUUID();
    const first = unwrap(
      await catalog.bookOffering({
        offeringId: a.id,
        startsAt: at(1),
        endsAt: at(2),
        idempotencyKey: key,
      }),
    );
    expect(first.created).toBe(true);
    expect(first.linked.offeringId).toBe(a.id);
    expect(first.linked.booking.resourceRef).toBe(`offering:${a.id}`);
    expect(first.linked.booking.status).toBe("requested");

    const replay = unwrap(
      await catalog.bookOffering({
        offeringId: a.id,
        startsAt: at(1),
        endsAt: at(2),
        idempotencyKey: key,
      }),
    );
    expect(replay.created).toBe(false);
    expect(replay.linked.booking.id).toBe(first.linked.booking.id);

    const crossed = await catalog.bookOffering({
      offeringId: b.id,
      startsAt: at(1),
      endsAt: at(2),
      idempotencyKey: key,
    });
    expect(failCode(crossed)).toBe("IDEMPOTENCY_CONFLICT");

    unwrap(await catalog.setOfferingStatus(b.id, "prov-a", "paused"));
    const paused = await catalog.bookOffering({
      offeringId: b.id,
      startsAt: at(3),
      endsAt: at(4),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(failCode(paused)).toBe("OFFERING_NOT_BOOKABLE");
    const outside = await catalog.bookOffering({
      offeringId: a.id,
      startsAt: at(11),
      endsAt: at(13),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(failCode(outside)).toBe("OUTSIDE_AVAILABILITY");

    const rows = await sql<{ n: number }[]>`
      select count(*)::int as n from bookings where idempotency_key = ${key}`;
    expect(rows[0]?.n).toBe(1);
  });

  it("تحتَ الحمل: ستُّ جولاتٍ × عشرةُ حجوزاتٍ متداخلةٍ لعرضٍ واحد ⇒ واحدٌ يثبتُ والباقي BOOKING_OVERLAP", async () => {
    const { id } = await publishedOffering();
    for (let round = 0; round < 6; round += 1) {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          withConnection((repo) =>
            repo.bookOffering({
              offeringId: id,
              startsAt: at(round + 0.25 * (i % 2)),
              endsAt: at(round + 0.75),
              idempotencyKey: crypto.randomUUID(),
            }),
          ),
        ),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map(failCode)).toEqual(Array(9).fill("BOOKING_OVERLAP"));
    }
    const overlaps = await sql<{ n: number }[]>`
      select count(*)::int as n from bookings x join bookings y
        on x.resource_ref = y.resource_ref and x.city_id = y.city_id and x.id < y.id
       and x.status in ('requested','confirmed') and y.status in ('requested','confirmed')
       and tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(y.starts_at, y.ends_at, '[)')
       where x.resource_ref = ${`offering:${id}`}`;
    expect(overlaps[0]?.n).toBe(0);
  });

  it("إعادةُ الحجز: إلى فترةٍ تتداخلُ معَ القديمِ تنجحُ ذرّيًّا، والفاشلةُ تتركُ القديمَ كما كان", async () => {
    const { id } = await publishedOffering();
    const original = unwrap(
      await catalog.bookOffering({
        offeringId: id,
        startsAt: at(1),
        endsAt: at(3),
        idempotencyKey: crypto.randomUUID(),
      }),
    ).linked.booking;
    const blocker = unwrap(
      await catalog.bookOffering({
        offeringId: id,
        startsAt: at(5),
        endsAt: at(6),
        idempotencyKey: crypto.randomUUID(),
      }),
    ).linked.booking;

    for (const [startsAt, endsAt, expected] of [
      [at(5), at(7), "BOOKING_OVERLAP"],
      [at(11), at(13), "OUTSIDE_AVAILABILITY"],
    ] as const) {
      const failed = await catalog.rescheduleBooking({
        bookingId: original.id,
        startsAt,
        endsAt,
        idempotencyKey: crypto.randomUUID(),
      });
      expect(failCode(failed)).toBe(expected);
      const rows = await sql<{ status: string; n: number }[]>`
        select (select status from bookings where id = ${original.id}::uuid) as status,
               (select count(*)::int from bookings where rebooked_from = ${original.id}::uuid) as n`;
      expect(rows[0]).toEqual({ status: "requested", n: 0 });
    }

    const key = crypto.randomUUID();
    const moved = unwrap(
      await catalog.rescheduleBooking({
        bookingId: original.id,
        startsAt: at(2),
        endsAt: at(4),
        idempotencyKey: key,
      }),
    );
    expect(moved.created).toBe(true);
    expect(moved.previous?.status).toBe("cancelled");
    expect(moved.linked.rebookedFrom).toBe(original.id);
    expect(moved.linked.offeringId).toBe(id);
    expect(moved.linked.booking.status).toBe("requested");

    const replay = unwrap(
      await catalog.rescheduleBooking({
        bookingId: original.id,
        startsAt: at(2),
        endsAt: at(4),
        idempotencyKey: key,
      }),
    );
    expect(replay.created).toBe(false);
    expect(replay.linked.booking.id).toBe(moved.linked.booking.id);
    expect(
      failCode(
        await catalog.rescheduleBooking({
          bookingId: original.id,
          startsAt: at(2),
          endsAt: at(5),
          idempotencyKey: key,
        }),
      ),
    ).toBe("IDEMPOTENCY_CONFLICT");
    expect(
      failCode(
        await catalog.rescheduleBooking({
          bookingId: original.id,
          startsAt: at(7),
          endsAt: at(8),
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    ).toBe("ILLEGAL_TRANSITION");

    unwrap(await catalog.setOfferingStatus(id, "prov-a", "paused"));
    expect(
      failCode(
        await catalog.rescheduleBooking({
          bookingId: blocker.id,
          startsAt: at(7),
          endsAt: at(8),
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    ).toBe("OFFERING_NOT_BOOKABLE");
  });

  it("إعاداتُ حجزٍ متزامنةٌ للحجزِ نفسِه: بمفاتيحَ مختلفةٍ واحدةٌ تنجح، وبالمفتاحِ نفسِه صفٌّ واحد", async () => {
    const { id } = await publishedOffering();
    for (let round = 0; round < 4; round += 1) {
      const base = unwrap(
        await catalog.bookOffering({
          offeringId: id,
          startsAt: at(round * 2),
          endsAt: at(round * 2 + 1),
          idempotencyKey: crypto.randomUUID(),
        }),
      ).linked.booking;
      const sharedKey = round % 2 === 0 ? crypto.randomUUID() : null;
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          withConnection((repo) =>
            repo.rescheduleBooking({
              bookingId: base.id,
              startsAt: at(round * 2 + 0.5),
              endsAt: at(round * 2 + 1.5),
              idempotencyKey: sharedKey ?? crypto.randomUUID(),
            }),
          ),
        ),
      );
      if (sharedKey === null) {
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        expect(results.filter((r) => !r.ok).map(failCode)).toEqual(
          Array(7).fill("ILLEGAL_TRANSITION"),
        );
      } else {
        expect(results.every((r) => r.ok)).toBe(true);
        const created = results.filter((r) => r.ok && r.value.created);
        expect(created).toHaveLength(1);
      }
      const rows = await sql<{ n: number; active: number }[]>`
        select (select count(*)::int from bookings where rebooked_from = ${base.id}::uuid) as n,
               (select count(*)::int from bookings
                 where resource_ref = ${`offering:${id}`} and status in ('requested','confirmed')
                   and tstzrange(starts_at, ends_at, '[)') && tstzrange(${at(round * 2).toISOString()}::timestamptz,
                       ${at(round * 2 + 1.5).toISOString()}::timestamptz, '[)')) as active`;
      expect(rows[0]).toEqual({ n: 1, active: 1 });
    }
  });

  it("إعادةُ حجزٍ تُحرِّرُ فترةً بينما يتسابقُ عليها إنشاءاتٌ جديدة ⇒ لا تداخلَ ولا STORE_ERROR", async () => {
    const { id } = await publishedOffering();
    for (let round = 0; round < 4; round += 1) {
      const base = unwrap(
        await catalog.bookOffering({
          offeringId: id,
          startsAt: at(round * 2),
          endsAt: at(round * 2 + 1),
          idempotencyKey: crypto.randomUUID(),
        }),
      ).linked.booking;
      const tasks: Promise<Result<unknown, CatalogFailure>>[] = [
        withConnection((repo) =>
          repo.rescheduleBooking({
            bookingId: base.id,
            startsAt: at(round * 2 + 1),
            endsAt: at(round * 2 + 2),
            idempotencyKey: crypto.randomUUID(),
          }),
        ),
      ];
      for (let i = 0; i < 6; i += 1) {
        tasks.push(
          withConnection((repo) =>
            repo.bookOffering({
              offeringId: id,
              startsAt: at(round * 2 + (i % 2 === 0 ? 0 : 1)),
              endsAt: at(round * 2 + (i % 2 === 0 ? 1 : 2)),
              idempotencyKey: crypto.randomUUID(),
            }),
          ),
        );
      }
      const results = await Promise.all(tasks);
      for (const r of results) {
        expect(["OK", "BOOKING_OVERLAP", "ILLEGAL_TRANSITION"]).toContain(failCode(r));
      }
    }
    const overlaps = await sql<{ n: number }[]>`
      select count(*)::int as n from bookings x join bookings y
        on x.resource_ref = y.resource_ref and x.city_id = y.city_id and x.id < y.id
       and x.status in ('requested','confirmed') and y.status in ('requested','confirmed')
       and tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(y.starts_at, y.ends_at, '[)')
       where x.resource_ref = ${`offering:${id}`}`;
    expect(overlaps[0]?.n).toBe(0);
  });

  it("الإيقافُ والحجزُ متزامنان: كلُّ نتيجةٍ نجاحٌ أو OFFERING_NOT_BOOKABLE، ولا حجزَ بعدَ تثبيتِ الإيقاف", async () => {
    for (let round = 0; round < 4; round += 1) {
      const { id } = await publishedOffering();
      const books = Array.from({ length: 6 }, (_, i) =>
        withConnection((repo) =>
          repo.bookOffering({
            offeringId: id,
            startsAt: at(i),
            endsAt: at(i + 1),
            idempotencyKey: crypto.randomUUID(),
          }),
        ),
      );
      const pause = withConnection((repo) => repo.setOfferingStatus(id, "prov-a", "paused"));
      const results = await Promise.all(books);
      unwrap(await pause);
      for (const r of results) expect(["OK", "OFFERING_NOT_BOOKABLE"]).toContain(failCode(r));
      const after = await catalog.bookOffering({
        offeringId: id,
        startsAt: at(8),
        endsAt: at(9),
        idempotencyKey: crypto.randomUUID(),
      });
      expect(failCode(after)).toBe("OFFERING_NOT_BOOKABLE");
    }
  });

  it("الاستكشاف: المنشورُ لنوعٍ مفعَّلٍ وحدَه، بلا مرجعِ المزوّد، وصفحاتٌ بمؤشّرٍ بلا تكرارٍ ولا تخطٍّ", async () => {
    const kind = uniqueCode("explore");
    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "fleet",
        labelAr: "حافلة أسطول",
        attributeSpec: { seats: { type: "integer", min: 1, max: 60, required: true } },
        bookable: true,
        isActive: true,
      }),
    );
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const o = unwrap(
        await catalog.createOffering({
          cityId,
          providerRef: "fleet-1",
          kindCode: kind,
          attributes: { seats: 10 + i },
        }),
      );
      unwrap(await catalog.setOfferingStatus(o.id, "fleet-1", "published"));
      ids.push(o.id);
    }
    unwrap(
      await catalog.createOffering({
        cityId,
        providerRef: "fleet-1",
        kindCode: kind,
        attributes: { seats: 3 },
      }),
    );

    const seen: string[] = [];
    let afterId: string | undefined;
    for (let page = 0; page < 4; page += 1) {
      const items = unwrap(
        await catalog.searchOfferings({
          cityId,
          kindCode: kind,
          limit: 2,
          ...(afterId === undefined ? {} : { afterId }),
        }),
      );
      if (items.length === 0) break;
      for (const item of items) {
        expect(item.domainCode).toBe("fleet");
        expect("providerRef" in item).toBe(false);
      }
      seen.push(...items.map((i) => i.id));
      afterId = items.at(-1)?.id;
    }
    expect(seen).toEqual([...ids].reverse());

    const byDomain = unwrap(
      await catalog.searchOfferings({ cityId, domainCode: "fleet", limit: 100 }),
    );
    expect(ids.every((id) => byDomain.some((item) => item.id === id))).toBe(true);
    const elsewhere = unwrap(
      await catalog.searchOfferings({ cityId: otherCityId, kindCode: kind, limit: 10 }),
    );
    expect(elsewhere).toHaveLength(0);
    expect(
      failCode(await catalog.searchOfferings({ cityId, limit: 2, afterId: crypto.randomUUID() })),
    ).toBe("INVALID_REQUEST");

    unwrap(
      await catalog.upsertKind({
        cityId,
        code: kind,
        domainCode: "fleet",
        labelAr: "حافلة أسطول",
        attributeSpec: { seats: { type: "integer", min: 1, max: 60, required: true } },
        bookable: true,
        isActive: false,
      }),
    );
    expect(
      unwrap(await catalog.searchOfferings({ cityId, kindCode: kind, limit: 10 })),
    ).toHaveLength(0);
  });

  it("الصلاحيّات: anon وauthenticated لا يقرآنِ الجداولَ الثلاثةَ ولا يُنفِّذانِ دالّةً جديدة", async () => {
    const functions = [
      "service_attributes_error(jsonb, jsonb)",
      "service_offering_json(service_offerings)",
      "upsert_service_kind(uuid, text, text, text, jsonb, boolean, boolean)",
      "create_service_offering(uuid, text, text, jsonb)",
      "set_service_offering_status(uuid, text, text)",
      "add_offering_availability(uuid, text, timestamptz, timestamptz)",
      "book_offering(uuid, timestamptz, timestamptz, text)",
      "reschedule_booking(uuid, timestamptz, timestamptz, text)",
      "search_service_offerings(uuid, text, text, uuid, integer)",
    ];
    for (const role of ["anon", "authenticated"]) {
      for (const fn of functions) {
        const rows = await sql<{ allowed: boolean }[]>`
          select has_function_privilege(${role}, ${fn}, 'execute') as allowed`;
        expect({ role, fn, allowed: rows[0]?.allowed }).toEqual({ role, fn, allowed: false });
      }
      for (const table of ["service_domains", "service_kinds", "service_offerings"]) {
        const rows = await sql<{ allowed: boolean }[]>`
          select has_table_privilege(${role}, ${table}, 'select') as allowed`;
        expect({ role, table, allowed: rows[0]?.allowed }).toEqual({ role, table, allowed: false });
      }
    }
  });
});
