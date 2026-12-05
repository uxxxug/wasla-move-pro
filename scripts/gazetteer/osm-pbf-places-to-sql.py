#!/usr/bin/env python3
"""
الغرض: توسيعُ دليلِ الوجهاتِ `destination_landmarks` من مستخرَجِ OpenStreetMap (PBF)
  لمدنِ الخدمةِ الخمسِ — البند `WR-44`.
الحالة: منفّذ فعلياً.
لماذا: الدليلُ كانَ ~٣٦٠٠ صفٍّ (أحياءٌ ومساجدُ ومستشفياتٌ ومجمّعاتٌ)، فالمطعمُ والمقهى
  والصيدليّةُ والمحلُّ والشارعُ والشاطئُ والحديقةُ «لا نتيجةَ» — والراكبُ لا يطلبُ بلا مكان.
الاستعمال:
  pip install osmium
  python3 scripts/gazetteer/osm-pbf-places-to-sql.py <gcc-states.osm.pbf> <out-dir>
  يكتبُ ملفَّ هجرةٍ لكلِّ مدينةٍ: `<out-dir>/<CODE>.sql`.
  المستطيلاتُ عينُ `city_service_areas` (هجرةُ البذرِ).
الترخيص: بياناتُ OpenStreetMap © المساهمون، ODbL 1.0 — يُحفَظ المرجعُ في `source`.

قراراتٌ:
  ١) الاسمُ العربيُّ أوّلاً (`name:ar` أو `name` بحروفٍ عربيّة، أو `brand:ar`)، وإلّا
     فالاسمُ اللاتينيُّ للمعالمِ (لا للشوارعِ) كما هوَ.
  ٢) الأسماءُ الأخرى (اللاتينيُّ، `alt_name`، `old_name`، `short_name`، `official_name`،
     `brand`) تُحفَظُ في `alt_names` فيُطابَقُ بها البحثُ ولا تُعرَض.
  ٣) الفروعُ المتكرّرةُ (مطعمٌ أو صيدليّةٌ بالاسمِ نفسِه) تبقى كلُّها، ويُلحَقُ بكلٍّ منها
     اسمُ أقربِ حيٍّ: «البيك — الروضة». فالراكبُ يختارُ الفرعَ لا اسماً مجرّداً.
  ٤) الشارعُ يُطوى بالاسمِ: نقطةٌ واحدةٌ (أقربُ قطعةٍ إلى وسطِ قطعِه) — وصفٌ تقريبيٌّ
     تقولُه الشاشةُ (`rider.place.suggestion.approximate`).
"""
import math
import os
import re
import sys

import osmium

CITIES = {
    "JED": (21.25, 39.05, 21.85, 39.4),
    "MKK": (21.25, 39.7, 21.6, 40.0),
    "RUH": (24.4, 46.45, 25.1, 47.1),
    "TIF": (21.1, 40.25, 21.55, 40.65),
    "MED": (24.3, 39.45, 24.65, 39.8),
}

# حينَ يتكرّرُ مكانٌ واحدٌ بنوعَين يبقى الأخصُّ: «مستشفى» أوضحُ من «معلم».
KIND_ORDER = {
    k: i
    for i, k in enumerate(
        ["airport", "mosque", "hospital", "clinic", "university", "school", "mall", "hotel",
         "stadium", "terminal", "port", "park", "beach", "pharmacy", "bank", "fuel", "restaurant",
         "cafe", "shop", "district", "street", "landmark"]
    )
}

ARABIC = re.compile(r"[\u0600-\u06FF]")
LATIN = re.compile(r"[A-Za-z]")
STREET_HIGHWAYS = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "pedestrian",
}


def city_of(lat, lng):
    for code, (s, w, n, e) in CITIES.items():
        if s <= lat <= n and w <= lng <= e:
            return code
    return None


def kind_of(tags):
    place = tags.get("place")
    if place in ("suburb", "neighbourhood", "quarter"):
        return "district"
    amenity = tags.get("amenity")
    if amenity in ("restaurant", "fast_food", "food_court", "ice_cream"):
        return "restaurant"
    if amenity == "cafe":
        return "cafe"
    if amenity == "pharmacy":
        return "pharmacy"
    if amenity == "bank":
        return "bank"
    if amenity == "fuel":
        return "fuel"
    if amenity == "hospital":
        return "hospital"
    if amenity in ("clinic", "doctors", "dentist"):
        return "clinic"
    if amenity in ("school", "kindergarten"):
        return "school"
    if amenity in ("university", "college"):
        return "university"
    if amenity == "place_of_worship":
        return "mosque" if tags.get("religion") == "muslim" else None
    if amenity in ("marketplace",):
        return "shop"
    if amenity in (
        "townhall",
        "police",
        "courthouse",
        "post_office",
        "library",
        "community_centre",
        "events_venue",
        "conference_centre",
        "bus_station",
        "car_rental",
        "car_wash",
        "parking",
    ):
        return "landmark"
    shop = tags.get("shop")
    if shop == "mall":
        return "mall"
    if shop:
        return "shop"
    tourism = tags.get("tourism")
    if tourism in ("hotel", "guest_house", "apartment", "motel", "hostel", "chalet"):
        return "hotel"
    if tourism in ("attraction", "museum", "viewpoint", "theme_park", "zoo", "aquarium", "gallery"):
        return "landmark"
    leisure = tags.get("leisure")
    if leisure in ("park", "garden", "playground"):
        return "park"
    if leisure in ("stadium", "sports_centre"):
        return "stadium"
    if leisure in ("beach_resort", "marina"):
        return "beach"
    if tags.get("natural") == "beach":
        return "beach"
    if tags.get("aeroway") == "terminal":
        return "terminal"
    if tags.get("office") in ("government", "company", "ngo"):
        return "landmark"
    if tags.get("healthcare") in ("clinic", "doctor", "dentist", "centre"):
        return "clinic"
    if tags.get("healthcare") == "hospital":
        return "hospital"
    return None


def clean(value):
    return re.sub(r"\s+", " ", (value or "").strip())[:150]


def norm(value):
    value = value.translate(str.maketrans("آأإٱىئةؤ", "ااااييهو"))
    value = re.sub(r"[\u064B-\u0652\u0670\u0640]", "", value)
    return re.sub(r"[^0-9a-z\u0621-\u063A\u0641-\u064A]+", " ", value.lower()).strip()


def names_of(tags, allow_latin=False):
    name = clean(tags.get("name"))
    name_ar = clean(tags.get("name:ar")) or (name if ARABIC.search(name) else "")
    if not name_ar:
        name_ar = clean(tags.get("brand:ar"))
    if not name_ar and allow_latin and LATIN.search(name):
        # اسمٌ لاتينيٌّ وحدَه («Starbucks»): يُعرَضُ كما هوَ، ويجدُه مَن كتبَه بلوحةٍ إنجليزيّة.
        name_ar = name
    if not name_ar:
        return None
    name_en = clean(tags.get("name:en")) or (name if LATIN.search(name) else "")
    if not name_en:
        name_en = clean(tags.get("brand:en")) or clean(tags.get("brand")) or name_ar
    alts = []
    for key in (
        "name",
        "alt_name",
        "alt_name:ar",
        "alt_name:en",
        "old_name",
        "old_name:ar",
        "short_name",
        "short_name:ar",
        "official_name",
        "official_name:ar",
        "brand",
        "brand:ar",
        "brand:en",
    ):
        for part in (tags.get(key) or "").split(";"):
            part = clean(part)
            if part and norm(part) not in (norm(name_ar), norm(name_en)):
                if norm(part) not in [norm(a) for a in alts]:
                    alts.append(part)
    alt = " ".join(alts)[:290]
    return name_ar, name_en, alt


class Collector(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.pois = []  # (city, kind, ar, en, alt, lat, lng, ref)
        self.streets = {}  # (city, norm) -> [ar, en, alt set, points, ref]

    def _poi(self, tags, lat, lng, ref):
        city = city_of(lat, lng)
        if city is None:
            return
        tags = {t.k: t.v for t in tags}
        hw = tags.get("highway")
        if hw in STREET_HIGHWAYS and "name" in tags and not tags.get("amenity"):
            named = names_of(tags)
            if named is None:
                return
            key = (city, norm(named[0]))
            entry = self.streets.setdefault(key, [named[0], named[1], set(), [], ref])
            if named[2]:
                entry[2].add(named[2])
            entry[3].append((lat, lng))
            return
        kind = kind_of(tags)
        if kind is None:
            return
        named = names_of(tags, allow_latin=True)
        if named is None:
            return
        self.pois.append((city, kind, named[0], named[1], named[2], lat, lng, ref))

    def node(self, n):
        if not n.tags or not n.location.valid():
            return
        self._poi(n.tags, n.location.lat, n.location.lon, f"node/{n.id}")

    def way(self, w):
        if not w.tags:
            return
        lats, lngs = [], []
        for nd in w.nodes:
            if nd.location.valid():
                lats.append(nd.location.lat)
                lngs.append(nd.location.lon)
        if not lats:
            return
        mid = len(lats) // 2
        if w.is_closed():
            lat, lng = sum(lats) / len(lats), sum(lngs) / len(lngs)
        else:
            lat, lng = lats[mid], lngs[mid]
        self._poi(w.tags, lat, lng, f"way/{w.id}")


def meters(a, b):
    dlat = (a[0] - b[0]) * 111_320
    dlng = (a[1] - b[1]) * 111_320 * math.cos(math.radians(a[0]))
    return math.hypot(dlat, dlng)


def q(value):
    return "'" + value.replace("'", "''") + "'"


def main():
    pbf, out_dir = sys.argv[1], sys.argv[2]
    handler = Collector()
    handler.apply_file(pbf, locations=True, idx="flex_mem")

    by_city = {code: [] for code in CITIES}
    for city, kind, ar, en, alt, lat, lng, ref in handler.pois:
        by_city[city].append([kind, ar, en, alt, lat, lng, ref])
    for (city, _), (ar, en, alts, points, ref) in handler.streets.items():
        clat = sum(p[0] for p in points) / len(points)
        clng = sum(p[1] for p in points) / len(points)
        best = min(points, key=lambda p: meters(p, (clat, clng)))
        by_city[city].append(["street", ar, en, " ".join(sorted(alts))[:290], best[0], best[1], ref])

    os.makedirs(out_dir, exist_ok=True)
    for city, rows in by_city.items():
        districts = [(r[4], r[5], r[1]) for r in rows if r[0] == "district"]
        # ١) الصفُّ المكرَّرُ نفسُه (نقطةٌ ومضلّعٌ لمكانٍ واحدٍ) يُطوى: نفسُ الاسمِ في ٢٥٠م أيّاً
        #    كانَ النوعُ (فندقٌ وُسِمَ «معلماً» في مصدرٍ و«فندقاً» في آخرَ مكانٌ واحدٌ).
        kept = []
        grid = {}
        for row in sorted(rows, key=lambda r: (norm(r[1]), KIND_ORDER.get(r[0], 99), r[0], r[6])):
            key = norm(row[1])
            near = grid.setdefault(key, [])
            if any(meters((row[4], row[5]), p) < 250 for p in near):
                continue
            near.append((row[4], row[5]))
            kept.append(row)
        # ٢) الفروعُ: اسمٌ يتكرّرُ في المدينةِ يُلحَقُ به أقربُ حيٍّ.
        counts = {}
        for row in kept:
            counts[(row[0], norm(row[1]))] = counts.get((row[0], norm(row[1])), 0) + 1
        final = []
        seen = set()
        for kind, ar, en, alt, lat, lng, ref in kept:
            if counts[(kind, norm(ar))] > 1 and kind not in ("district", "street") and districts:
                d = min(districts, key=lambda p: meters((lat, lng), (p[0], p[1])))
                if meters((lat, lng), (d[0], d[1])) < 4000 and norm(d[2]) not in norm(ar):
                    ar = f"{ar} — {d[2]}"[:160]
                    alt = (alt + " " + d[2]).strip()[:290]
            key = (kind, norm(ar))
            if key in seen:
                continue
            seen.add(key)
            final.append((kind, ar, en, alt, round(lat, 6), round(lng, 6), ref))
        final.sort(key=lambda r: (r[0], r[1]))
        path = os.path.join(out_dir, f"{city}.sql")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("-- migration-phase: backfill\n")
            fh.write(f"-- WR-44: دليلُ {city} الموسَّعُ من OpenStreetMap ({len(final)} صفّاً) — مُولَّدٌ بـ\n")
            fh.write("--   scripts/gazetteer/osm-pbf-places-to-sql.py ولا يُحرَّر يدوياً.\n")
            fh.write("-- البياناتُ © مساهمو OpenStreetMap، ترخيص ODbL 1.0؛ المرجعُ لكلِّ صفٍّ في `source`.\n")
            fh.write("-- مُسترجَعٌ: لا يُكرَّرُ صفٌّ بنفسِ المدينةِ والاسمِ المُطبَّعِ إن اتّفقَ النوعُ أو المرجعُ أو\n")
            fh.write("--   كانَ القائمُ على ٣٠٠م منه (أيّاً كانَ نوعُه)، ويُكمَّلُ\n")
            fh.write("--   `alt_names` للصفِّ القائمِ إن كانَ فارغاً.\n")
            # عبارةٌ واحدةٌ (CTE مُعدِّلٌ): تُكمِّلُ `alt_names` للقائمِ ثمَّ تُدخِلُ الجديدَ —
            # بلا جدولٍ مؤقّتٍ يُحذَفُ (الحذفُ لطورِ `contract` وحدَه).
            fh.write("with s(kind, name_ar, name_en, alt_names, lat, lng, source) as (values\n")
            fh.write(
                ",\n".join(
                    f"  ({q(k)}, {q(a)}, {q(e)}, {q(al)}, {la}::double precision, {ln}::double precision, "
                    f"{q('OpenStreetMap © contributors (ODbL) osm:' + r)})"
                    for k, a, e, al, la, ln, r in final
                )
            )
            fh.write("\n),\n")
            fh.write(f"city as (select id from cities where code = {q(city)}),\n")
            fh.write(TAIL_SQL)
        kinds = {}
        for r in final:
            kinds[r[0]] = kinds.get(r[0], 0) + 1
        print(city, len(final), sorted(kinds.items(), key=lambda x: -x[1]))


# `WR-44` — الذيلُ مجموعيٌّ لا صفّيّ: كانَ `not exists` بـ`or` يُعيدُ تطبيعَ كلِّ صفٍّ قائمٍ لكلِّ
# صفٍّ وارد (٢٣ ألفاً × ٢٣ ألفاً في الرياض) فتجاوزَ مهلةَ العبارة. هنا يُطبَّعُ كلٌّ مرّةً واحدةً
# (`ns` و`existing` مُجسَّدان) وكلُّ شرطِ تكرارٍ مضادُّ ربطٍ بالتساوي — فيُجزَّأُ.
TAIL_SQL = (
    "ns as materialized (\n"
    "  select s.*, normalize_search_text(s.name_ar) as nkey,\n"
    "         st_setsrid(st_makepoint(s.lng, s.lat), 4326)::geography as pt\n"
    "    from s\n"
    "),\n"
    "existing as materialized (\n"
    "  select l.id, l.kind, l.source, l.point, l.alt_names, normalize_search_text(l.name_ar) as nkey\n"
    "    from destination_landmarks l, city\n"
    "   where l.city_id = city.id\n"
    "),\n"
    "filled as (\n"
    "  update destination_landmarks l\n"
    "     set alt_names = ns.alt_names\n"
    "    from existing e\n"
    "    join ns on ns.kind = e.kind and ns.nkey = e.nkey\n"
    "   where l.id = e.id\n"
    "     and e.alt_names = '' and ns.alt_names <> ''\n"
    "  returning l.id\n"
    ")\n"
    "insert into destination_landmarks (city_id, kind, name_ar, name_en, alt_names, point, source)\n"
    "select city.id, ns.kind, ns.name_ar, ns.name_en, ns.alt_names, ns.pt, ns.source\n"
    "  from ns cross join city\n"
    " where not exists (select 1 from existing e where e.source = ns.source)\n"
    "   and not exists (\n"
    "     select 1 from existing e\n"
    "      where e.nkey = ns.nkey\n"
    "        and (e.kind = ns.kind or st_dwithin(e.point, ns.pt, 300))\n"
    "   );\n"
)

if __name__ == "__main__":
    main()
