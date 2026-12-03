# Mandi backend

Django/DRF with PostgreSQL. See [development instructions](../docs/development.md).

Domain rules, authorization, transactions, reporting queries, source linking, approval, and ingestion live in `apps/*/services.py`. API views delegate to services. Models own persistence and database constraints. Most domain administration is read-only so it cannot bypass services; checklist add/edit and inspection add use service-backed admin forms. Django admin is available at `/admin/` on the backend port (`8000`).

Run `../.venv/bin/python manage.py test tests` from this directory with PostGIS and GDAL configured, or run the tests in the development backend container. The API contract is available at `/api/v1/schema/` after authentication. Licensing and Survey support live read-only search, import, profile/document access, and scheduled registry sync. Survey imports pharmacies and wholesalers. Review external province/district mappings in Django admin before applying them to catalog locations; see [registry integration guidance](../docs/registry-and-evidence.md).

## Establishment map

`GET /api/v1/establishments/map/` accepts `west`, `south`, `east`, `north`, and
`zoom`. Below zoom 13 it returns database-aggregated `clusters` with exact counts,
centers, and bounds, without fetching individual identities or popup details.
Cells follow a fixed Web Mercator grid and become smaller as the user zooms in.
Large viewports coarsen the grid to keep at most 1,024 summaries, retaining every
geocoded establishment in the requested bounds, including wrapped viewports.

At zoom 13–24, `results` contains individual establishments when at most 2,500
match. Denser views continue returning complete area counts instead of truncating
the result. `count` is the total represented by `results` and `clusters`;
`truncated` remains false for compatibility. Cluster markers must display these
server counts directly, without clustering the summary rows again.

The optional comma-separated `kinds` parameter filters before aggregation;
omitting it includes all types and an empty value selects none. `kind_counts`
always contains the unfiltered viewport totals for the type filter menu.

## District filter choices

`GET /api/v1/establishments/district-options/?province=<local province ID>`
returns catalog and primary-source district choices with `value`, `name`,
`name_local`, `province_name`, and `province_name_local`. Omit `province` for all
provinces. Pass the returned `value` unchanged as the establishment list's
`district` filter: catalog choices use local district IDs, while source-only
choices use `name:<local province ID>:<source district name>`. Source fallbacks
match district and province on the same primary source and never override an
assigned catalog district or a conflicting catalog province.

Central collector scope setup and operational constraints are documented in [ODK Entity access](../docs/odk-entity-access.md).
