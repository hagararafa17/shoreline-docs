-- 02_views.sql   (v4)
-- Analysis-ready views on the shoreline segments. Run after 01_create_tables.sql and the loader.

-- One row per sector, year and scene source: number of segments, total shoreline length and (2018-2023 only)
-- the average agreement with the reference boundary.
-- NOTE: total length is NOT an erosion rate. It is only a data-quality / completeness indicator.
CREATE OR REPLACE VIEW shoreline.v_sector_year_summary AS
SELECT
    z.sector_name,
    s.obs_year,
    s.dataset_source,
    count(*)                        AS n_segments,
    round(sum(s.length_m), 2)       AS total_length_m,
    round(avg(s.within_20m_pct), 1) AS avg_within_20m_pct
FROM shoreline.shoreline_segments s
JOIN shoreline.sectors z ON z.sector_id = s.sector_id
GROUP BY z.sector_name, s.obs_year, s.dataset_source;
