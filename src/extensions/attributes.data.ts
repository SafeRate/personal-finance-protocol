// Generated from registry/attributes.json by scripts/build-attributes.ts. Don't edit: change the JSON and run bun run build.
export const ATTRIBUTES_DATA: unknown[] = [
  {
    "id": "distance_to_hydrant_ft",
    "label": "Distance to nearest fire hydrant",
    "subject": "property",
    "type": "number",
    "unit": "ft",
    "preferredSources": [
      "publisher_derived",
      "public_record",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "distance_to_fire_station_mi",
    "label": "Distance to nearest fire station",
    "subject": "property",
    "type": "number",
    "unit": "mi",
    "preferredSources": [
      "publisher_derived",
      "public_record",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "distance_to_coast_mi",
    "label": "Distance to coast",
    "subject": "property",
    "type": "number",
    "unit": "mi",
    "preferredSources": [
      "publisher_derived",
      "public_record",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "flood_zone",
    "label": "FEMA flood zone",
    "subject": "property",
    "type": "enum",
    "values": [
      "A",
      "AE",
      "AH",
      "AO",
      "AR",
      "A99",
      "V",
      "VE",
      "X",
      "D"
    ],
    "preferredSources": [
      "public_record",
      "publisher_derived"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "wildfire_risk_score",
    "label": "Wildfire risk score",
    "subject": "property",
    "type": "number",
    "unit": "score",
    "range": {
      "min": 0,
      "max": 100
    },
    "preferredSources": [
      "publisher_derived",
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 2
  },
  {
    "id": "roof_material",
    "label": "Roof material",
    "subject": "property",
    "type": "enum",
    "values": [
      "asphalt_shingle",
      "metal",
      "tile",
      "slate",
      "wood_shake",
      "flat_membrane"
    ],
    "preferredSources": [
      "publisher_derived",
      "self_reported",
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 2
  },
  {
    "id": "roof_age_years",
    "label": "Roof age",
    "subject": "property",
    "type": "number",
    "unit": "years",
    "range": {
      "min": 0,
      "max": 150
    },
    "preferredSources": [
      "self_reported",
      "document",
      "publisher_derived",
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 2
  },
  {
    "id": "roof_impact_rating",
    "label": "Roof impact resistance (UL 2218 class)",
    "subject": "property",
    "type": "enum",
    "values": [
      "none",
      "class_1",
      "class_2",
      "class_3",
      "class_4"
    ],
    "preferredSources": [
      "document",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "construction_type",
    "label": "Construction type",
    "subject": "property",
    "type": "enum",
    "values": [
      "frame",
      "masonry",
      "masonry_veneer",
      "steel",
      "icf"
    ],
    "preferredSources": [
      "public_record",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "year_built",
    "label": "Year built",
    "subject": "property",
    "type": "number",
    "range": {
      "min": 1700,
      "max": 2100
    },
    "preferredSources": [
      "public_record"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "has_pool",
    "label": "Swimming pool on premises",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "publisher_derived",
      "self_reported",
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 2
  },
  {
    "id": "pool_fenced",
    "label": "Pool fenced with self-latching gate",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "monitored_alarm",
    "label": "Centrally monitored alarm",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "self_reported",
      "document"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "claims_5y",
    "label": "Property claims, last 5 years",
    "subject": "property",
    "type": "number",
    "unit": "count",
    "range": {
      "min": 0
    },
    "preferredSources": [
      "public_record",
      "self_reported"
    ],
    "sensitivity": "personal",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "x_prairie:trampoline_on_premises",
    "label": "Trampoline on premises",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "carrier_specific",
    "version": 1
  },
  {
    "id": "annual_mileage",
    "label": "Annual miles driven",
    "subject": "vehicle",
    "type": "number",
    "unit": "mi",
    "range": {
      "min": 0,
      "max": 100000
    },
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "personal",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "primary_use",
    "label": "Primary use",
    "subject": "vehicle",
    "type": "enum",
    "values": [
      "commute",
      "pleasure",
      "business",
      "rideshare"
    ],
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "personal",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "anti_theft_device",
    "label": "Anti-theft device",
    "subject": "vehicle",
    "type": "boolean",
    "preferredSources": [
      "self_reported",
      "public_record"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "years_licensed",
    "label": "Years licensed",
    "subject": "person",
    "type": "number",
    "unit": "years",
    "range": {
      "min": 0,
      "max": 90
    },
    "preferredSources": [
      "self_reported",
      "public_record"
    ],
    "sensitivity": "personal",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "violations_3y",
    "label": "Moving violations, last 3 years",
    "subject": "person",
    "type": "number",
    "unit": "count",
    "range": {
      "min": 0
    },
    "preferredSources": [
      "public_record",
      "self_reported"
    ],
    "sensitivity": "sensitive",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "marital_status",
    "label": "Marital status",
    "subject": "person",
    "type": "enum",
    "values": [
      "single",
      "married",
      "domestic_partner",
      "divorced",
      "widowed"
    ],
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "sensitive",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "sex",
    "label": "Sex (as listed on driver's license)",
    "subject": "person",
    "type": "enum",
    "values": [
      "female",
      "male",
      "x"
    ],
    "preferredSources": [
      "self_reported",
      "document"
    ],
    "sensitivity": "sensitive",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "at_fault_accidents_5y",
    "label": "At-fault accidents, last 5 years",
    "subject": "person",
    "type": "number",
    "unit": "count",
    "range": {
      "min": 0
    },
    "preferredSources": [
      "public_record",
      "self_reported"
    ],
    "sensitivity": "sensitive",
    "usableIn": [
      "insurance"
    ],
    "status": "core",
    "version": 1
  },
  {
    "id": "hurricane_deductible_option",
    "label": "Hurricane deductible chosen",
    "subject": "property",
    "type": "enum",
    "values": [
      "usd_500",
      "pct_2",
      "pct_3",
      "pct_5",
      "pct_10",
      "other"
    ],
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "twia_catastrophe_area",
    "label": "In a windstorm catastrophe area (Texas)",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "publisher_derived",
      "public_record",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "windstorm_certificate_of_compliance",
    "label": "Windstorm certificate of compliance on file",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "document",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "earthquake_coverage_offer",
    "label": "Earthquake coverage offer accepted or declined",
    "subject": "property",
    "type": "enum",
    "values": [
      "accepted",
      "declined"
    ],
    "preferredSources": [
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "roof_shape",
    "label": "Roof shape",
    "subject": "property",
    "type": "enum",
    "values": [
      "gable",
      "hip",
      "flat",
      "mansard",
      "gambrel",
      "shed",
      "complex"
    ],
    "preferredSources": [
      "third_party_estimate",
      "self_reported",
      "document"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "has_solar_panels",
    "label": "Solar panels on the structure",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "third_party_estimate",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "has_detached_structures",
    "label": "Detached structures on the lot, such as a garage or shed",
    "subject": "property",
    "type": "boolean",
    "preferredSources": [
      "third_party_estimate",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "stories",
    "label": "Stories above ground",
    "subject": "property",
    "type": "number",
    "unit": "count",
    "range": {
      "min": 1,
      "max": 10
    },
    "preferredSources": [
      "public_record",
      "third_party_estimate",
      "self_reported"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "tree_canopy_overhang_pct",
    "label": "Share of the roof under tree canopy",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "preferredSources": [
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  },
  {
    "id": "defensible_space_veg_pct",
    "label": "Share of the ground within 30 feet of the structure covered by vegetation",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "preferredSources": [
      "third_party_estimate",
      "publisher_derived"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance"
    ],
    "status": "registered",
    "version": 1
  }
];
