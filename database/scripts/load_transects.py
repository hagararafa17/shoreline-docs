"""
load_transects.py   (v3 - five-year version: 2018, 2020, 2022, 2024, 2026)
---------------------------------------------------------------------------
Loads the transect results of the remote-sensing team into the schema `shoreline`:
  transects                <- experimental_transects_2022_100m.gpkg        (157 lines, 1000 m each)
                              transect_water_land_orientation_REVISED.csv          (which side of the line is land)
  transect_observations    <- transect_offsets_from_2022.csv               (157 transects x 5 years = 785 rows)
  transect_rates           <- transect_linear_trend_2018_2026_REVISED.csv  (OLS slope, R2, number of years: the MAIN rate)
                              transect_EPR_2018_2026_REVISED.csv           (end-point rate, kept next to it)
  review flags             <- FINAL_2024_SUSPECT_TRANSECTS_AUDIT.csv, the orientation file, and a large-change rule
  cross_sensor_validation  <- Independent_Cross_Sensor_Validation_2026.csv (unchanged from the first version)
Then it runs  SELECT shoreline.assess_risk()  to fill the Risk Class and the Confidence Score.

What the loader adds itself:
  * the p-value of each slope (a t-test from R2 and the number of years) and the Benjamini-Hochberg adjusted p-value
    over all assessed transects, because the new files carry R2 but no p-values;
  * the trend label, with the same +1 / -1 m per year limits as the risk classes (the loader checks it against the
    risk_thresholds table);
  * rate_excl_2024, calculated in the database from the raw observations.
It also CHECKS the team's rates against the raw observations: the OLS slope and the end-point rate are recalculated and
must match the files, otherwise nothing is saved.

Run AFTER 03_analysis_tables.sql and 04_risk_confidence.sql (then run 05_map_views.sql), from the project folder:
    python scripts\\load_transects.py
Optional: give the data folder yourself
    python scripts\\load_transects.py "D:\\some\\other\\folder"
Optional: only read and check the files, and write the INSERT statements to a file (nothing touches the database)
    python scripts\\load_transects.py --sql-out inserts.sql

Safe to re-run: it empties its tables first, loads everything inside ONE transaction, checks the counts, and only then
commits. If anything is wrong, nothing is saved.
"""

import hashlib
import math
import sqlite3
import sys
from decimal import Decimal
from getpass import getpass
from pathlib import Path

import numpy as np
import pandas as pd

# ------------------------------------------------------------------ settings
DEFAULT_DATA_DIR = r"D:\shoreline_project\data\Alexandria_Shoreline_5yr"

# file name patterns: a copy such as "..._REVISED_1.csv" or "... (1).csv" is accepted
OFFSETS_FILE = "transect_offsets_from_2022*.csv"
ORIENTATION_FILE = "transect_water_land_orientation_REVISED*.csv"
BASELINE_FILE = "ALL_TRANSECTS_BASELINE_AUDIT*.csv"
TREND_FILE = "transect_linear_trend_2018_2026_REVISED*.csv"
EPR_FILE = "transect_EPR_2018_2026_REVISED*.csv"
AUDIT_FILE = "FINAL_2024_SUSPECT_TRANSECTS_AUDIT*.csv"
GEOMETRY_FILE = "experimental_transects_2022_100m*.gpkg"
GPKG_LAYER = "experimental_transects_2022_100m"
CROSS_SENSOR_FILE = "Independent_Cross_Sensor_Validation_2026*.csv"

YEARS = [2018, 2020, 2022, 2024, 2026]
STANDARD_ORIENTATION = "LAND_MINUS_WATER_PLUS"
STABLE_LIMIT = 1.0            # m per year: the same limit as the MODERATE class in risk_thresholds
LARGE_CHANGE_M = 35.0         # a net shift of this many metres between 2018 and 2026 is flagged for review
VALIDATION_YEAR = 2026
REFERENCE_SENSOR = "Landsat 9"

EXPECTED_TRANSECTS = 157
EXPECTED_OBSERVATIONS = 785
EXPECTED_ASSESSED = 142
EXPECTED_AUDIT = 5
EXPECTED_VALIDATION_ROWS = 3

DB_HOST = "localhost"
DB_PORT = 5432
DB_NAME = "shoreline_db"
DB_USER = "shoreline_user"


# ------------------------------------------------------------------ small helpers
def find_file(folder: Path, pattern: str) -> Path:
    """The file matching a pattern. Several copies are fine if they are byte-identical."""
    hits = sorted(folder.glob(pattern))
    if not hits:
        raise FileNotFoundError(f"No file like {pattern} in {folder}")
    digests = {hashlib.md5(h.read_bytes()).hexdigest() for h in hits}
    if len(digests) > 1:
        raise RuntimeError(f"{len(hits)} different files match {pattern}: {[h.name for h in hits]}. Keep one.")
    return hits[0]


def code_to_id(code: str) -> int:
    """T0042 -> 42"""
    return int(code[1:])


def betainc_reg(a: float, b: float, x: float) -> float:
    """Regularised incomplete beta function I_x(a, b) (continued fraction), for the t-test p-value."""
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0

    def cf(a, b, x):
        tiny = 1e-300
        qab, qap, qam = a + b, a + 1.0, a - 1.0
        c, d = 1.0, 1.0 - qab * x / qap
        d = 1.0 / (d if abs(d) > tiny else tiny)
        h = d
        for m in range(1, 300):
            m2 = 2 * m
            aa = m * (b - m) * x / ((qam + m2) * (a + m2))
            d = 1.0 + aa * d
            d = 1.0 / (d if abs(d) > tiny else tiny)
            c = 1.0 + aa / c
            c = c if abs(c) > tiny else tiny
            h *= d * c
            aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
            d = 1.0 + aa * d
            d = 1.0 / (d if abs(d) > tiny else tiny)
            c = 1.0 + aa / c
            c = c if abs(c) > tiny else tiny
            delta = d * c
            h *= delta
            if abs(delta - 1.0) < 3e-16:
                break
        return h

    front = math.exp(math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(1.0 - x))
    if x < (a + 1.0) / (a + b + 2.0):
        return front * cf(a, b, x) / a
    return 1.0 - front * cf(b, a, 1.0 - x) / b


def slope_p_value(r2: float, n: int) -> float:
    """Two-sided p-value of a regression slope from R2 and the number of points n (t-test, n-2 degrees of freedom).
    Algebra: with t = sqrt(R2 * df / (1 - R2)), the p-value equals the incomplete beta function I_(1-R2)(df/2, 1/2)."""
    if n < 3 or r2 != r2 or r2 <= 0.0:      # no movement at all (R2 undefined or 0): no evidence of a trend
        return 1.0
    if r2 >= 1.0:
        return 0.0
    return min(1.0, max(0.0, betainc_reg((n - 2) / 2.0, 0.5, 1.0 - r2)))


def benjamini_hochberg(p: np.ndarray) -> np.ndarray:
    """Benjamini-Hochberg adjusted p-values (false discovery rate), same order as the input."""
    m = len(p)
    order = np.argsort(p)
    ranked = p[order] * m / np.arange(1, m + 1)
    adj = np.minimum.accumulate(ranked[::-1])[::-1]
    out = np.empty(m)
    out[order] = np.minimum(adj, 1.0)
    return out


def gpkg_line_wkb(blob: bytes) -> bytes:
    """The WKB part of a GeoPackage geometry blob (strip the GeoPackage header)."""
    if blob[:2] != b"GP":
        raise ValueError("not a GeoPackage geometry")
    envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
    return bytes(blob[8 + envelope:])


def wkb_check_line(wkb: bytes) -> None:
    """A transect must be a plain 2D LineString (WKB type 2) - the column does not accept anything else."""
    order = "<" if wkb[0] == 1 else ">"
    wtype = int.from_bytes(wkb[1:5], "little" if order == "<" else "big")
    if wtype != 2:
        raise ValueError(f"geometry type {wtype} is not a 2D LineString")


# ------------------------------------------------------------------ reading
def read_inputs(folder: Path):
    """Read and check every file. Returns the rows to insert; nothing touches the database here."""
    offsets = pd.read_csv(find_file(folder, OFFSETS_FILE))
    orient = pd.read_csv(find_file(folder, ORIENTATION_FILE))
    trend = pd.read_csv(find_file(folder, TREND_FILE))
    epr = pd.read_csv(find_file(folder, EPR_FILE))
    audit = pd.read_csv(find_file(folder, AUDIT_FILE))
    cross = pd.read_csv(find_file(folder, CROSS_SENSOR_FILE))
    base = pd.read_csv(find_file(folder, BASELINE_FILE))
    if len(base) != EXPECTED_TRANSECTS or not (base["2022_intersection_count"] == 1).all() \
            or (base["difference_from_500m"].abs() > 1e-3).any():
        raise RuntimeError("Baseline audit: every transect must cross the 2022 shoreline once, at 500 m.")

    # --- geometry (GeoPackage = a SQLite file)
    con = sqlite3.connect(str(find_file(folder, GEOMETRY_FILE)))
    geo_rows = con.execute(f"SELECT transect_id, sector, geom FROM {GPKG_LAYER}").fetchall()
    con.close()
    geom = {}
    sector_of = {}
    for code, sector, blob in geo_rows:
        wkb = gpkg_line_wkb(blob)
        wkb_check_line(wkb)
        geom[code] = wkb
        sector_of[code] = sector

    codes = sorted(geom)
    if len(codes) != EXPECTED_TRANSECTS:
        raise RuntimeError(f"{len(codes)} transect lines in the GeoPackage, expected {EXPECTED_TRANSECTS}.")
    if set(codes) != set(offsets["transect_id"]) or set(codes) != set(orient["transect_id"]):
        raise RuntimeError("The transect codes of the GeoPackage, the offsets and the orientation file are not the same.")
    if len(offsets) != EXPECTED_OBSERVATIONS or set(offsets["year"]) != set(YEARS):
        raise RuntimeError("The offsets file must hold 157 transects x 5 years (2018, 2020, 2022, 2024, 2026).")
    if set(trend["transect_id"]) != set(epr["transect_id"]):
        raise RuntimeError("The trend file and the end-point-rate file do not hold the same transects.")
    if len(trend) != EXPECTED_ASSESSED:
        raise RuntimeError(f"{len(trend)} assessed transects in the trend file, expected {EXPECTED_ASSESSED}.")
    if len(audit) != EXPECTED_AUDIT:
        raise RuntimeError(f"{len(audit)} rows in the 2024 audit file, expected {EXPECTED_AUDIT}.")

    # --- raw observations, and a check of the team's rates against them
    pivot = offsets.pivot(index="transect_id", columns="year", values="offset_from_2022_m")
    trend = trend.set_index("transect_id")
    epr = epr.set_index("transect_id")
    worst_ols = worst_epr = 0.0
    for code in trend.index:
        row = pivot.loc[code].dropna()
        ols = float(np.polyfit(row.index.to_numpy(float), row.to_numpy(float), 1)[0])
        worst_ols = max(worst_ols, abs(ols - float(trend.loc[code, "Trend_m_per_year"])))
        worst_epr = max(worst_epr, abs((pivot.loc[code, 2026] - pivot.loc[code, 2018]) / 8.0
                                       - float(epr.loc[code, "EPR_m_per_year"])))
        if len(row) != int(trend.loc[code, "n_years"]):
            raise RuntimeError(f"{code}: the trend file says {trend.loc[code, 'n_years']} years, the offsets hold {len(row)}.")
    print(f"Check against the raw observations: largest OLS difference {worst_ols:.2e}, largest EPR difference {worst_epr:.2e} m per year")
    if worst_ols > 1e-6 or worst_epr > 1e-6:
        raise RuntimeError("The rates in the files do not match the raw observations.")

    # --- statistics the files do not carry: p-value and Benjamini-Hochberg adjustment
    assessed = list(trend.index)
    r2 = np.array([0.0 if pd.isna(trend.loc[c, "R_squared"]) else float(trend.loc[c, "R_squared"]) for c in assessed])
    n_obs = np.array([int(trend.loc[c, "n_years"]) for c in assessed])
    p = np.array([slope_p_value(r2[i], n_obs[i]) for i in range(len(assessed))])
    adj = benjamini_hochberg(p)

    # --- review flags (they never remove a transect from the analysis)
    suspect = set(audit["transect_id"])
    dec = orient.set_index("transect_id")["orientation_decision"]
    flags = {c: [] for c in codes}
    for c in codes:
        if c in suspect:
            flags[c].append("SUSPECT_2024")
        if str(dec[c]).startswith(("RECOVERED", "REVIEW_REQUIRED")):
            flags[c].append("ORIENTATION_REVIEWED")
        if c in epr.index and abs(float(epr.loc[c, "net_change_2018_2026_m"])) >= LARGE_CHANGE_M:
            flags[c].append("LARGE_CHANGE")

    ori = orient.set_index("transect_id")["revised_orientation"]
    ori_orig = orient.set_index("transect_id")["original_orientation"]
    transects = []
    for c in codes:
        is_assessed = c in trend.index
        reasons = []
        if not is_assessed:
            missing = [int(y) for y in YEARS if pd.isna(pivot.loc[c, y])]
            if 2018 in missing or 2026 in missing:
                reasons.append("MISSING_2018_OR_2026")
            if ori[c] != STANDARD_ORIENTATION:
                reasons.append("ORIENTATION_UNRESOLVED")
        transects.append({
            "transect_id": code_to_id(c), "code": c, "sector": sector_of[c], "orientation": ori[c], "original_orientation": ori_orig[c], "orientation_decision": dec[c],
            "assessed": is_assessed,
            "exclusion_reason": None if is_assessed else ";".join(reasons) if reasons else "NOT_IN_TREND_FILE",
            "review_flag": ";".join(flags[c]) or None,
            "wkb": geom[c],
        })

    observations = []
    for r in offsets.itertuples():
        ok = r.status == "OK"
        observations.append({
            "transect_id": code_to_id(r.transect_id), "year": int(r.year), "intersected": ok,
            "distance_along": None if not ok else float(r.distance_along_transect_m),
            "offset": None if not ok else float(r.offset_from_2022_m),
            "review_flag": "SUSPECT_2024" if (r.transect_id in suspect and int(r.year) == 2024) else None,
        })

    rates = []
    for i, c in enumerate(assessed):
        rate = float(trend.loc[c, "Trend_m_per_year"])
        row = pivot.loc[c].dropna()
        label = "Accretion" if rate >= STABLE_LIMIT else "Erosion" if rate < -STABLE_LIMIT else "Stable"
        if label != trend.loc[c, "trend_class"] and not (abs(abs(rate) - STABLE_LIMIT) < 1e-9):
            raise RuntimeError(f"{c}: trend label {label} differs from the team's {trend.loc[c, 'trend_class']}")
        significant = bool(adj[i] < 0.05)
        strong = bool(r2[i] >= 0.30)
        rates.append({
            "transect_id": code_to_id(c), "sector": sector_of[c], "observed_years": int(n_obs[i]),
            "first_year": int(row.index.min()), "last_year": int(row.index.max()),
            "rate": Decimal(repr(rate)), "epr": Decimal(repr(float(epr.loc[c, "EPR_m_per_year"]))),
            "r2": float(r2[i]), "p": float(p[i]), "adj_p": float(adj[i]),
            "trend": label, "significant": significant, "strong_fit": strong,
            "reliability": ("Statistically significant" if significant
                            else "Strong fit, not significant" if strong else "Not significant"),
            "shift": round(float(epr.loc[c, "net_change_2018_2026_m"]), 2),
        })

    validation = []
    for r in cross.itertuples():
        validation.append({
            "sector": r.sector, "year": VALIDATION_YEAR, "sensor": REFERENCE_SENSOR,
            "median": round(float(r.median_distance_m), 2), "mean": round(float(r.mean_distance_m), 2),
            "p95": round(float(r.p95_distance_m), 2), "w30": round(float(r.within_30m_pct), 2),
            "w60": round(float(r.within_60m_pct), 2), "w90": round(float(r.within_90m_pct), 2),
            "len_diff": round(float(r.length_difference_pct), 2), "assessment": r.validation_assessment,
        })
    if len(validation) != EXPECTED_VALIDATION_ROWS:
        raise RuntimeError(f"{len(validation)} cross-sensor rows, expected {EXPECTED_VALIDATION_ROWS}.")
    return transects, observations, rates, validation


# ------------------------------------------------------------------ SQL
INSERT_TRANSECT = """
    INSERT INTO shoreline.transects
        (transect_id, transect_code, sector_id, orientation, original_orientation, orientation_decision, assessed, exclusion_reason, review_flag, geom)
    VALUES
        (:transect_id, :code, (SELECT sector_id FROM shoreline.sectors WHERE sector_name = :sector),
         :orientation, :original_orientation, :orientation_decision, :assessed, :exclusion_reason, :review_flag, ST_GeomFromWKB(:wkb, 32636))
"""
INSERT_OBSERVATION = """
    INSERT INTO shoreline.transect_observations
        (transect_id, obs_year, intersected, distance_along_m, offset_from_2022_m, review_flag)
    VALUES (:transect_id, :year, :intersected, :distance_along, :offset, :review_flag)
"""
INSERT_RATE = """
    INSERT INTO shoreline.transect_rates
        (transect_id, sector_id, observed_years, first_year, last_year, rate_m_per_year, epr_m_per_year,
         r_squared, p_value, adjusted_p_value, trend, significant, strong_fit, reliability_class,
         endpoint_displacement_m)
    VALUES
        (:transect_id, (SELECT sector_id FROM shoreline.sectors WHERE sector_name = :sector),
         :observed_years, :first_year, :last_year, :rate, :epr,
         :r2, :p, :adj_p, :trend, :significant, :strong_fit, :reliability, :shift)
"""
INSERT_VALIDATION = """
    INSERT INTO shoreline.cross_sensor_validation
        (sector_id, validation_year, reference_sensor, median_distance_m, mean_distance_m, p95_distance_m,
         within_30m_pct, within_60m_pct, within_90m_pct, length_difference_pct, assessment)
    VALUES
        ((SELECT sector_id FROM shoreline.sectors WHERE sector_name = :sector),
         :year, :sensor, :median, :mean, :p95, :w30, :w60, :w90, :len_diff, :assessment)
"""
# the same fit without the 2024 scene, from the raw observations
UPDATE_EXCL_2024 = """
    UPDATE shoreline.transect_rates t
    SET rate_excl_2024 = s.slope
    FROM (SELECT transect_id, regr_slope(offset_from_2022_m, obs_year) AS slope, count(*) AS n
          FROM shoreline.transect_observations
          WHERE offset_from_2022_m IS NOT NULL AND obs_year <> 2024
          GROUP BY transect_id) s
    WHERE s.transect_id = t.transect_id AND s.n >= 3
"""
# the database recalculates the OLS slope from the raw table; it must equal the stored rate
CHECK_RATES_IN_DB = """
    SELECT max(abs(t.rate_m_per_year - s.slope)), count(*)
    FROM shoreline.transect_rates t
    JOIN (SELECT transect_id, regr_slope(offset_from_2022_m, obs_year) AS slope
          FROM shoreline.transect_observations WHERE offset_from_2022_m IS NOT NULL
          GROUP BY transect_id) s USING (transect_id)
"""
# the trend label must agree with the class limits kept in risk_thresholds
CHECK_TREND_VS_RISK = """
    SELECT count(*)
    FROM shoreline.transect_rates t
    JOIN shoreline.risk_thresholds k
      ON (k.rate_min IS NULL OR t.rate_m_per_year >= k.rate_min) AND (k.rate_max IS NULL OR t.rate_m_per_year < k.rate_max)
    WHERE (t.trend = 'Stable'    AND k.risk_class <> 'MODERATE')
       OR (t.trend = 'Accretion' AND k.risk_class NOT IN ('LOW', 'VERY_LOW'))
       OR (t.trend = 'Erosion'   AND k.risk_class NOT IN ('HIGH', 'VERY_HIGH'))
"""


def literal(v):
    """One Python value as an SQL literal (used only for --sql-out)."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, bytes):
        return f"decode('{v.hex()}', 'hex')"
    if isinstance(v, Decimal):
        return str(v)
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def write_sql_file(path, transects, observations, rates, validation) -> None:
    """Write the same INSERT statements to a text file (nothing touches the database)."""
    def fill(sql, row):
        for key in sorted(row, key=len, reverse=True):
            sql = sql.replace(":" + key, literal(row[key]))
        return sql.strip() + ";"
    with open(path, "w", encoding="utf-8") as f:
        f.write("SET search_path TO shoreline, public;\nDELETE FROM shoreline.risk_assessments;\n")
        f.write("DELETE FROM shoreline.transect_rates;\nDELETE FROM shoreline.transect_observations;\n")
        f.write("DELETE FROM shoreline.transects;\nDELETE FROM shoreline.cross_sensor_validation;\n")
        for row in validation:
            f.write(fill(INSERT_VALIDATION, row) + "\n")
        for row in transects:
            f.write(fill(INSERT_TRANSECT, row) + "\n")
        for row in observations:
            f.write(fill(INSERT_OBSERVATION, row) + "\n")
        for row in rates:
            f.write(fill(INSERT_RATE, row) + "\n")
        f.write(UPDATE_EXCL_2024.strip() + ";\nSELECT shoreline.assess_risk();\n")
    print(f"Wrote {len(transects)} transects, {len(observations)} observations, {len(rates)} rates and "
          f"{len(validation)} validation rows to {path}")


# ------------------------------------------------------------------ main
def main() -> None:
    args = sys.argv[1:]
    sql_out = None
    if "--sql-out" in args:
        i = args.index("--sql-out")
        sql_out = args[i + 1]
        del args[i:i + 2]
    folder = Path(args[0] if args else DEFAULT_DATA_DIR)

    # 1) Read and check the files (nothing touches the database yet)
    transects, observations, rates, validation = read_inputs(folder)
    n_flag = sum(t["review_flag"] is not None for t in transects)
    print(f"Data folder: {folder}")
    print(f"Read: {len(transects)} transects ({len(rates)} assessed, {len(transects) - len(rates)} not), "
          f"{len(observations)} observations, {n_flag} transects flagged for review, {len(validation)} validation rows")

    if sql_out:
        write_sql_file(sql_out, transects, observations, rates, validation)
        return

    # 2) Connect (password is typed, never stored in the file)
    from sqlalchemy import create_engine, text
    from sqlalchemy.engine import URL
    password = getpass(f"Password for {DB_USER}: ")
    url = URL.create("postgresql+psycopg2", username=DB_USER, password=password,
                     host=DB_HOST, port=DB_PORT, database=DB_NAME)
    engine = create_engine(url)

    # 3) One transaction: everything succeeds, or nothing is saved
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM shoreline.risk_assessments"))
        conn.execute(text("DELETE FROM shoreline.transect_rates"))
        conn.execute(text("DELETE FROM shoreline.transect_observations"))
        conn.execute(text("DELETE FROM shoreline.transects"))
        conn.execute(text("DELETE FROM shoreline.cross_sensor_validation"))
        conn.execute(text(INSERT_VALIDATION), validation)
        conn.execute(text(INSERT_TRANSECT), transects)
        conn.execute(text(INSERT_OBSERVATION), observations)
        conn.execute(text(INSERT_RATE), rates)
        conn.execute(text(UPDATE_EXCL_2024))

        counts = {name: conn.execute(text(f"SELECT count(*) FROM shoreline.{name}")).scalar()
                  for name in ("transects", "transect_observations", "transect_rates", "cross_sensor_validation")}
        print("In database:", counts)
        if (counts["transects"], counts["transect_observations"], counts["transect_rates"],
                counts["cross_sensor_validation"]) != (EXPECTED_TRANSECTS, EXPECTED_OBSERVATIONS, EXPECTED_ASSESSED,
                                                       EXPECTED_VALIDATION_ROWS):
            raise RuntimeError("Row counts do not match what was expected; rolling back.")

        worst, n_checked = conn.execute(text(CHECK_RATES_IN_DB)).one()
        print(f"The database recalculated {n_checked} OLS slopes from the raw table: largest difference {float(worst):.2e}")
        if n_checked != EXPECTED_ASSESSED or float(worst) > 1e-6:
            raise RuntimeError("The stored rates do not match the raw observations; rolling back.")
        if conn.execute(text(CHECK_TREND_VS_RISK)).scalar() != 0:
            raise RuntimeError("A trend label disagrees with the risk_thresholds limits; rolling back.")

        # 4) Risk Class and Confidence Score, in the same transaction
        n_risk = conn.execute(text("SELECT shoreline.assess_risk()")).scalar()
        print(f"Risk assessments written: {n_risk}")
        if n_risk != EXPECTED_ASSESSED:
            raise RuntimeError("Not every assessed transect got an assessment; rolling back.")

    print("Done. Data committed.")
    print("Check the result with:  SELECT * FROM shoreline.v_sector_risk;")
    print("Then run 05_map_views.sql and check:  SELECT * FROM shoreline.v_transect_map LIMIT 5;")


if __name__ == "__main__":
    main()
