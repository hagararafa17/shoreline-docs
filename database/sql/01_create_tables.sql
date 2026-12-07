-- 01_create_tables.sql   (v5)
-- Shoreline Analytics - physical schema, part 1: the schema, the sectors and the shoreline segments.
-- Target: PostgreSQL 17 + PostGIS 3.5, database shoreline_db. All geometries use EPSG:32636 (WGS 84 / UTM zone 36N).
--
-- Source data (remote-sensing team, v2 handoff):
--   sectors.gpkg                                       3 sectors
--   shorelines_by_sector_ANALYSIS_2018_2026_v2.gpkg    205 shoreline segments, 2018-2026
-- All shoreline data is PROVISIONAL: independent validation is still pending.
--
-- WARNING: this script DROPS and re-creates every table of the project, so run it only to start from scratch.
-- Then run, in order: the loader, 02_views.sql, 03_analysis_tables.sql, 04_risk_confidence.sql, 05_map_views.sql, load_transects.py.

CREATE SCHEMA IF NOT EXISTS shoreline;
SET search_path TO shoreline, public;

-- Everything that depends on the two core tables goes first.
DROP VIEW     IF EXISTS v_transect_map;
DROP VIEW     IF EXISTS v_sector_risk;
DROP VIEW     IF EXISTS v_transect_risk;
DROP VIEW     IF EXISTS v_risk_calc;
DROP VIEW     IF EXISTS v_sector_year_summary;
DROP FUNCTION IF EXISTS assess_risk();
DROP TABLE    IF EXISTS risk_assessments;
DROP TABLE    IF EXISTS transect_rates;
DROP TABLE    IF EXISTS cross_sensor_validation;
DROP TABLE    IF EXISTS risk_thresholds;
DROP TABLE    IF EXISTS confidence_parameters;
DROP TABLE    IF EXISTS shoreline_segments;
DROP TABLE    IF EXISTS sectors;

-- The three study sectors (provisional working zones, not official boundaries).
CREATE TABLE sectors (
    sector_id   SERIAL PRIMARY KEY,
    sector_name VARCHAR(50) NOT NULL UNIQUE,
    geom        geometry(Polygon, 32636) NOT NULL
);

-- One row per extracted shoreline segment (a LineString), per year and sector.
CREATE TABLE shoreline_segments (
    segment_pk               SERIAL PRIMARY KEY,
    sector_id                INTEGER       NOT NULL REFERENCES sectors(sector_id),
    obs_year                 SMALLINT      NOT NULL CHECK (obs_year BETWEEN 2018 AND 2026),
    segment_id               INTEGER       NOT NULL,   -- number of the segment inside its year (from the source file)
    revised_segment_id       VARCHAR(20),              -- id used in the team's ANALYSIS files; empty for the 2024 scene
    dataset_source           VARCHAR(40)   NOT NULL,   -- which satellite scenes the line comes from
    imagery                  VARCHAR(80),              -- scene id when the team recorded one (2024)
    length_m                 NUMERIC(10,2) NOT NULL,
    method                   VARCHAR(60),              -- extraction method
    status                   VARCHAR(30)   NOT NULL DEFAULT 'PROVISIONAL_UNVALIDATED',
    mean_boundary_distance_m NUMERIC(6,2),             -- mean distance to the reference water boundary (m); only 2018-2023
    within_20m_pct           NUMERIC(5,2),             -- % of the line within 20 m of that boundary; only 2018-2023
    proximity_status         VARCHAR(40),              -- HIGH / MODERATE / LOW _MASK_AGREEMENT, or SPATIAL_CONSISTENCY_SCREENED (2024)
    validation_note          TEXT,
    geom                     geometry(LineString, 32636) NOT NULL,

    CONSTRAINT uq_segment_revised UNIQUE (revised_segment_id),
    CONSTRAINT uq_segment_key     UNIQUE (obs_year, sector_id, segment_id),
    CONSTRAINT ck_status          CHECK (status IN ('PROVISIONAL_UNVALIDATED', 'PROVISIONAL_ACCEPT')),
    CONSTRAINT ck_dataset_source  CHECK (dataset_source IN
        ('ORIGINAL_SCENES_2018_2024', 'ALTERNATIVE_SCENE_2024', 'ALTERNATIVE_SCENES_2025_2026')),
    -- the scene source must match the year: original scenes up to 2023, one alternative scene in 2024, others from 2025
    CONSTRAINT ck_source_vs_year  CHECK (
        (obs_year <= 2023 AND dataset_source = 'ORIGINAL_SCENES_2018_2024') OR
        (obs_year  = 2024 AND dataset_source = 'ALTERNATIVE_SCENE_2024')    OR
        (obs_year >= 2025 AND dataset_source = 'ALTERNATIVE_SCENES_2025_2026'))
);

-- Spatial index: speeds up ST_Intersects, ST_Distance, etc.
CREATE INDEX idx_segments_geom ON shoreline_segments USING GIST (geom);
-- Most queries filter by sector and year.
CREATE INDEX idx_segments_sector_year ON shoreline_segments (sector_id, obs_year);
