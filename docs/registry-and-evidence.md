# Establishment ownership and external registries

Mandi keeps a small identity record locally so it can list establishments, issue XLSForms and report during upstream outages. Native records are editable. An establishment with a primary source mapping gets identity updates through that source's adapter; ordinary PATCH requests cannot overwrite it. Secondary mappings support on-demand lookups without becoming authoritative.

`EstablishmentType` and `ExternalSystem` are configurable catalogs in Django admin (`/admin/`). Codes are stable: disable entries instead of deleting or renaming codes in use. Seeded types include pharmacies, wholesalers, importers, factories, hospitals and clinics. Add a type in admin and it becomes available in the Mandi forms and XLSForm metadata. Type-specific local attributes are a JSON object; external mappings remain separate relational rows with unique `(source, external_id)` and `(establishment, source)` constraints. The database also permits only one primary mapping per establishment.

An external system catalog entry selects an adapter from `apps/integrations/registry.py`. Implement `search(kind, search, page, page_size)`, `identity(kind, external_id)` and `details(kind, external_id)` there. Credentials belong in backend environment settings. Never place them in a catalog entry or frontend bundle. Adapter identity projections expose business identity/location only. Real source links cache only the display name and synchronization time, not full profiles. New systems require code for their actual API contract; adding a catalog entry alone cannot connect an arbitrary API.

The contract a new source system must implement is documented in [external source integration contract](integration-contract.md).

The Licensing adapter implements the four-category Licensing API contract supplied with the project: company → importer, factory → factory, pharmacy → pharmacy, wholesale → wholesaler. The Survey adapter implements the pharmacy and wholesale registration endpoints, adding records that Licensing may not contain. Archive references are still derived from Licensing. No upstream writes are performed. Configure Licensing with `LICENSING_BASE_URL` and `LICENSING_REGISTRATION_API_KEY`, and Survey with `SURVEY_BASE_URL` and `SURVEY_REGISTRATION_API_KEY` (the value of Survey's `REGISTRATION_INTEGRATION_API_KEY`). The same connections power manual search/connect and automatic sync. Survey/archive support demonstration records only when `DEMO_INTEGRATIONS=1`; configure actual adapters for real use.

## Automatic registry sync

The single Compose stack includes a dedicated `registry-worker`, separate from ODK collection sync. It polls every active source with a configured adapter: Licensing and Survey today. With a source origin/key configured, it automatically creates establishments and primary source mappings, then refreshes those identities on subsequent passes. Existing secondary mappings and ownership transfers to Mandi are respected; sync never adopts them implicitly. Missing upstream records are retained locally. No names are used for automatic merging. Because Licensing already publishes the Survey ID for overlapping records, a Survey pass sees that secondary link and skips creating a duplicate.

Server-only configuration:

```dotenv
LICENSING_BASE_URL=http://192.168.1.4:8008
LICENSING_REGISTRATION_API_KEY=<read-only key>
LICENSING_TIMEOUT=15
LICENSING_SYNC_ENABLED=1
LICENSING_SYNC_INTERVAL=60
LICENSING_SYNC_PAGE_SIZE=50
SURVEY_BASE_URL=https://survey.example.com
SURVEY_REGISTRATION_API_KEY=<integration key>
SURVEY_TIMEOUT=15
SURVEY_SYNC_ENABLED=1
SURVEY_SYNC_INTERVAL=300
SURVEY_SYNC_PAGE_SIZE=50
```

Use each backend **origin**, without `/api` appended: the clients construct the
documented registration list and detail routes. The actual keys are stored only
in ignored environment files, not this document.

The deployed Licensing origin is `http://192.168.1.4:8008`. An older backup contains `http://10.10.0.125:8001`, a previous developer-local instance; do not use it. The Licensing frontend's own `.env.local` describes its browser API and is not Mandi's configuration.

Each batch fetches one page per active supported type, then fetches details for complete identity/location/status. Licensing pages are ordered by `created_at`; Survey pages follow Survey's most-recently-updated order and Mandi derives the next page from `count`. Page size is capped at 100. Page cursors survive worker restarts. The last page wraps to page one so all records are revisited; the configured interval is the pause between batches, not a promise that every establishment refreshes every minute. Per-record failures are retried on the next full pass; page failures retain their cursor, and invalid later-page 404s reset to page one. A PostgreSQL advisory lock prevents overlapping batches from separate workers/manual commands. Error/status records contain no API keys, raw profiles or upstream response bodies.

View progress/errors under **Establishments → Automatic licensing sync** or `GET /api/v1/registry/sync/`. The UI refresh button reloads status. Trigger one bounded batch with:

```sh
docker compose exec registry-worker python manage.py sync_registries --once
# one source only
docker compose exec registry-worker python manage.py sync_registries --once --source survey
```

It will report `busy` if the worker is already running a batch. Configure `MANDI_SYNC_USERNAME` to choose an existing active Mandi user with view/add/change establishment and view/change source-link permissions; the bootstrap administrator is the default. Set `LICENSING_SYNC_ENABLED=0` or `SURVEY_SYNC_ENABLED=0` to pause one source's automatic ingestion while Mandi and ODK continue operating.

## External systems page

**Establishments → External systems** (`/external-systems`) lists every active catalog entry with its connection state, last successful sync, and two actions:

- **Sync now** runs one bounded batch for that system and reports created/updated/failed counts; a second press while a batch runs reports that it is busy.
- **Complete sync** queues one complete pass. The request is executed by `registry-worker`, which may take several minutes, so the HTTP call returns immediately and the page polls for `pending` / `running` / `done` state.

- `GET /api/v1/registry/systems/` returns the same state, including `configured`, `syncable`, `can_sync`, per-category cursors, and the latest `full_sync` request.
- `POST /api/v1/registry/systems/{code}/sync/` accepts an optional `page_size` (1–100) and runs one batch.
- `POST /api/v1/registry/systems/{code}/full-sync/` queues a complete pass (202) or reports the active request (200).
- Licensing and Survey are directly syncable. Archive is delivered through Licensing, so its buttons stay disabled and its status reads **Derived from Licensing**.
- Viewing the page needs `establishments.view_establishment`; triggering either sync additionally needs view/add/change establishment and change source-link permissions.

## Workflow

1. Create local establishments with **Add establishment**, or choose **Import from registry**. Import uses exact external IDs and returns the existing local record on repeat; names are never used for automatic merging.
2. Connect secondary records in the establishment's source panels. Open their detail pages to read current upstream information.
3. **Use [source] as primary registry** transfers ownership to a connected source and refreshes its identity atomically. A failed refresh rolls back the transfer. **Refresh registry identity** updates the local identity; an outage leaves the last successful local identity available.
4. **Transfer ownership to Mandi** makes the local record editable while retaining the external mapping. The primary source must be relinquished before disconnecting/replacing its mapping.
5. New submissions capture the identity and mapped external IDs known when Mandi first receives them. Registry refreshes and unchanged submission resyncs preserve that snapshot. A corrected establishment assignment captures the corrected establishment identity. Earlier records with no snapshot are explicitly shown as having no captured identity; they are not backfilled with invented history.
6. Open a linked source to read its current upstream profile. Mandi fetches details on demand and stores only the minimal business/location projection for the primary link.

Snapshot times describe ingestion or detail retrieval, not the time an offline inspector observed the registry. Submission lists and details use the captured establishment identity when available.

## Local and server deployment

Use the existing single Compose deployment:

```sh
./scripts/deploy.sh
```

The script builds the inactive Mandi slot, backs up its database, applies migrations, checks health, switches the proxy, and updates the collection, registry, and entity workers plus the operations monitor. Routine Mandi deployments leave Central running. These migrations add tables/fields and relax old hardcoded choices, allowing the previous slot to remain up during deployment. See `docs/deployment.md` for server/domain configuration and rollback limits. The Licensing origin is private: the Ubuntu server/container must have a route to its network.

## Acceptance tests

- Create a native pharmacy with attributes such as `{"cold_storage":true}`. Edit it and verify the values persist. Add a `laboratory` type in admin; reload and verify it is offered for establishments and checklists.
- With `DEMO_INTEGRATIONS=1`, import a Survey demonstration pharmacy. Import the same ID again; verify there is only one establishment. Try editing its identity: the UI disables editing and the API rejects changes.
- Refresh the imported identity. Transfer ownership to Mandi, edit the name, then transfer it back to the connected registry. Verify the source controls identity again. Try disconnecting a primary mapping; it must fail until ownership is transferred.
- Ingest a test submission through the ODK flow. Change the current native establishment name, then resync the unchanged submission. The stored submission and its establishment snapshot must remain unchanged.
- Connect a Survey demo source to that establishment and open its detail page. Verify missing fields and unavailable upstream services produce readable messages without breaking the local establishment page. Disconnect the secondary source and verify the local establishment remains.
- For a configured live adapter, make the source unavailable. Source search/detail/refresh should give a readable error; local establishment listing/detail and submissions must still work.
- A user lacking add/change/source-link permissions must not import or transfer ownership. Existing checklist scope restrictions still apply to source detail access.
- For automatic sync, point the origin at a server exposing the documented API. Verify all four categories appear, repeat a sync and confirm no duplicates, change one upstream name/address/status, and verify its local primary identity updates while old submission snapshots stay fixed. Transfer ownership to Mandi and verify later syncs skip it.
- If the registry cannot be reached, expect visible per-category sync errors and retained local records until connectivity is restored.

Automated verification from the repository root:

```sh
POSTGRES_DB='' DJANGO_DEBUG=1 .venv/bin/python mandi_backend/manage.py test tests --noinput
cd mandi_frontend
npm test
npm run build
```

Tests use an isolated test database. Use a temporary `MEDIA_ROOT` when running against a populated checkout to keep uploaded test files separate.


## Licensing, archive and survey detail pages

The Licensing origin supplies the four application categories and the archive/survey references embedded in its records. Imported records are linked during creation, without a manual Connect step. The previous `registration` source was merged into `licensing` by migration, so existing mappings remain valid.

License detail responses supply `archive_id`/`survey_id` and embedded profiles. Import, identity refresh and automatic sync maintain those relational mappings, including unchanged identities. Automatically managed mappings follow changed/removed references. Manual mappings are preserved; conflicting references fail visibly rather than overwriting someone else's mapping. Existing imports can be backfilled with one complete pass:

```sh
docker compose exec registry-worker python manage.py sync_registries --full
```

A complete pass holds the registry lock, visits every supported category/page once and exits; the normal worker resumes afterward. If another batch holds the lock, the command reports `busy`; retry after the current batch finishes. Page errors end that category's pass, while normal polling retries later.

Establishment detail displays Licensing, Archive and Survey as separate sections. The Overview tab embeds the Licensing profile and, when a Survey link exists, the full Survey profile as well. When Survey is configured, its section loads the current Survey registration profile directly; Archive remains supplied through Licensing. If the live Survey record is unavailable, the Survey section falls back to the profile embedded in the linked Licensing record. Licensing profiles include an **Attachments** section with every attachment URL the record exposes (license, request letter, stamp, land ownership, Sharia lawyer document, finance/press responses and extras). Survey attachment URLs are shown when files exist; the unified Survey **Attachments** section covers the registration's opening letter, form attachment and other attachments, plus owner, technical-staff and Sharia-lawyer documents when the viewer has sensitive-source permission. When a registration has none, Mandi states that explicitly; when only hidden identity/professional documents exist, it explains the permission requirement. Because both sources protect files with their integration key, every document URL in a profile is replaced by a signed one-hour Mandi link; the `GET /api/v1/sources/{source}/document/` gateway fetches the file with the key and streams it back, so the key never reaches the browser and a new tab can open the document without a session. Mandi checks the mapped ID before displaying a nested profile. The page uses a curated inspection profile: establishment information, readable location, owner/co-owner contacts, technical staff, legal representative, license, and activities/premises. Internal IDs, repeated multilingual lookup objects, personal identity documents, birth information, fingerprints, tax numbers and raw workflow/finance data are omitted. Reference names display once using the selected UI language, and profile labels are translated into Dari and Pashto. The sidebar lists all configured establishment types and opens the corresponding filtered list. Unknown upstream province values remain empty instead of preventing an otherwise valid import.

Non-privileged users see the operational projection of source details; users with `view_sensitive_source_details` may see the additional fields the Licensing API exposes.

## Province and district mappings

Mandi, Licensing and Survey keep their own primary keys. Registry projections
retain `province_external_id` and `district_external_id` separately from display
names. Imports translate them through source-scoped `ProvinceMapping` and
`DistrictMapping` rows. Never put an external ID directly into a Mandi foreign key.

New location references are matched automatically when a source province name
exactly matches one active Afghan province's English or local name after Unicode
normalization, case folding, and whitespace collapsing. Ambiguous or unmatched
names enter a review queue. In Django admin, open **Integrations → Province
mappings**, filter **Review status → Needs review**, and select the correct Mandi
province. Then review **District mappings** and select a district within the
reviewed province. Source IDs/names are read-only. Manual mapping edits record the
administrator and timestamps. Grant the corresponding integrations
view/change permissions to delegated reviewers.

Imports retain source text and external IDs. Unmatched locations remain unresolved:
a new establishment has empty catalog locations, while an existing establishment
keeps its previous province/district pair. Source-link details contain
`location_review` with the pending mapping row IDs. The establishment profile and
system mappings show a notice, and External systems shows pending mapping counts.
No catalog province or district is created by a registry import.

Establishment province filters also match the primary source's stored province
name when the catalog province is empty, using the catalog's English/local names.
Text search includes catalog and primary-source location names. These read-only
search fallbacks do not approve mappings or change establishment locations;
province filters keep an assigned catalog province authoritative.

District filters likewise match the primary source's stored district and
province together when the catalog district is empty. The filter dropdown
includes source-only city districts, such as Survey's numbered urban districts,
as well as catalog districts. Source-name choices carry a local province ID so
identically named districts in different provinces remain separate. They are
search choices only and do not create or approve catalog mappings.

The establishment list and detail API also use primary-source province/district
names for display when the corresponding catalog location is empty, including
Survey imports. Multilingual source names remain plain display strings; IDs and
mapping review status are unchanged. Secondary source locations cannot override
the primary source, and a source district is not shown beneath a conflicting
catalog province. Missing source names remain empty.

A source ID remains stable across name changes. When an upstream district's
province changes, its district mapping is cleared for review. Name-only legacy
references use a separate namespace; district name keys include the external
province. They are never automatically promoted to ID mappings. Previously
imported source IDs were discarded, so historical records must obtain IDs from
a subsequent successful source refresh. Their stored names can be reviewed now.

Populate the queue from stored source projections, or apply reviewed mappings
without waiting for upstream availability:

```sh
docker compose exec backend-blue python manage.py reconcile_registry_locations
# Optionally restrict to one source:
docker compose exec backend-blue python manage.py reconcile_registry_locations --source survey
```

This command uses stored projections, preserves primary ownership, and changes
catalog locations only for primary source links. It does not update the source
sync timestamp. Otherwise the next successful sync/identity refresh applies the
reviewed locations. Existing catalog duplicates are left in place for deliberate
cleanup; this workflow does not renumber or delete location records.

A completed full-sync job with nonzero failures is shown as **failed**, including
historical jobs formerly saved as done. Successful records remain imported and
result counters remain visible. A page failure ends the current full pass and
preserves its cursor for subsequent retries. Survey polling orders by creation
time to reduce page movement while records are updated; a full pass is still a
paginated scan, not a transactional snapshot of the upstream database.

## Address formatting and sync totals

Licensing address projections use a fixed list of semantic fields (village,
neighborhood, street, market, landmark, floor and house number). The importer
selects one language variant per field, ignores database metadata and uses
`not_precise_address`/other free text as the address when supplied. Profiles and
map popups share the same ordered address formatting and omit repeated components.

Deduplicate existing flattened Licensing addresses without contacting the source:

```sh
docker compose exec backend-blue python manage.py clean_licensing_addresses
```

This retains the old value in source-link `original_address` and updates the
establishment address only when Licensing is primary and its old address still
matches. It is idempotent. Historical projections have lost their original
structured fields; refreshing from Licensing produces the new complete format.

External systems displays the number of source links currently in Mandi,
including secondary links supplied by Licensing. This differs from a full pass's
`created` count, which counts only newly created establishments during that run.
Each successful list request saves its source category's `count` and observation
time on the sync cursor. A combined source total is displayed only when every
supported category has reported a count; failures retain the previous observation.
The label explicitly describes it as the last reported total, not a live count
or proof that all records were synced.
