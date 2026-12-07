# Five-year update (2018, 2020, 2022, 2024, 2026)

What this update does: replaces the transect tables of the first version (145 transects, nine years) with the five-year
version from the remote-sensing team (157 transects, five years). Sectors and shoreline segments are NOT touched.

## 0. Before you start
1. **Back up** (inside the running container, then copy the file out):
   `docker exec shoreline-postgis pg_dump -U shoreline_user -n shoreline -f /tmp/backup_before_5yr.sql shoreline_db`
   `docker cp shoreline-postgis:/tmp/backup_before_5yr.sql .`
2. **Do NOT run `01_create_tables.sql` or `load_shorelines.py`**: 01 drops every table, including the shorelines.
3. Put these files in one folder, e.g. `D:\shoreline_project\data\Alexandria_Shoreline_5yr`
   (a copy named `..._1.csv` is fine, the loader accepts identical copies):
   - `experimental_transects_2022_100m.gpkg`
   - `transect_offsets_from_2022.csv`
   - `transect_water_land_orientation_REVISED.csv`  (the REVISED one; the loader ignores the old `transect_water_land_orientation.csv`)
   - `ALL_TRANSECTS_BASELINE_AUDIT.csv`  (checked: every transect crosses the 2022 line once, at 500 m)
   - `transect_linear_trend_2018_2026_REVISED.csv`
   - `transect_EPR_2018_2026_REVISED.csv`
   - `FINAL_2024_SUSPECT_TRANSECTS_AUDIT.csv`
   - `Independent_Cross_Sensor_Validation_2026.csv`  (unchanged values)

## 1. Run order
| # | Step | What it does |
|---|------|--------------|
| 1 | `sql/03_analysis_tables.sql` | rebuilds the transect tables (adds `transects` and `transect_observations`) |
| 2 | `sql/04_risk_confidence.sql` | recreates the risk/confidence view, `assess_risk()` and the reading views |
| 3 | `python scripts\load_transects.py "<data folder>"` | loads 157 transects and 785 observations, checks them, runs `assess_risk()` |
| 4 | `sql/05_map_views.sql` | recreates the map view for the dashboard |

Step 3 asks for the database password. If anything fails, nothing is saved (one transaction).
`sql/07_demo_queries.sql` holds the five queries for the live demo (read-only).

## 2. What the loader checks before saving
- 157 transect lines, 785 observations (157 x 5), 142 assessed transects, 3 validation rows.
- The team's OLS slope and end-point rate are recalculated from the raw offsets (difference must be below 1e-6),
  and the database recalculates the slope again from `transect_observations` with `regr_slope`.
- The trend label (Accretion / Stable / Erosion) agrees with the limits in `risk_thresholds`.

## 3. Decisions built in (agreed with the remote-sensing team)
- Classes use the same limits everywhere: Accretion above +1 m/yr, Stable from -1 to +1, Erosion below -1.
- Main rate = OLS slope over all available years; the end-point rate (EPR) is stored next to it for comparison.
- T0028, T0070, T0077 and T0154 (orientation recovered by the team) stay in the analysis and carry the flag `ORIENTATION_REVIEWED`; T0073 and T0078 are recovered too but lack 2018 or 2026, so they are not assessed. The table `transects` keeps `original_orientation` and `orientation_decision` next to the revised `orientation`.
- Cross-sensor (Landsat 9) validation stays as it was: 2026 only, one row per sector.

## 4. Things the loader adds itself (the new files do not carry them)
- p-value of each slope (t-test from R2 and the number of years) and the Benjamini-Hochberg adjusted p-value over the 142 transects.
- `rate_excl_2024`: the slope without the 2024 scene, calculated in the database.
- Flags: `SUSPECT_2024` (from the audit file; the transect stays in the analysis), `ORIENTATION_REVIEWED`,
  and `LARGE_CHANGE` for a net shift of 35 m or more between 2018 and 2026 (the limit is `LARGE_CHANGE_M` in the loader).
  A flag never removes a transect.

## 5. What changes for the dashboard and the API
- `transect_id` is still an integer, but it now means T0001 to T0157 (1 to 157). The old numbers were different transects.
  The team code is in the new column `transect_code`.
- `trend` now holds `Stable` instead of `No linear change`.
- The transect line moved from `transect_rates.geom` to `transects.geom` (1000 m lines). The views are unchanged except for
  new columns at the END: `transect_code`, `epr_m_per_year`, `review_flag` (v_transect_risk, v_transect_map) and
  `n_to_review`, `n_stable` (v_sector_risk).
- `spatially_verified` is kept so nothing breaks, but it is FALSE for every transect (the old four-transect check no longer applies).
- 142 transects have a result (not 145); 15 are kept in `transects` with an `exclusion_reason`.
- The shoreline_segments table still holds all nine years; the analysis uses the five years found in `transect_observations`.

## 6. Limits to state openly
- Five points per transect leave little statistical power: after the Benjamini-Hochberg correction no transect is
  significant (smallest adjusted p-value about 0.34), so no transect reaches the HIGH confidence band.
- A Sentinel-2 pixel is 10 m, so a one-pixel shift over eight years equals 1.25 m per year, above the +/-1 m per year class limit.
  Sector-level results are therefore more reliable than single transects.
- All shoreline data is still PROVISIONAL (independent validation pending).
