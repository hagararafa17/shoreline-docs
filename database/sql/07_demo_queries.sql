-- 07_demo_queries.sql   (for the live demo and the viva)
-- Five short queries, in the order of the story: where the data lives -> which sector is at risk ->
-- one transect in detail -> why the confidence is what it is -> what was flagged for review.
-- Run them one at a time in pgAdmin (Query Tool: select the query, press F5).
-- Every query only READS; none of them changes the data.
SET search_path TO shoreline, public;

-- 1) THE STORE: what is in the database, and how much.
SELECT 'sectors' AS "table", count(*) AS "rows" FROM sectors
UNION ALL SELECT 'shoreline_segments',      count(*) FROM shoreline_segments
UNION ALL SELECT 'transects',               count(*) FROM transects
UNION ALL SELECT 'transect_observations',   count(*) FROM transect_observations
UNION ALL SELECT 'transect_rates',          count(*) FROM transect_rates
UNION ALL SELECT 'risk_assessments',        count(*) FROM risk_assessments
UNION ALL SELECT 'cross_sensor_validation', count(*) FROM cross_sensor_validation
UNION ALL SELECT 'risk_thresholds',         count(*) FROM risk_thresholds
UNION ALL SELECT 'confidence_parameters',   count(*) FROM confidence_parameters;

-- 2) THE BIG PICTURE: one row per sector. Which sector is at risk, and how many of those results can we trust?
SELECT sector_name, n_transects, n_stable, n_erosion, n_accretion, n_high_risk, n_high_risk_trusted,
       median_rate, mean_confidence, n_to_review
FROM v_sector_risk
ORDER BY sector_name;

-- 3) ONE TRANSECT IN DETAIL: T0008, the shoreline position in each of the five years (metres from the 2022 shoreline;
--    a falling number means the shoreline moved inland = erosion).
SELECT o.obs_year, round(o.offset_from_2022_m::numeric, 1) AS metres_from_2022
FROM transect_observations o
JOIN transects t ON t.transect_id = o.transect_id
WHERE t.transect_code = 'T0008'
ORDER BY o.obs_year;

-- 4) ITS RESULT AND WHY: the rate, the risk class, the confidence score and the six parts it is made of.
SELECT transect_code, sector_name,
       round(rate_m_per_year, 2) AS rate_m_per_year, risk_class,
       confidence_score, confidence_band,
       part_statistical, part_fit, part_years, part_stability, part_geometry, part_validation
FROM v_transect_risk
WHERE transect_code = 'T0008';

-- 5) HONESTY: the transects kept in the analysis but marked for a second look, and the ones that could not be assessed.
SELECT t.transect_code, z.sector_name, t.assessed,
       COALESCE(t.review_flag, '-')      AS review_flag,
       COALESCE(t.exclusion_reason, '-') AS exclusion_reason
FROM transects t
JOIN sectors z ON z.sector_id = t.sector_id
WHERE t.review_flag IS NOT NULL OR NOT t.assessed
ORDER BY t.transect_code;
