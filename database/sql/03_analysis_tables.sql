-- 03_analysis_tables.sql   (v3 - five-year version: 2018, 2020, 2022, 2024, 2026)
-- Physical schema, part 2: transects, their yearly positions, rates, validation, risk limits, confidence settings
-- and the assessments.
-- Run after 01_create_tables.sql, the shoreline loader and 02_views.sql. Safe to re-run: it rebuilds these tables
-- (and the objects of 04_risk_confidence.sql, which must be run again afterwards, then load_transects.py, then 05).
-- It does NOT touch sectors or shoreline_segments.

SET search_path TO shoreline, public;

DROP VIEW     IF EXISTS v_transect_map;
DROP VIEW     IF EXISTS v_sector_risk;
DROP VIEW     IF EXISTS v_transect_risk;
DROP VIEW     IF EXISTS v_risk_calc;
DROP FUNCTION IF EXISTS assess_risk();
DROP TABLE    IF EXISTS risk_assessments;
DROP TABLE    IF EXISTS transect_rates;
DROP TABLE    IF EXISTS transect_observations;
DROP TABLE    IF EXISTS transects;
DROP TABLE    IF EXISTS cross_sensor_validation;
DROP TABLE    IF EXISTS risk_thresholds;
DROP TABLE    IF EXISTS confidence_parameters;

-- ---------------------------------------------------------------------------------------------
-- One row per transect: a 1000 m line across the shoreline every 100 m (157 lines, codes T0001 to T0157).
-- The transect lines were drawn on the 2022 shoreline. Not every transect can be assessed (see exclusion_reason).
-- transect_id is the number inside the code (T0042 -> 42), so it stays an integer like before.
CREATE TABLE transects (
    transect_id      INTEGER      PRIMARY KEY,
    transect_code    VARCHAR(8)   NOT NULL UNIQUE,     -- T0001 .. T0157, the name used by the remote-sensing team
    sector_id        INTEGER      NOT NULL REFERENCES sectors(sector_id),
    orientation      VARCHAR(30)  NOT NULL CHECK (orientation IN ('LAND_MINUS_WATER_PLUS', 'LAND_BOTH', 'WATER_BOTH')),
                                                       -- the REVISED orientation: land on the minus side, water on the plus side?
    original_orientation VARCHAR(30) NOT NULL CHECK (original_orientation IN ('LAND_MINUS_WATER_PLUS', 'LAND_BOTH', 'WATER_BOTH')),
    orientation_decision VARCHAR(60) NOT NULL,         -- ACCEPTED_ORIGINAL / RECOVERED_... / REJECTED_... / REVIEW_REQUIRED_10M_SHIFT
    assessed         BOOLEAN      NOT NULL,            -- TRUE = it has a rate, a risk class and a confidence score
    exclusion_reason VARCHAR(80),                      -- why it was not assessed
    review_flag      VARCHAR(80),                      -- reasons to look at it again (does NOT remove it from the analysis)
    geom             geometry(LineString, 32636) NOT NULL,
    CONSTRAINT ck_exclusion CHECK ((assessed AND exclusion_reason IS NULL) OR (NOT assessed AND exclusion_reason IS NOT NULL))
);
CREATE INDEX idx_transects_sector ON transects (sector_id);
CREATE INDEX idx_transects_geom   ON transects USING GIST (geom);

-- ---------------------------------------------------------------------------------------------
-- The raw measurements: where the shoreline crosses each transect in each of the five years, as a distance from the
-- 2022 shoreline (metres, positive = towards the sea, so a rise is accretion and a fall is erosion).
-- 157 transects x 5 years = 785 rows. A year with no crossing is kept as a row with intersected = FALSE.
-- The rates are calculated from this table, so nothing here is ever deleted or overwritten.
CREATE TABLE transect_observations (
    transect_id         INTEGER          NOT NULL REFERENCES transects(transect_id) ON DELETE CASCADE,
    obs_year            SMALLINT         NOT NULL CHECK (obs_year IN (2018, 2020, 2022, 2024, 2026)),
    intersected         BOOLEAN          NOT NULL,
    distance_along_m    DOUBLE PRECISION,           -- position of the shoreline along the 1000 m line
    offset_from_2022_m  DOUBLE PRECISION,           -- distance from the 2022 shoreline
    review_flag         VARCHAR(30),                -- e.g. SUSPECT_2024: the 2024 line looks displaced; kept, not deleted
    PRIMARY KEY (transect_id, obs_year),
    CONSTRAINT ck_obs_values CHECK ((intersected AND offset_from_2022_m IS NOT NULL)
                                 OR (NOT intersected AND offset_from_2022_m IS NULL))
);

-- ---------------------------------------------------------------------------------------------
-- One row per ASSESSED transect: the straight-line fit of the shoreline position against the year.
--   rate_m_per_year = least-squares (OLS) slope over all available years: the main rate.
--   epr_m_per_year  = end-point rate, (2026 - 2018) / 8: kept next to it for comparison.
-- The rates come from the remote-sensing team and are PROVISIONAL; the loader checks them against the raw table above.
-- The rates are stored with full precision (NUMERIC without scale), so a rate exactly on a class limit is not moved by rounding.
CREATE TABLE transect_rates (
    transect_id            INTEGER          PRIMARY KEY REFERENCES transects(transect_id),
    sector_id              INTEGER          NOT NULL REFERENCES sectors(sector_id),
    observed_years         SMALLINT         NOT NULL CHECK (observed_years BETWEEN 3 AND 5),
    first_year             SMALLINT         NOT NULL,
    last_year              SMALLINT         NOT NULL,
    rate_m_per_year        NUMERIC          NOT NULL,   -- OLS slope: + seaward (accretion), - landward (erosion)
    epr_m_per_year         NUMERIC,                     -- end-point rate
    rate_excl_2024         NUMERIC,                     -- the OLS slope without the 2024 scene (sensitivity test)
    r_squared              DOUBLE PRECISION NOT NULL CHECK (r_squared BETWEEN 0 AND 1),  -- 0 when the shoreline never moved
    p_value                DOUBLE PRECISION NOT NULL CHECK (p_value BETWEEN 0 AND 1),
    adjusted_p_value       DOUBLE PRECISION NOT NULL CHECK (adjusted_p_value BETWEEN 0 AND 1),  -- Benjamini-Hochberg
    trend                  VARCHAR(20)      NOT NULL CHECK (trend IN ('Accretion', 'Erosion', 'Stable')),
                                                        -- same limits as the risk classes: +1 and -1 m per year
    significant            BOOLEAN          NOT NULL,   -- adjusted p-value below 0.05
    strong_fit             BOOLEAN          NOT NULL,   -- R2 of at least 0.30
    reliability_class      VARCHAR(60),                -- plain label built from the two flags above
    endpoint_displacement_m NUMERIC(8,2),               -- 2018 to 2026 shift
    spatially_verified     BOOLEAN          NOT NULL DEFAULT FALSE,   -- kept so nothing reading it breaks; the old four-transect check no longer applies
    CONSTRAINT ck_transect_years CHECK (last_year > first_year AND first_year >= 2018 AND last_year <= 2026)
);
CREATE INDEX idx_transect_sector ON transect_rates (sector_id);

-- ---------------------------------------------------------------------------------------------
-- Independent cross-sensor check: how far the Sentinel-2 shoreline lies from the Landsat 9 shoreline of the same year.
-- It covers 2026 only, so it says nothing about the other years.
CREATE TABLE cross_sensor_validation (
    sector_id            INTEGER      NOT NULL REFERENCES sectors(sector_id),
    validation_year      SMALLINT     NOT NULL,
    reference_sensor     VARCHAR(30)  NOT NULL,
    median_distance_m    NUMERIC(7,2) NOT NULL,
    mean_distance_m      NUMERIC(7,2) NOT NULL,
    p95_distance_m       NUMERIC(7,2) NOT NULL,
    within_30m_pct       NUMERIC(5,2) NOT NULL CHECK (within_30m_pct BETWEEN 0 AND 100),
    within_60m_pct       NUMERIC(5,2) NOT NULL CHECK (within_60m_pct BETWEEN 0 AND 100),
    within_90m_pct       NUMERIC(5,2) NOT NULL CHECK (within_90m_pct BETWEEN 0 AND 100),
    length_difference_pct NUMERIC(6,2),
    assessment           VARCHAR(40)  NOT NULL,
    PRIMARY KEY (sector_id, validation_year, reference_sensor)
);

-- ---------------------------------------------------------------------------------------------
-- Risk classes. The limits are data, not code: change a row to change the class of every rate.
-- Source: USGS Coastal Vulnerability Index ranking of shoreline change (metres per year):
--   very low > +2.0 | low +1.0 to +2.0 | moderate -1.0 to +1.0 | high -2.0 to -1.0 | very high < -2.0
-- A rate falls in a class when rate_min <= rate < rate_max (an empty limit means no limit).
-- The same +1 and -1 limits decide the trend label (Accretion / Stable / Erosion) in the database and the dashboard.
CREATE TABLE risk_thresholds (
    risk_class  VARCHAR(10)  PRIMARY KEY,
    risk_rank   SMALLINT     NOT NULL UNIQUE CHECK (risk_rank BETWEEN 1 AND 5),   -- 1 = lowest risk
    rate_min    NUMERIC(6,3),
    rate_max    NUMERIC(6,3),
    description TEXT,
    CONSTRAINT ck_threshold_order CHECK (rate_min IS NULL OR rate_max IS NULL OR rate_min < rate_max)
);

INSERT INTO risk_thresholds (risk_class, risk_rank, rate_min, rate_max, description) VALUES
    ('VERY_LOW',  1,  2.000, NULL,   'Accretion faster than 2 m per year'),
    ('LOW',       2,  1.000,  2.000, 'Accretion of 1 to 2 m per year'),
    ('MODERATE',  3, -1.000,  1.000, 'Stable: change within 1 m per year either way'),
    ('HIGH',      4, -2.000, -1.000, 'Erosion of 1 to 2 m per year'),
    ('VERY_HIGH', 5, NULL,   -2.000, 'Erosion faster than 2 m per year');

-- ---------------------------------------------------------------------------------------------
-- Confidence score settings. The score is a weighted average of six parts, each between 0 and 1.
-- The weights are the project's proposal, built on the components the remote-sensing team listed. Change a row
-- and run  SELECT shoreline.assess_risk();  again.
CREATE TABLE confidence_parameters (
    param_name  VARCHAR(40)  PRIMARY KEY,
    param_value NUMERIC(8,3) NOT NULL,
    description TEXT
);

INSERT INTO confidence_parameters (param_name, param_value, description) VALUES
    ('w_statistical',  0.300, 'Weight: statistical evidence, from the adjusted p-value (see p_strong and p_weak)'),
    ('w_fit',          0.150, 'Weight: how well a straight line fits the years (R2)'),
    ('w_years',        0.150, 'Weight: share of the five study years (2018, 2020, 2022, 2024, 2026) with an observed shoreline position'),
    ('w_stability',    0.150, 'Weight: how little the rate moves when the 2024 scene is left out'),
    ('w_geometry',     0.100, 'Weight: shoreline line quality of the sector (share of line within 20 m of the reference boundary)'),
    ('w_validation',   0.150, 'Weight: agreement with Landsat 9 in 2026 (share within 30 m), per sector'),
    ('total_years',    5.000, 'Observation years in the study period: 2018, 2020, 2022, 2024, 2026'),
    ('stability_floor',1.000, 'A rate change smaller than this many m per year counts as stable whatever the rate'),
    ('p_strong',      0.050, 'Adjusted p-value at or below this gives full statistical evidence (1.0)'),
    ('p_weak',        0.500, 'Adjusted p-value at or above this gives no statistical evidence (0.0); in between it falls in a straight line'),
    ('high_needs_significant', 1.000, '1 = the HIGH band is only given to transects with a significant trend (adjusted p below 0.05); 0 = no such rule'),
    ('default_part',   0.500, 'Value of a part when its data is missing'),
    ('band_high',      0.800, 'Confidence band HIGH starts here'),
    ('band_medium',    0.600, 'Confidence band MEDIUM starts here');

-- ---------------------------------------------------------------------------------------------
-- One Risk Class and one Confidence Score per assessed transect. Filled by shoreline.assess_risk().
-- The six parts are kept so the dashboard can show WHY a score is high or low.
CREATE TABLE risk_assessments (
    risk_id          SERIAL PRIMARY KEY,
    transect_id      INTEGER      NOT NULL UNIQUE REFERENCES transect_rates(transect_id) ON DELETE CASCADE,
    risk_class       VARCHAR(10)  NOT NULL REFERENCES risk_thresholds(risk_class),
    confidence_score NUMERIC(4,3) NOT NULL CHECK (confidence_score BETWEEN 0 AND 1),
    confidence_band  VARCHAR(6)   NOT NULL CHECK (confidence_band IN ('HIGH', 'MEDIUM', 'LOW')),
    part_statistical NUMERIC(4,3) NOT NULL,
    part_fit         NUMERIC(4,3) NOT NULL,
    part_years       NUMERIC(4,3) NOT NULL,
    part_stability   NUMERIC(4,3) NOT NULL,
    part_geometry    NUMERIC(4,3) NOT NULL,
    part_validation  NUMERIC(4,3) NOT NULL,
    assessed_at      TIMESTAMP    NOT NULL DEFAULT now()
);
