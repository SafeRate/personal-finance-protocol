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
      "D",
      "OPEN WATER",
      "AREA NOT INCLUDED",
      "unmapped"
    ],
    "preferredSources": [
      "regulated_determination",
      "public_record",
      "publisher_derived",
      "third_party_estimate"
    ],
    "sensitivity": "public",
    "usableIn": [
      "insurance",
      "financing"
    ],
    "status": "core",
    "version": 3,
    "description": "The FEMA flood zone the property is in, as FEMA codes it on the effective Flood Insurance Rate Map panel covering it. OPEN WATER and AREA NOT INCLUDED are FEMA's own codes (FEMA, Domain Tables Technical Reference, November 2024, D_Zone, page 68: coded values OW and ANI, written out as FEMA's flood hazard data writes them; checked 2026-12-22); unmapped means no FEMA flood map covers the point.",
    "caveat": "A flood zone read from a map layer at a geocoded point is an estimate, and near a zone's edge or from an interpolated address it may be wrong. Zone D means the hazard is undetermined, not low. Only a standard flood hazard determination, made for the lender, settles whether flood insurance is required.",
    "regulatedBy": {
      "document": "standard flood hazard determination",
      "citation": "42 U.S.C. 4104b"
    }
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
      "complex",
      "pitched"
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
    "version": 2,
    "description": "The roof's shape. pitched means sloped, where the particular shape isn't known."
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
    "unit": "stories",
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
  },
  {
    "id": "address_single_building",
    "label": "Address belongs to one building",
    "subject": "property",
    "type": "boolean",
    "description": "Whether the street address belongs to this building alone. False where several buildings share it, such as a two-flat, a duplex or two structures on one parcel.",
    "preferredSources": [
      "third_party_estimate",
      "public_record"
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
    "id": "building_height_ft",
    "label": "Building height",
    "subject": "property",
    "type": "number",
    "unit": "ft",
    "range": {
      "min": 0
    },
    "description": "The structure's height above the ground.",
    "caveat": "Measured where a survey classified the building, otherwise derived from elevation data; the source says which.",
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
    "id": "roof_footprint_sqft",
    "label": "Roof footprint area",
    "subject": "property",
    "type": "number",
    "unit": "sqft",
    "range": {
      "min": 0
    },
    "description": "The roof's area seen from above.",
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
    "id": "roof_surface_area_sqft",
    "label": "Roof surface area",
    "subject": "property",
    "type": "number",
    "unit": "sqft",
    "range": {
      "min": 0
    },
    "description": "The roof's true surface area, summed over its faces. Larger than the footprint, since a sloped face is longer than its shadow.",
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
    "id": "roof_mean_slope_deg",
    "label": "Roof mean slope",
    "subject": "property",
    "type": "number",
    "unit": "deg",
    "range": {
      "min": 0,
      "max": 90
    },
    "description": "The roof's average slope, in degrees from horizontal.",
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
    "id": "roof_aspect_deg",
    "label": "Direction the roof faces",
    "subject": "property",
    "type": "number",
    "unit": "deg",
    "range": {
      "min": 0,
      "max": 360
    },
    "description": "The compass bearing the sloped part of the roof faces: 0 north, 90 east, 180 south, 270 west.",
    "specialValues": [
      {
        "value": "flat",
        "label": "Flat roof: it faces no direction"
      }
    ],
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
    "id": "roof_face_count",
    "label": "Roof faces",
    "subject": "property",
    "type": "number",
    "unit": "count",
    "range": {
      "min": 0
    },
    "description": "How many distinct planes the roof breaks into.",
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
    "id": "lot_slope_deg",
    "label": "Lot slope",
    "subject": "property",
    "type": "number",
    "unit": "deg",
    "range": {
      "min": 0,
      "max": 90
    },
    "description": "The ground's average slope across the lot, in degrees from horizontal.",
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
    "id": "lot_relief_ft",
    "label": "Lot relief",
    "subject": "property",
    "type": "number",
    "unit": "ft",
    "range": {
      "min": 0
    },
    "description": "The difference between the lot's highest and lowest ground.",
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
    "id": "lot_aspect_deg",
    "label": "Direction the lot slopes",
    "subject": "property",
    "type": "number",
    "unit": "deg",
    "range": {
      "min": 0,
      "max": 360
    },
    "description": "The compass bearing the lot slopes toward: 0 north, 90 east.",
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
    "id": "ground_slopes_toward_structure",
    "label": "Ground slopes toward the structure",
    "subject": "property",
    "type": "boolean",
    "description": "Whether the ground falls toward the foundation, so water drains toward the house.",
    "caveat": "Derived from the direction of the ground's slope, not a precise measurement of it.",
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
    "id": "lot_tree_canopy_pct",
    "label": "Share of the lot under tree canopy",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "description": "The share of the lot covered by tree canopy.",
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
    "id": "tallest_tree_ft",
    "label": "Tallest tree on the lot",
    "subject": "property",
    "type": "number",
    "unit": "ft",
    "range": {
      "min": 0
    },
    "description": "The height of the tallest vegetation on the lot.",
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
    "id": "lot_low_vegetation_pct",
    "label": "Share of the lot in low vegetation",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "description": "The share of the lot covered by low vegetation, such as grass and ground cover.",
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
    "id": "lot_medium_vegetation_pct",
    "label": "Share of the lot in medium vegetation",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "description": "The share of the lot covered by medium-height vegetation, such as shrubs.",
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
    "id": "ladder_fuel_pct",
    "label": "Share of canopy with brush beneath it",
    "subject": "property",
    "type": "number",
    "unit": "pct",
    "range": {
      "min": 0,
      "max": 100
    },
    "description": "The share of tree canopy with low brush beneath it: the path a ground fire climbs into the crowns.",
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
    "id": "canopy_over_structure_ratio",
    "label": "Canopy over the structure",
    "subject": "property",
    "type": "number",
    "range": {
      "min": 0
    },
    "description": "Tree canopy over the structure, measured against the building's footprint.",
    "caveat": "A ratio that can exceed 1, not a share of the roof that's shaded. For the share of the roof under canopy, use tree_canopy_overhang_pct.",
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
  }
];
