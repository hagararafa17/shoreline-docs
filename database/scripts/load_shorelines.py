"""
load_shorelines.py   (v4)
-------------------------
Loads the sector polygons and the ANALYSIS shoreline segments (GeoPackage files
from the remote-sensing team, v2 handoff) into the PostGIS schema `shoreline`.

Run from D:\\shoreline_project with the virtual environment active:
    python scripts\\load_shorelines.py
Optional: give the data folder yourself
    python scripts\\load_shorelines.py "D:\\some\\other\\folder"

Safe to re-run: it empties both tables first, loads everything inside ONE
transaction, checks the row counts, and only then commits. If anything is
wrong, nothing is saved.
"""

import sys
from getpass import getpass
from pathlib import Path

import geopandas as gpd
import pandas as pd
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

# ------------------------------------------------------------------ settings
DEFAULT_DATA_DIR = r"D:\shoreline_project\data\Alexandria_Shoreline_v2"
DATA_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_DATA_DIR)

SECTORS_FILE = DATA_DIR / "sectors.gpkg"
SEGMENTS_FILE = DATA_DIR / "shorelines_by_sector_ANALYSIS_2018_2026_v2.gpkg"

SRID = 32636  # WGS 84 / UTM zone 36N (same CRS as the source files)

# What we expect to find; the script stops (and rolls back) if the data differs.
EXPECTED_SECTORS = 3
EXPECTED_SEGMENTS = 205
EXPECTED_BY_SOURCE = {
    "ORIGINAL_SCENES_2018_2024": 139,   # years 2018-2023
    "ALTERNATIVE_SCENE_2024": 18,        # the one alternative scene used for 2024
    "ALTERNATIVE_SCENES_2025_2026": 48,
}

DB_HOST = "localhost"
DB_PORT = 5432
DB_NAME = "shoreline_db"
DB_USER = "shoreline_user"


# ------------------------------------------------------------------ helpers
def read_checked(path: Path, geom_type: str) -> gpd.GeoDataFrame:
    """Read a GeoPackage and make sure it has the CRS and geometry type we expect."""
    if not path.exists():
        raise FileNotFoundError(f"File not found: {path}")
    gdf = gpd.read_file(path)
    if gdf.crs is None or gdf.crs.to_epsg() != SRID:
        raise ValueError(f"{path.name}: expected EPSG:{SRID}, found {gdf.crs}")
    types = set(gdf.geometry.geom_type)
    if types != {geom_type}:
        raise ValueError(f"{path.name}: expected only {geom_type}, found {types}")
    if gdf.geometry.has_z.any():
        raise ValueError(f"{path.name}: geometries have Z values; the table is 2D")
    if not gdf.geometry.is_valid.all():
        raise ValueError(f"{path.name}: contains invalid geometries")
    return gdf


def clean(value, ndigits=None):
    """Turn an empty cell (NaN/None) into None; optionally round numbers."""
    if pd.isna(value):
        return None
    if ndigits is not None:
        return round(float(value), ndigits)
    return value


# ------------------------------------------------------------------ main
def main() -> None:
    # 1) Read and check the files (nothing touches the database yet)
    sectors = read_checked(SECTORS_FILE, "Polygon")
    segments = read_checked(SEGMENTS_FILE, "LineString")
    print(f"Data folder: {DATA_DIR}")
    print(f"Read: {len(sectors)} sectors, {len(segments)} shoreline segments")

    # 2) Connect (password is typed, never stored in the file)
    password = getpass(f"Password for {DB_USER}: ")
    url = URL.create("postgresql+psycopg2", username=DB_USER, password=password,
                     host=DB_HOST, port=DB_PORT, database=DB_NAME)
    engine = create_engine(url)

    # 3) One transaction: everything succeeds, or nothing is saved
    with engine.begin() as conn:
        # Empty the tables (child table first, because it references sectors)
        conn.execute(text("DELETE FROM shoreline.shoreline_segments"))
        conn.execute(text("DELETE FROM shoreline.sectors"))

        # --- sectors
        for row in sectors.itertuples():
            conn.execute(
                text("""
                    INSERT INTO shoreline.sectors (sector_name, geom)
                    VALUES (:name, ST_SetSRID(ST_GeomFromWKB(:wkb), :srid))
                """),
                {"name": row.sector, "wkb": row.geometry.wkb, "srid": SRID},
            )

        # name -> sector_id (the database generated the ids)
        id_by_name = {
            name: sid for sid, name in
            conn.execute(text("SELECT sector_id, sector_name FROM shoreline.sectors"))
        }

        insert_segment = text("""
            INSERT INTO shoreline.shoreline_segments
                (sector_id, obs_year, segment_id, revised_segment_id,
                 dataset_source, imagery, length_m, method, status,
                 mean_boundary_distance_m, within_20m_pct,
                 proximity_status, validation_note, geom)
            VALUES
                (:sector_id, :obs_year, :segment_id, :revised_segment_id,
                 :dataset_source, :imagery, :length_m, :method, :status,
                 :mean_dist, :within_20,
                 :proximity_status, :note,
                 ST_SetSRID(ST_GeomFromWKB(:wkb), :srid))
        """)

        # --- shoreline segments (2018-2023 original scenes, 2024 alternative scene, 2025-2026 alternative scenes)
        for row in segments.itertuples():
            conn.execute(insert_segment, {
                "sector_id": id_by_name[row.sector],
                "obs_year": int(row.year),
                "segment_id": int(row.segment_id),
                "revised_segment_id": clean(row.revised_segment_id),   # empty for the 2024 scene
                "dataset_source": row.dataset_source,
                "imagery": clean(row.imagery),
                "length_m": round(float(row.length_m), 2),
                "method": clean(row.method),
                "status": row.status,
                "mean_dist": clean(row.mean_boundary_distance_m, 2),
                "within_20": clean(row.within_20m_percentage, 2),
                "proximity_status": clean(row.proximity_status),
                "note": clean(row.validation_note),
                "wkb": row.geometry.wkb,
                "srid": SRID,
            })

        # 4) Check what is now in the database BEFORE committing
        n_sec = conn.execute(text("SELECT count(*) FROM shoreline.sectors")).scalar()
        n_seg = conn.execute(text("SELECT count(*) FROM shoreline.shoreline_segments")).scalar()
        by_source = dict(conn.execute(text(
            "SELECT dataset_source, count(*) FROM shoreline.shoreline_segments GROUP BY dataset_source"
        )).all())
        print(f"In database: sectors={n_sec}, segments={n_seg}, by source={by_source}")

        if (n_sec != EXPECTED_SECTORS
                or n_seg != EXPECTED_SEGMENTS
                or by_source != EXPECTED_BY_SOURCE):
            raise RuntimeError("Row counts do not match what was expected; rolling back.")

    # Leaving the 'with' block without an error = COMMIT
    print("Done. Data committed.")


if __name__ == "__main__":
    main()
