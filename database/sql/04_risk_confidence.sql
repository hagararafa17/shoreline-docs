-- 04_risk_confidence.sql   (v3 - five-year version)
-- The Risk Class and Confidence Score queries. Run after 03_analysis_tables.sql and BEFORE load_transects.py
-- (the loader calls assess_risk(), which is created here).
-- RISK describes the size and direction of change (from the rate). CONFIDENCE describes the strength of the evidence.
-- They are kept apart on purpose: a transect can show high erosion with low confidence.
-- Everything is calculated from transect_rates, risk_thresholds, confidence_parameters, shoreline_segments
-- and cross_sensor_validation. Change a limit or a weight and run  SELECT shoreline.assess_risk();  again.

SET search_path TO shoreline, public;

-- The calculation itself: one row per transect with its class and the six parts of the score.
CREATE OR REPLACE VIEW v_risk_calc AS
WITH cfg AS (                                       -- the settings as one row
    SELECT
        max(param_value) FILTER (WHERE param_name = 'w_statistical')   AS w_stat,
        max(param_value) FILTER (WHERE param_name = 'w_fit')           AS w_fit,
        max(param_value) FILTER (WHERE param_name = 'w_years')         AS w_years,
        max(param_value) FILTER (WHERE param_name = 'w_stability')     AS w_stab,
        max(param_value) FILTER (WHERE param_name = 'w_geometry')      AS w_geom,
        max(param_value) FILTER (WHERE param_name = 'w_validation')    AS w_val,
        max(param_value) FILTER (WHERE param_name = 'total_years')     AS total_years,
        max(param_value) FILTER (WHERE param_name = 'stability_floor') AS stab_floor,
        max(param_value) FILTER (WHERE param_name = 'p_strong')        AS p_strong,
        max(param_value) FILTER (WHERE param_name = 'p_weak')          AS p_weak,
        max(param_value) FILTER (WHERE param_name = 'high_needs_significant') AS high_needs_sig,
        max(param_value) FILTER (WHERE param_name = 'default_part')    AS dflt,
        max(param_value) FILTER (WHERE param_name = 'band_high')       AS band_high,
        max(param_value) FILTER (WHERE param_name = 'band_medium')     AS band_medium
    FROM confidence_parameters
),
geom_q AS (                                         -- line quality per sector, 0 to 1
    SELECT sector_id, avg(within_20m_pct) / 100.0 AS q
    FROM shoreline_segments
    WHERE within_20m_pct IS NOT NULL
      AND obs_year IN (SELECT DISTINCT obs_year FROM transect_observations)   -- only the five study years
    GROUP BY sector_id
),
val_q AS (                                          -- Landsat agreement per sector, 0 to 1 (latest year)
    SELECT DISTINCT ON (sector_id) sector_id, within_30m_pct / 100.0 AS q
    FROM cross_sensor_validation
    ORDER BY sector_id, validation_year DESC
),
parts AS (
    SELECT
        t.transect_id,
        k.risk_class,
        GREATEST(0.0, LEAST(1.0, (cfg.p_weak - t.adjusted_p_value)
                               / (cfg.p_weak - cfg.p_strong)))::numeric                      AS p_stat,
        t.significant                                                                 AS is_significant,
        t.r_squared::numeric                                                          AS p_fit,
        LEAST(1.0, t.observed_years / cfg.total_years)::numeric                       AS p_years,
        CASE WHEN t.rate_excl_2024 IS NULL THEN cfg.dflt
             ELSE GREATEST(0.0, 1.0 - abs(t.rate_m_per_year - t.rate_excl_2024)
                                      / GREATEST(cfg.stab_floor, abs(t.rate_m_per_year))) END::numeric AS p_stab,
        COALESCE(g.q, cfg.dflt)::numeric                                              AS p_geom,
        COALESCE(v.q, cfg.dflt)::numeric                                              AS p_val,
        cfg.*
    FROM transect_rates t
    CROSS JOIN cfg
    JOIN risk_thresholds k
      ON (k.rate_min IS NULL OR t.rate_m_per_year >= k.rate_min)
     AND (k.rate_max IS NULL OR t.rate_m_per_year <  k.rate_max)
    LEFT JOIN geom_q g ON g.sector_id = t.sector_id
    LEFT JOIN val_q  v ON v.sector_id = t.sector_id
)
SELECT
    transect_id,
    risk_class,
    round(LEAST(1, GREATEST(0,
        ( w_stat * p_stat + w_fit * p_fit + w_years * p_years
        + w_stab * p_stab + w_geom * p_geom + w_val * p_val )
        / (w_stat + w_fit + w_years + w_stab + w_geom + w_val)))::numeric, 3) AS confidence_score,
    round(p_stat, 3)  AS part_statistical,
    round(p_fit, 3)   AS part_fit,
    round(p_years, 3) AS part_years,
    round(p_stab, 3)  AS part_stability,
    round(p_geom, 3)  AS part_geometry,
    round(p_val, 3)   AS part_validation,
    is_significant,
    high_needs_sig,
    band_high,
    band_medium
FROM parts;

-- Statistical evidence is 1.0 for an adjusted p-value of 0.05 or less and falls in a straight line to 0.0 at 0.5.
-- The HIGH band is only given to transects with a significant trend, however high the score.
-- Fill risk_assessments from the calculation. Returns the number of rows written.
CREATE OR REPLACE FUNCTION assess_risk() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    n integer;
BEGIN
    DELETE FROM shoreline.risk_assessments;
    INSERT INTO shoreline.risk_assessments
        (transect_id, risk_class, confidence_score, confidence_band,
         part_statistical, part_fit, part_years, part_stability, part_geometry, part_validation)
    SELECT transect_id, risk_class, confidence_score,
           CASE WHEN confidence_score >= band_high
                     AND (is_significant OR high_needs_sig = 0) THEN 'HIGH'
                WHEN confidence_score >= band_medium OR confidence_score >= band_high THEN 'MEDIUM'
                ELSE 'LOW' END,
           part_statistical, part_fit, part_years, part_stability, part_geometry, part_validation
    FROM shoreline.v_risk_calc;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$;

-- What the dashboard and the API read: one readable row per transect.
CREATE OR REPLACE VIEW v_transect_risk AS
SELECT
    t.transect_id,
    z.sector_name,
    t.rate_m_per_year,
    t.rate_excl_2024,
    t.r_squared,
    t.adjusted_p_value,
    t.observed_years,
    t.significant,
    t.spatially_verified,
    t.reliability_class,
    t.trend,
    r.risk_class,
    k.risk_rank,
    r.confidence_score,
    r.confidence_band,
    r.part_statistical, r.part_fit, r.part_years, r.part_stability, r.part_geometry, r.part_validation,
    'PROVISIONAL'::text AS result_status,
    x.transect_code,                       -- new in the five-year version: the name used by the team (T0001 ...)
    t.epr_m_per_year,                      -- end-point rate, next to the main (OLS) rate
    x.review_flag                          -- reasons to look at the transect again; it is still in the analysis
FROM transect_rates t
JOIN transects x        ON x.transect_id = t.transect_id
JOIN sectors z          ON z.sector_id   = t.sector_id
JOIN risk_assessments r ON r.transect_id = t.transect_id
JOIN risk_thresholds k  ON k.risk_class  = r.risk_class;

-- One row per sector: the summary the project reports.
CREATE OR REPLACE VIEW v_sector_risk AS
SELECT
    sector_name,
    count(*)                                                         AS n_transects,
    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY rate_m_per_year))::numeric, 3) AS median_rate,
    round(avg(rate_m_per_year), 3)                                   AS mean_rate,
    count(*) FILTER (WHERE trend = 'Erosion')                        AS n_erosion,
    count(*) FILTER (WHERE trend = 'Accretion')                      AS n_accretion,
    count(*) FILTER (WHERE risk_class IN ('HIGH', 'VERY_HIGH'))      AS n_high_risk,
    count(*) FILTER (WHERE risk_class IN ('HIGH', 'VERY_HIGH') AND confidence_band <> 'LOW') AS n_high_risk_trusted,
    count(*) FILTER (WHERE significant)                              AS n_significant,
    round(avg(confidence_score), 3)                                  AS mean_confidence,
    count(*) FILTER (WHERE review_flag IS NOT NULL)                  AS n_to_review,
    count(*) FILTER (WHERE trend = 'Stable')                         AS n_stable
FROM v_transect_risk
GROUP BY sector_name;
