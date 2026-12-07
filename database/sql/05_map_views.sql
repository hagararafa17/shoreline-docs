-- 05_map_views.sql   (v2 - five-year version)
-- A map-ready view for the dashboard: one row per transect with its risk, its confidence and WHERE it is.
-- Run after 04_risk_confidence.sql and load_transects.py (the geometry comes from the transects table).
--
-- marker_lat / marker_lon : the middle of the transect line in WGS 84 (EPSG:4326), the place to put a risk marker
--                           (Folium and Leaflet want latitude and longitude, not UTM metres)
-- line_geojson            : the whole 1000 m transect as a GeoJSON LineString in WGS 84
-- Safe to re-run.

SET search_path TO shoreline, public;

CREATE OR REPLACE VIEW v_transect_map AS
SELECT
    v.transect_id,
    v.sector_name,
    v.rate_m_per_year,
    v.risk_class,
    v.risk_rank,
    v.confidence_score,
    v.confidence_band,
    v.significant,
    v.spatially_verified,
    v.reliability_class,
    ST_Y(ST_Transform(ST_LineInterpolatePoint(t.geom, 0.5), 4326)) AS marker_lat,
    ST_X(ST_Transform(ST_LineInterpolatePoint(t.geom, 0.5), 4326)) AS marker_lon,
    ST_AsGeoJSON(ST_Transform(t.geom, 4326))                       AS line_geojson,
    v.result_status,
    v.transect_code,
    v.epr_m_per_year,
    v.review_flag
FROM v_transect_risk v
JOIN transects t ON t.transect_id = v.transect_id;
