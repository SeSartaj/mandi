# Running Mandi locally

The initial local review milestone is implemented. KoBo, survey, archive, and licensing are not connected to live systems. The demo command creates synthetic records and source adapters explicitly identify their records as demonstrations.

## Full local stack (Mandi + ODK Central)

Run commands from the repository root. You need Docker Engine with the Compose plugin, Git, and Python 3 for the setup helper. The same `compose.yml` is used locally and in production; only `.env` changes.

```bash
./scripts/setup.sh      # generates secrets and clones the pinned Central release
./scripts/deploy.sh     # builds, migrates, and starts the whole stack
```

Open:

- Mandi: https://mandi.localhost:8443 — sign in with `MANDI_ADMIN_EMAIL` and `MANDI_ADMIN_PASSWORD` from `.env`.
- Central: https://collect.localhost:8443 — sign in as `ODK_ADMIN_EMAIL` with `ODK_ADMIN_PASSWORD` from `.env`.
- ODK Collect server URL: the credential shown once under **Employees → Manage → ODK Collect access**. The device must resolve `collect.localhost` and trust the local CA.

### Phone on the same LAN

ODK Collect trusts only Android system certificate authorities, so it cannot use
the internal CA. To demo on a phone connected to the same network, configure an
HTTP endpoint for Central:

```dotenv
BIND_ADDRESS=0.0.0.0
ODK_DOMAIN=10.10.6.25
PUBLIC_COLLECTION_URL=http://10.10.6.25:8080
LAN_HTTP_HOST=10.10.6.25
```

Then run `./scripts/setup.sh` and `./scripts/deploy.sh`, and issue a new collector
credential. The URL will start with `http://10.10.6.25:8080/v1/key/...`.
`PUBLIC_COLLECTION_URL` is the base URL Central puts in form lists, manifests, and
attachment links; `LAN_HTTP_HOST` controls the optional plain-HTTP Caddy route.
Leave `LAN_HTTP_HOST` empty in production. HTTP is unencrypted and is only for a
trusted local demonstration network.

`*.localhost` resolves to `127.0.0.1` in current browsers. For command-line verification, trust the generated certificate:

```bash
./scripts/local-ca.sh
curl --cacert deploy/runtime/local-ca.crt https://mandi.localhost:8443/api/health/
```

On Ubuntu, `./scripts/local-ca.sh` also prints the `update-ca-certificates` commands. Firefox may need to import the CA under **Settings → Certificates → Authorities**. Do not use the local CA in production.

Stop the stack without deleting data:

```bash
docker compose stop
```

Reset all local data deliberately (this deletes both databases and uploads):

```bash
docker compose down -v
rm -rf deploy/runtime/central backups/*
```

## Backend-only development

Mandi uses PostGIS for establishment locations. Start the Docker PostGIS database
and backend even when you are not running ODK Central. Python 3.12+ and Node 24+
are recommended for host-side tools.

```bash
scripts/dev-docker.sh start
npm --prefix mandi_frontend run dev -- --host 127.0.0.1
```

Open http://127.0.0.1:5174 and sign in with the email address of the superuser you created. The frontend API defaults to `/api/v1` on the frontend origin. Vite proxies `/api` and `/media` to Django at `127.0.0.1:8000`, so browsers on other devices do not call their own localhost. Override `VITE_API_URL` in `mandi_frontend/.env` for a separate API host; production hosting must forward `/api` and `/media` to Django. The backend loads its `.env` automatically; process environment variables take precedence.

The database image stays on the PostgreSQL 17.12 Bookworm base and adds
matching PostGIS packages. The `mandi-postgres` volume remains persistent; do
not remove it to enable spatial features.

## Docker development with live reload

The production Compose stack bakes code into images and runs gunicorn/nginx.
For local iteration use the override file instead: it bind-mounts the source and
runs Django's development server and Vite, so saving a file reloads without
rebuilding an image.

```bash
scripts/dev-docker.sh start                    # Django in Docker, Vite on the host
npm --prefix mandi_frontend run dev            # second terminal

# or run both in containers (official node image; no app image build)
scripts/dev-docker.sh start --with-frontend

# add ODK Central and the Caddy proxy
scripts/dev-docker.sh start --with-central
```

- `http://127.0.0.1:8000` — Django with autoreload, reading `mandi_backend/.env`.
- `http://127.0.0.1:5174` — Vite with HMR.
- Postgres is published on `127.0.0.1:5433` for host-side tools.

ODK Central is not started by default. `--with-central` starts
`central-service` and `central-web` plus their dependencies (Central database,
secrets, pyxform, mail, Enketo/Redis) and the Caddy proxy. Central is then at
`PUBLIC_COLLECTION_URL` with the credentials from `.env`. The flag reuses
existing `mandi-central-*` images; build them first with
`./scripts/deploy.sh --with-central` or
`docker compose -f compose.yml build central-service central-secrets central-web central-enketo`
(Central builds from a pinned Git context, so no host checkout is needed). The
first run creates fresh Central volumes and bootstraps its administrator and
service account. The proxy's Mandi route still points at `web-blue`, which this
stack does not run, so use `127.0.0.1:5174` for Mandi.

The backend image `mandi-backend:dev` is built once. Rebuild it only after
changing `requirements.txt`; the frontend container needs no build at all:

```bash
docker compose -f compose.yml -f compose.dev.yml build mandi-init
```

Common commands:

```bash
scripts/dev-docker.sh status
scripts/dev-docker.sh migrate     # manage.py migrate in the container
scripts/dev-docker.sh test        # full backend suite in the container
scripts/dev-docker.sh logs        # follow the backend log
scripts/dev-docker.sh stop        # keep the Postgres and media volumes
```

This stack uses the persistent `mandi-postgres` volume and seeds locations and
the administrator from `.env` on start. Without `--with-central` it does not start ODK Central or the Caddy
proxy. Stop the host stack first (`scripts/dev-local.sh stop`) because both
publish ports 8000 and 5174.

## Database connection refused

If `runserver` passes system checks but reports `connection refused`, the local
PostgreSQL service is stopped or unavailable. Start the backend and database
with `scripts/dev-docker.sh start`; the stack publishes PostgreSQL only on
loopback port 5433 for host-side database tools.

## Review walkthrough

1. Check the dashboard: establishment, checklist, and submission counts plus recent submissions.
2. Search establishments, create one, edit its details, and open its detail page.
3. Connect a Licensing, Survey, or Archive record. Its details appear in a separate source panel; correct a connection by disconnecting and selecting another record.
4. Open a submission from an establishment or checklist: inspect section scores, grouped answers, media, and the raw payload.
5. Filter submissions by establishment, checklist, establishment type, and date range.
6. Open **Checklists**, add a checklist with an `.xls`/`.xlsx` XLSForm, deploy it, and download the original file.
7. Visit **Inspection coverage**, **Inspection work**, **Unmatched submissions**, and **Operating status**; they require the corresponding permissions.
8. Open **Account security** to inspect sessions and, when required, enroll two-factor authentication.
9. Switch calendars, language, theme, and mobile navigation; date inputs remain Gregorian while display can use Shamsi or Qamari.

## Structure and conventions

- `mandi_backend/apps/core/models.py`: `BaseModel` with `created_at`, `updated_at`, `created_by`, and `updated_by`; `Country`, `Province`, and `District` use it.
- `mandi_backend/apps/*/services.py`: domain operations, authorization, transactions, reporting, and integration orchestration.
- Models: persistence and database constraints. API serializers: input/output shape. API views: thin service calls.
- `mandi_backend/config/api/`: views grouped by domain (`accounts`, `establishments`, `establishment_types`, `checklists`, `collection`, `odk_projects`), shared input/output serializers, and pagination/validation helpers. Views handle HTTP; domain rules and persistence stay in app services.
- `mandi_frontend/src/features/*`: Mandi screens organized like the CMS features. Pages use the copied CMS `PageSection`, `AppTitle`, `AppTable`, `AppPagination`, `AppFilterPanel`, `AppErrorState`, `AppLoader`, `AppDialog`, form components, and calendar controls.
- `mandi_frontend`: copied CMS build configuration, theme, fonts, dashboard layout/sidebar/header, shared UI/public component set, and supporting shared components, with Mandi screens and API/session adaptation.
- Establishment and source-link records are read-only in Django admin so changes cannot bypass services. Checklist add/edit (including XLSForm upload) is available as a service-backed admin form. `apps/core` provides countries, provinces, districts, and shared abstract model helpers. Account/group administration uses Django's built-in administration. Open `/admin/` on the backend port (`8000`) with a staff/superuser account; create one with `createsuperuser` if needed.
- New employees can be assigned predefined groups in their creation form by an authorized administrator. They receive only the permissions of the groups selected.

## API contract

The authenticated `GET /api/v1/schema/` endpoint returns an OpenAPI 3 contract generated from the input/output serializers plus endpoint metadata. Lists accept `page` and `page_size` (maximum 100); the copied CMS pagination controls send the selected size. API tokens are sent as `Authorization: Token <token>`. Each login creates a hashed `ApiSession` with an expiry (`API_SESSION_SECONDS`) that can be revoked per device; browsers keep the token in session storage for local review, while production clients should store it in platform secure storage.

## Permissions and calendars

Permission groups are installed by `mandi_backend/apps/accounts/migrations/0003_predefined_groups.py`; API services enforce them, and the copied CMS `Can` component guards routes and actions. The copied CMS calendar selector supports Gregorian, Shamsi, and Qamari display while API values remain Gregorian.

## Checklist deployment and collection (ODK Central)

Checklists are deployed through the configured collection provider
(`COLLECTION_PROVIDER`, default `odk`). Deployment requires the
`inspections.deploy_checklist` permission, which Mandi administrators and
integration operators receive.

- `POST /api/v1/checklists/{id}/deploy/` prepares the XLSForm, adds a first
  `select_one_from_file establishments.csv` question named `establishment_id`
  when missing, inserts read-only establishment detail rows, and publishes it.
  Set `mandi_establishment=none` in the XLSForm settings to skip the
  establishment block for forms that do not belong to an establishment;
  `mandi_establishment=optional` makes the question optional.
- All establishments are stored in **one** project-scoped Entity List named
  `establishments`. Forms narrow the selector with `choice_filter` on Entity
  properties such as `kind`, `province`, `district`, `grade`, or
  `pharmacy_type`. When Mandi adds the selector it applies, in order: the form's
  own `choice_filter`; the `mandi_establishment_filter` setting; or
  `kind = ${establishment_type}` when the form has an `establishment_type`
  question. Example settings value: `kind = 'pharmacy' and province = 'Kabul'`.
- The source is the project-scoped ODK Entity List `establishments`
  (`ODK_ENTITY_LIST`). Deployment creates the list/properties when needed,
  reconciles it with Mandi establishments, and links it to the form draft
  attachment before publishing. Central requires Entity UUIDs to be globally
  unique, so Mandi derives a deterministic UUID per establishment and project,
  stores it in `EntityBinding`, and uses that binding to resolve the submitted
  `establishment_id` back to the Mandi record.
- The access QR code Mandi issues for an employee
  (`apps/integrations/odk.py::settings_payload`) enables Collect's **auto send**,
  so a finalized form uploads as soon as the device has connectivity again
  instead of waiting in "Ready to send". `ODK_AUTOSEND` selects the network:
  `off`, `wifi_only`, `cellular_only` (default `wifi_and_cellular`). Set
  `ODK_AUTOSEND_LOCKED=1` to hide the switch from collectors
  (`admin.change_autosend=false`). Scanning the QR resets settings that are not
  in the code to their defaults, and existing installs only pick this up after a
  QR re-scan.
- Run `manage.py sync_entities --once` or
  `POST /api/v1/integrations/entities/sync/` to reconcile establishments and
  Licensing projections into Central. The worker runs it every
  `ENTITY_SYNC_INTERVAL` seconds and syncs every project used by a deployed form.
  Existing entities are updated with `force=true`; entities that exist only in
  Central are left untouched.
- The detail rows are wrapped in one `field-list` group and read properties from
  the Entity List. Forms still use `select_one_from_file establishments.csv`, so
  no form version is needed when establishment data changes.
- During deployment Mandi hides visible score/result notes from collectors by
  setting their relevance to `false()`. The `score_*`, `max_*`, `pct_*` and
  `result_pct` calculations remain in the submission, so managers still see the
  results in Mandi while employees do not see them at the end of the form.
- Adding the detail rows changes the form structure, so an already-published
  form must normally be published under a new checklist code/version rather than
  redeployed in place; Central's structure warning is reported with a hint. The
  deploy dialog also offers **Publish anyway**, which retries with Central's
  `ignoreWarnings=true` after an explicit confirmation; use it only when you
  accept that older submissions may become unreadable.
- `POST /api/v1/integrations/collection/sync/` pulls submissions from deployed
  forms. Pass `{"checklist_id": ...}` or `{"establishment_id": ...}` to limit a
  sync. Submissions from forms without an establishment are stored with no
  establishment link and receive an establishment snapshot when one is present.

## Browsing checklists and submissions

- `GET /api/v1/checklists/{id}/` returns one checklist with `submission_count`.
- `GET /api/v1/checklists/{id}/collection-submissions/` lists the submissions of
  one checklist. Query parameters: `search`, `establishment_id`, `date_from`,
  `date_to`, plus `page` and `page_size`.
- `GET /api/v1/collection-submissions/{id}/` returns one submission with scores,
  typed answers, and attachments.
- `GET /api/v1/collection-submissions/{id}/attachments/{index}/` streams an
  uploaded file through the backend.
- `form_schema` stores `types`, `paths`, `groups`, and `order`, so answers keep
  their form order and carry their section label and field type. Media questions
  render the matched upload (`_attachments`) inline; geopoints link to
  OpenStreetMap; other files appear as links.
- UI routes: `/checklists/:id` (submission browser with search and filters) and
  `/submissions/:id` (single submission with section scores, grouped answers,
  files, and raw JSON).

## Integration boundary

`GET /api/v1/integrations/establishment-choices/?kind=pharmacy` returns stable Mandi IDs as choice names and readable labels. It is an authenticated JSON export, not a live preload/pull integration.

`POST /api/v1/integrations/collection/sync/` pulls submissions from deployed forms. Submission identity is `(deployment, submission_id)`: an unchanged retry preserves the stored record, and a changed submission updates it in place. Mandi stores the raw submission plus the deployed form schema, resolves `establishment_id` through `EntityBinding`, and stores an establishment snapshot at ingestion.

Section scores are read from `score_*`, `max_*`, and `pct_*` fields when present; nothing is recalculated from unresolved paper-checklist rules. Answers, choices, groups, media, and attachments are rendered from the stored form schema and streamed through Mandi.

Source links currently allow one external record per source per establishment, and prevent the same source record from being connected to two Mandi establishments. Review this assumption if source systems represent branches or duplicates differently.

## Registry import

Licensing is configured with `LICENSING_BASE_URL` and
`LICENSING_REGISTRATION_API_KEY`. The `licensing` external system is active and
searchable by default; the catalog reports it as connected when both values are
set. Survey is configured separately with `SURVEY_BASE_URL` and
`SURVEY_REGISTRATION_API_KEY`; it imports pharmacies and wholesalers only.

To import every active Licensing category (`company`, `factory`, `pharmacy`,
`wholesale`) once and link each record as the establishment's primary identity:

```bash
.venv/bin/python mandi_backend/manage.py sync_registries --full --source licensing
```

Explicit `--once`/`--full` runs work even when continuous polling
(`LICENSING_SYNC_ENABLED`) is off. The import is idempotent: rerunning it
updates changed identities and reports unchanged records. Because Licensing is
primary, local edits to imported names and locations are blocked; use the
refresh action or rerun the import instead.

## Checks

The backend uses PostGIS and GDAL, so run its checks in the development
container rather than on a bare host Python:

```bash
scripts/dev-docker.sh test
npm --prefix mandi_frontend run build
npm --prefix mandi_frontend run lint
npm --prefix mandi_frontend run format:check
```

`scripts/dev-docker.sh test` mounts the repository read-only and runs
`scripts/test_backend.py`, which includes the deployment-script tests. Tests
create and destroy a separate PostGIS test database. The workflow in
`.github/workflows/production-checks.yml` runs the same checks plus dependency
auditing and a fresh-install smoke test.

## Stop local services

Stop the two development servers with Ctrl-C. To stop the full container stack
while preserving data:

```bash
docker compose stop
```

### Checklist metadata from XLSForm

When adding a checklist, select its XLSForm first. Mandi previews the workbook
through `POST /api/v1/checklists/metadata/` and fills `name` from
`settings.form_title` and `code` from `settings.form_id`. If no title is
provided, it uses the filename without its extension. A missing code remains an
editable required field. Manual edits and existing checklist details are
preserved when a file is selected or replaced.

The checklist code is also the ODK `form_id`. On first deployment, Central
updates the form with that ID if it already exists in the selected project, or
creates it if the ID is new. Redeploying a checklist keeps its stored form ID.
The code is locked after a deployment attempt; create another checklist with a
different code to create another ODK form. ODK form IDs must be at most 64
characters, start with a letter or underscore, and contain only letters,
numbers, dots, underscores, or hyphens.

Checklists are no longer tied to an establishment type and no longer store a
business version. Deployment links the project's `establishments` Entity List so
forms can select from all establishments; forms that ask for an establishment
type can still filter the select question with `choice_filter`. Previewing does
not store a file or create a checklist. Both `.xlsx` and the existing
LibreOffice-based `.xls` conversion are supported.

### User accounts and checklist access

In Django admin (`/admin/`), open **Accounts → Users → Add user** to create a
login and password. Choose the appropriate Mandi role groups. Enable
**Restrict checklist access** and select **Allowed checklists** to limit that
user to specific forms. With the restriction enabled, an empty list grants no
checklist access. Normal role permissions are still required; the allowlist does
not grant editing, deployment, or administration rights. Superusers retain full
access. Existing accounts remain unrestricted unless explicitly changed.

Restrictions apply to checklist and submission lists/details, related attachments,
sync/deployment operations, and corresponding admin records. A restricted user
who has permission to create a checklist automatically receives access to that
new form.

### Background audio playback

AMR recordings are converted to MP3 for browser playback through the authenticated
attachment endpoint using `?playback=1`. Install FFmpeg on the backend host (it is
already available in the development environment). The original attachment is
preserved and remains available through the endpoint without that parameter.
Temporary audio files are removed after conversion; playback streams close when
the response finishes.

### Live Licensing connection

The supplied API contract is saved in [licensing-api-reference.md](licensing-api-reference.md).
Set `LICENSING_BASE_URL`, `LICENSING_REGISTRATION_API_KEY`, and optionally
`LICENSING_TIMEOUT` in `mandi_backend/.env` (and in the root `.env` for Compose).
Automatic sync is tuned with `LICENSING_SYNC_ENABLED`, `LICENSING_SYNC_INTERVAL`,
and `LICENSING_SYNC_PAGE_SIZE`. The deployed Licensing origin is
`http://192.168.1.4:8008`; an older backup contains the previous developer-local
value `http://10.10.0.125:8001`, which must not be used. The key is stored only
in the ignored server environment. Restart the backend after changing
environment settings.

To import every active Licensing category and link each record as the primary
establishment identity:

```bash
.venv/bin/python mandi_backend/manage.py sync_registries --full --source licensing
```

The import is idempotent and works even when continuous polling is off. Because
Licensing is primary, local edits to imported names and locations are blocked;
use refresh or rerun the import instead. Development-only records must not be
mixed with production IDs: clear them before switching origins.

On an establishment detail page, linked Licensing records show a
**Licensing details** section immediately: establishment identity and status,
license number/dates and documents, location with map coordinates, ownership and
applicant contacts, technical staff, and activities/premises. Inspection dates
and checklist questions stay in the collection forms and are not copied from
Licensing. Users with `view_sourcelink` can open **Licensing → Connect** under
Source systems to search and page through applications, then select a record.

Mandi maps importer → company, factory → factory, pharmacy → pharmacy, and
wholesaler → wholesale. Source identities include category and exact application
ID (`company:APP-123`) to avoid cross-category collisions. The detail endpoint is
loaded on demand; Mandi stores only a minimal business/location projection, not
identity documents or the full upstream response. Existing Mandi source-link
permissions are enforced. List requests remain paginated; the client also accepts
a plain array response. No upstream pagination URLs are followed directly.

Verified on 2026-11-21 against production: company 429, factory 73, pharmacy 955,
wholesale 0. List, identity, and detail lookups succeeded for all populated
categories.

### Live Survey connection

The supplied API contract is saved in [survey-api-reference.md](survey-api-reference.md).
Set `SURVEY_BASE_URL` (Survey backend origin, without `/api`),
`SURVEY_REGISTRATION_API_KEY` (the same value as Survey's
`REGISTRATION_INTEGRATION_API_KEY`), and optionally `SURVEY_TIMEOUT` in
`mandi_backend/.env` and the root `.env`. Tune polling with
`SURVEY_SYNC_ENABLED`, `SURVEY_SYNC_INTERVAL` (default 300s) and
`SURVEY_SYNC_PAGE_SIZE`. Restart the backend and `registry-worker` after changing
these values; secrets remain in ignored server environment files.

```bash
.venv/bin/python mandi_backend/manage.py sync_registries --full --source survey
```

Survey imports only `pharmacy` and `wholesale` registrations. Its numeric
`application_id` is the source identity, matching the `survey_id` reference that
Licensing already exposes. Records already linked from Licensing remain
secondary mappings; records unique to Survey become new primary establishments.
Survey's list has no `next` link, so Mandi computes the page boundary from
`count`. Its integration list also supports province/district/status/grade and
other registration filters, and the detail endpoint returns the full
registration record. Mandi renders that full profile and uses Survey grade,
pharmacy type, owner and contact data in the shared Entity List when Licensing
does not manage the establishment.


### Independent employee access restrictions and quality review

Employee editing uses the shared password input with a visibility button. A blank
new password keeps the current password. Password changes use Django validation
and revoke existing Mandi API tokens.

Province and establishment type access have independent switches. A disabled
switch allows every value in that dimension; an enabled switch allows only its
selection. An enabled switch with an empty selection grants no establishment
access. The two enabled dimensions intersect. Checklist permissions still apply.
Superusers retain full access, and only superusers can change province/type
restrictions. Saved selections remain available when a switch is turned off.
ODK Collect scopes follow the same rules, including unassigned provinces when
province access is unrestricted. Revoke existing Collect credentials before
changing either switch or its selections, then provision the new scope.

The migration preserves the previous effective access: the old combined switch
becomes `restrict_province_access`; `restrict_establishment_type_access` is enabled
only for previously restricted employees with a nonempty type selection. Release
the backend, frontend, and migrations together: employee API clients should use
the two new field names instead of `restrict_establishment_access`.

Submissions have a single **Quality review** step in Mandi:

- **Pending review**: newly synced submissions, reopened decisions, or changed data.
- **Approved**: a reviewer accepted the submission data and evidence.
- **Needs correction**: data or evidence requires correction; notes are required.
- **Rejected**: the submission is not accepted; notes are required.

Approval concerns the submission's quality, not an establishment's regulatory
compliance. All existing submissions start pending; no approvals are inferred
from scores or imported provider status. Submission and inspection totals continue
to include all statuses. Lists show badges, and the submissions browser can filter
by review status.

The predefined **Mandi inspection reviewers** and **Mandi administrators** groups
receive `integrations.review_collectionsubmission`. Other groups require an
explicit grant. Reviewers retain normal checklist, province, and type restrictions
and cannot review their own submissions when their provider identity is linked to
a Mandi collector grant (including revoked grants). Unmapped external identities
cannot establish authorship and need administrative reconciliation.

`GET /api/v1/collection-submissions/{id}/reviews/` reads decision history.
`POST` to that endpoint accepts `status`, `notes`, and `expected_revision` (the
`review.revision` returned with the submission). The server sets reviewer and
timestamp and keeps decision history. A stale revision returns HTTP 409; reload
the submission before deciding again. Changes to answers, attachments, form
version, or establishment linkage reset the decision and invalidate open review
pages. Unchanged syncs and provider review metadata preserve Mandi decisions.
Review decisions are stored in Mandi and do not change ODK Central review states.

Apply these migrations using `scripts/dev-docker.sh migrate` in development or
the normal deployment migration step. A database backup was saved locally before
applying the migrations during development.
