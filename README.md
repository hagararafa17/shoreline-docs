# Shoreline Analytics — Database Documentation

Documentation site for the PostGIS database of the Shoreline Analytics graduation project (Alexandria coastal erosion, Sentinel-2, five observation years 2018 / 2020 / 2022 / 2024 / 2026).

Live site: https://hagararafa17.github.io/shoreline-docs/

## What is in this repository

| Path | What it is |
|---|---|
| `index.html`, `team.html`, `method.html`, `limits.html`, `results.html`, `model.html`, `dictionary.html`, `flow.html`, `operations.html`, `404.html` | The documentation pages |
| `assets/` | Style, script, search index, icon |
| `database/sql/` | The SQL files (01, 02, 03, 04, 05, 07) |
| `database/scripts/` | `load_shorelines.py` and `load_transects.py` |
| `database/README.md` | Step-by-step guide for the five-year update |
| `database/expected_results.txt` | The numbers a correct load must produce |

## Run the update (short version)

Use only `03`, `04`, `05` and `load_transects.py`. **Do not** run `01_create_tables.sql` or `load_shorelines.py` again: they delete the shorelines. Full steps are in `database/README.md` and on the Run guide page.

```
python load_transects.py "<folder with the 8 data files>"
```

## Publishing

Settings → Pages → Deploy from a branch → `main` / root. The `.nojekyll` file must stay.
