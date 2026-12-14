# Deploy Mandi and ODK Central on Ubuntu

Mandi owns employee accounts, permissions, establishments, XLSForm originals,
checklist metadata, submission history, and external source mappings. Central owns
form execution, offline collection credentials, raw submissions, and attachments.
They communicate only over Central's authenticated HTTP API. Neither application
reads the other's database. An outage of Central does not prevent Mandi login or
access to stored records.

`compose.yml` is the only stack definition. It runs both applications in one
Compose project: Mandi (PostgreSQL, Django, React, collection and registry sync workers, Caddy)
and ODK Central (PostgreSQL 14, service, nginx, Enketo, pyxform, mail, Redis,
secrets). Caddy routes internal traffic. The published ports are controlled by
`BIND_ADDRESS`: production binds to `127.0.0.1` so a host nginx owns ports 80
and 443 (see [Host nginx entrypoint](#host-nginx-entrypoint)).

Central keeps its own database, volumes, and runtime configuration. Mandi talks
to it exclusively through Central's authenticated HTTP API, so either side can
be replaced or upgraded without changing the other's database.

Central is built directly from a pinned upstream Git context,
`https://github.com/getodk/central.git#${CENTRAL_COMMIT}`. BuildKit fetches the
repository and its `server` submodule, so no host checkout is required. Both
values are stored in `.env` as `CENTRAL_VERSION` (tag, e.g. `v2026.3.1`) and
`CENTRAL_COMMIT` (`7d6de621955c5bb6a68e098ca10c9cbb92285cdf`). Images are tagged
`${IMAGE_PREFIX}-central-*:${CENTRAL_RELEASE:-CENTRAL_VERSION}`.

A server that only runs the stack does not need the source tree if the release
images are published to a registry. See [Prebuilt release images](#prebuilt-release-images).

## First deployment

Use Ubuntu with Docker Engine, the Docker Compose plugin **2.24 or newer**, Git,
Python 3, curl, and flock. Install Docker using its
[official Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/).
Allow enough disk/RAM for two Mandi releases and Central's build; 4 CPU / 8 GB RAM
and 40 GB free disk is a sensible initial allocation, to be measured under load.
The first build downloads Node dependencies, a prebuilt Central frontend, and
LibreOffice/ffmpeg for Mandi, so it takes longer than later code deployments.

1. Clone this repository onto the server and enter it.
2. Point two DNS names to the server, e.g. `mandi.your-domain.org` and
   `collect.your-domain.org`. Allow TCP ports 80/443 and optionally UDP 443.
   Remove conflicting published services from these ports. PostgreSQL, Django,
   Central's service, and Redis have no published host ports.
3. Generate configuration and the pinned Central checkout:

   ```bash
   ./scripts/setup.sh --production
   nano .env
   ```

   Set `MANDI_DOMAIN`, `ODK_DOMAIN`, `PUBLIC_COLLECTION_URL`
   (`https://ODK_DOMAIN`, or `https://MANDI_DOMAIN` when only one hostname is
   available: Central's `/v1/*` API is also routed on the Mandi host),
   `SYSADMIN_EMAIL`, `MANDI_ADMIN_EMAIL`,
   `ODK_ADMIN_EMAIL`, and `ODK_EMAIL` to your real domains and email addresses.
   Leave `LAN_HTTP_HOST` empty in production. Keep the generated passwords/secret.
   Use distinct addresses for the Central administrator and integration user.
   Keep generated values unquoted; these deployment scripts intentionally treat
   `.env` as data and never execute it. Do not put shell code or dollar
   interpolation in this file.

   Also set `ENVIRONMENT=production` and `REQUIRE_ADMIN_MFA=1`. Generate an age
   identity offline (`age-keygen -o mandi-backup.key`), keep the private key in
   your recovery vault, and set `BACKUP_AGE_RECIPIENT` (its public key) and
   `BACKUP_REMOTE` (an rclone target). The `backups` service encrypts every
   snapshot, copies it off-server, verifies the copy, and applies
   `BACKUP_RETENTION_DAYS` retention; production refuses to run without a
   remote. Set `OPERATIONS_ALERT_URL` for backup and worker alerts. Keep
   `DATA_VOLUME_PREFIX=mandi` in production and use a distinct prefix for any
   staging stack on the same host.
4. Deploy everything with one command:

   ```bash
   ./scripts/deploy.sh
   ```

   The first run builds Central's upstream services and Mandi, starts PostgreSQL
   and Redis, runs both databases' migrations, obtains HTTPS certificates,
   bootstraps a Central administrator, a project-scoped integration account and
   the inspections project, configures the project's Mandi Entity access policy,
   creates the initial Mandi administrator, and starts periodic submission sync.
   Entity access is checked before the Mandi backend starts serving; if existing
   Central accounts require reconciliation, deployment stops for operator action.
   No demo records are created and no existing volumes are deleted.
5. Open `https://MANDI_DOMAIN`. Log in with `MANDI_ADMIN_EMAIL` and the generated
   `MANDI_ADMIN_PASSWORD` from `.env`. Central's own administrator logs in at
   `https://ODK_DOMAIN` with `ODK_ADMIN_EMAIL` / `ODK_ADMIN_PASSWORD`.

Central is pinned to `v2026.3.1` (commit
`7d6de621955c5bb6a68e098ca10c9cbb92285cdf`). The service account has the **manager**
role only on `ODK_PROJECT_ID`; it has no site administrator role. Its password
stays on the server. Mandi and Central employee passwords are independent; this
is not SSO. Only administrators who operate Central need Central web accounts.

If initial setup is interrupted, rerun the same command. It preserves existing
accounts/passwords, detects existing users/projects, and retries initialization.
If the chosen project ID does not match the ID Central allocates, the bootstrap
prints the ID; set `ODK_PROJECT_ID` accordingly and rerun. Authentication failures
are surfaced rather than resetting passwords silently.

## Routine deployment and rollback

Update the checkout to the revision you intend to release, then run one command:

```bash
./scripts/deploy.sh
```

This does not upgrade, rebuild, or restart Central, and it does not take the old
Mandi web service down for image builds. It alternates the `backend`/`web`
services between blue and green slots inside the same Compose project, backs up
Mandi’s database/uploads before migrations, applies migrations, starts the
candidate, and verifies frontend → API → PostgreSQL before Caddy switches the
route from the old slot. A public HTTPS health check must then pass. Route
failures restore the previous route. The old web/API remain running for immediate
rollback. A file lock prevents concurrent deployments. Interrupted candidates can
be replaced by rerunning deployment. The collection worker, registry worker,
entity worker, and operations monitor are all restarted onto the new image, so
no worker keeps running older code against the migrated database.

Central upgrades are explicit:

```bash
# After changing CENTRAL_VERSION and CENTRAL_COMMIT in .env
./scripts/deploy.sh --with-central
```

This takes a full encrypted backup before rebuilding and restarting only
Central's services around the pinned revision. It may require a maintenance
window because Central can run its own database migrations. For a first
installation, plain `./scripts/deploy.sh` already builds Central; no flag is
needed. Routine Mandi releases never rebuild or restart Central.

```bash
./scripts/rollback.sh
```

Rollback changes application traffic and the worker to the previous image. It
**does not reverse database migrations or restore data**. Keep release migrations
backward compatible with the previous release: add before removing/renaming,
backfill separately, then remove in a later release. Destructive migrations or
major Central/database upgrades may require a planned maintenance window.
This is minimal-downtime deployment, not a guarantee of zero downtime: schema
locks, initial TLS issuance, or incompatible application/database changes can
interrupt requests. Long in-flight requests on the old instance can complete.

Release state is in ignored `deploy/runtime/active` and `previous`. Keep `.env`,
Docker volumes, and this runtime directory across deployments. Do not run
`docker compose down -v`. Old images are intentionally retained; prune unused
images only after verifying backups and which releases you want to retain.

### Deploy automatically from GitHub

Run the installer as the account that performs Mandi deployments after the
first release. It starts the receiver on the existing Docker edge network and
adds one user cron entry. Use the numeric ID of the GitHub repository and its
HTTPS clone URL. A private repository also needs Git credentials for that
account with read access to the repository.

```bash
bash deploy/install-github-webhook.sh "$PWD" "$HOME/.config/mandi-deploy-webhook" \
  1445495340 https://github.com/SeSartaj/mandi.git mandi-proxy-1
```

In the GitHub repository's **Settings → Webhooks**, add an active webhook with
payload URL `https://inspection.afda.gov.af/hooks/github/deploy`, content type
`application/json`, SSL verification enabled, and **Just the push event**.
Enter the secret from `~/.config/mandi-deploy-webhook/secret` directly into
GitHub. The public HTTPS proxy must forward this path, the POST body, and the
GitHub headers to Mandi's Caddy endpoint.

The installer keeps a copy of its files in the state directory. If the Caddy
container is recreated from an older image that lacks the webhook import,
rerun the installer from that directory with the same arguments.

The receiver validates the signature, accepts pushes to `main` from that
repository, and queues a deployment. The worker checks the queue once a minute,
fast-forwards a clean production checkout to GitHub's `main`, and calls
`scripts/deploy.sh` when the revision differs from the active release. A GitHub
delivery with HTTP `202` means the event was queued. See the deployment result
with `journalctl -t mandi-deploy-webhook`. If a deployment fails, fix the cause
and redeliver the push from GitHub. Disable the marked cron entry before a
manual rollback if a queued push could redeploy the latest `main`.

## Forms and employees

1. Create establishments in Mandi.
2. Upload an `.xlsx` or `.xls` XLSForm in **Checklists** and deploy. Mandi keeps
   the original and sends Central a prepared copy. Each checklist gets a stable
   `mandi_<checklist-id>` Central form ID and each publish gets a unique XLSForm
   version. Changing field types may require a new checklist, because Central
   enforces compatibility with previously published forms.
3. Mandi inserts a required root `establishment_id` selector if missing, creates
   or reconciles the project's single `establishments` Entity List, and links it
   to the form before publishing. All establishments are in that one list; each
   form filters it with `choice_filter` on properties such as `kind`, `province`,
   `district`, `grade`, or `pharmacy_type`. Mandi uses the form's own filter,
   `mandi_establishment_filter`, or `kind = ${establishment_type}` when the form
   has an `establishment_type` question. Keep the Entity List current with the
   entity sync worker; changes reach devices on their next form update without
   redeploying the form. Existing custom `establishment_id` questions are
   preserved; ensure they submit the ODK Entity UUID, not an establishment name.
4. Score and result notes are hidden from collectors during deployment
   (`relevant=false()`), while the underlying calculations are still submitted
   for manager reporting.
4. Create an employee, assign Mandi permission groups, and use **Manage** to edit
   their name/position, reset passwords, change groups, deactivate accounts, and
   limit access to selected checklists.
5. In **Manage → ODK Collect access**, select one or more deployed checklists and
   create a credential. Checklists in the same ODK project share one credential;
   selecting checklists from different projects creates one credential per
   project. Copy each private server URL into ODK Collect's server settings.
   Credentials are displayed once and are not stored by Mandi. Forms can be
   downloaded for offline collection and submitted when online.
6. Revoke credentials in Mandi before deactivating an employee or narrowing their
   checklist access. Failed revocation leaves the grant active and reports the
   error so it can be retried. This avoids claiming a disabled Mandi account has
   lost Central access while its device credential still works. Password resets
   terminate the employee's Mandi API token. Existing downloaded device copies
   cannot be remotely erased by revoking server access.

The sync worker uses the initial Mandi administrator by default. Set
`MANDI_SYNC_USERNAME` to an active employee with the required checklist and
establishment permissions to use a separate account.

The sync worker retries outages every `COLLECTION_SYNC_INTERVAL` seconds
(default 60). **Sync submissions** also imports immediately. Imported records are
deduplicated by provider deployment and submission ID; an unchanged retry keeps
the existing record, and changed content updates it. Attachments are fetched on
demand through Mandi's authenticated endpoint, never public media URLs.

Mapping contract: `establishment_id` is the ODK Entity UUID selected from the
project's Entity List. Mandi resolves it through the project-scoped
`EntityBinding`, so the same establishment can be used in multiple Central
projects without UUID collisions. Existing `score_*`, `max_*`, `pct_*`, and
`title_*` calculations render in the submission viewer. Central-created
collectors should be provisioned through Mandi so their checklist access is
managed in one place. Encrypted submissions and repeat-table OData expansion are
not yet mapped; their original records remain in Central.

An interrupted deployment claim can be retried after 15 minutes. Publishing uses
Central's draft → attachment → publish sequence, so a failed upload does not
replace the published form with an incomplete draft. Forms with other required
media files need those files supplied in Central before publishing; Mandi
currently manages the workbook and the `establishments.csv` Entity List link.

## Provider boundary

`apps/integrations/providers.py` defines normalized submissions and the adapter
registry. `odk.py` implements deploy, submission pagination/normalization,
attachment streaming, form links, collector provisioning, and revocation. `collection.py` owns the
Mandi workflows. `FormDeployment`, `CollectionSubmission`, and `CollectorGrant`
store remote references independently of the checklist and Mandi user models.
To add another XLSForm service, implement/register an adapter in `COLLECTION_ADAPTERS`, provide its
configuration, and map its submission metadata to the normalized submission
contract. Core establishments, users, and submissions do not change.

Provider selection is an adapter choice, not automatic migration between
providers.

## Backups and recovery

The `backups` service runs on its own schedule (`BACKUP_ENABLED=1`,
`BACKUP_INTERVAL_SECONDS`) and on demand:

```bash
docker compose run --rm --no-deps backups python3 /opt/backup.py --once
```

Each snapshot contains custom-format PostgreSQL dumps for Mandi and Central
(validated with `pg_restore --list`), a Redis RDB for both Enketo instances (so
existing web-form links survive a restore), Mandi media, Central secrets, Caddy
route state, the environment file, and a manifest with the release and Central
version. Snapshots are encrypted with an age recipient and stored under the
`backup_data` volume; `BACKUP_REMOTE` copies them off-server and verifies the
copy with `rclone check`. Retention is applied locally and remotely. A failed
backup marks the container unhealthy and posts to `OPERATIONS_ALERT_URL`.

The private age key never lives on the server. Recovery is deliberate and
explicit about which volumes it overwrites:

```bash
./scripts/restore.sh SNAPSHOT.tar.gz.age --identity AGE_KEY mandi
```

The script takes the deployment lock, decrypts and validates the archive,
rejects unsafe member paths, restores both databases and all stateful volumes,
and prints the manifest so you can start the matching release and Central
version. It stops the writing services first. Restore into a stack whose
`DATA_VOLUME_PREFIX` matches the final argument, so staging and production
data cannot be mixed.

`./scripts/backup.sh` remains available for the legacy directory-style copy to
`backups/` when inspecting a dump by hand.

For strictly coordinated snapshots across uploads and databases, pause
writes/collectors during the backup; the routine live backup is a
separate media copy. External S3 storage, if later configured, requires its own
backup policy. Always restore into a clean matching database and start matching
application versions; do not restore an old database behind a newer schema.

## Security and session management

API tokens are per-login sessions stored hashed in `ApiSession`; they expire
after `API_SESSION_SECONDS`, are revoked on logout, password reset, or
administrative action, and can be revoked individually from **Account
security**. Login throttling is recorded in the database so the limit is shared
across Gunicorn workers.

With `REQUIRE_ADMIN_MFA=1`, administrators must enroll an authenticator app
before using the API. Enrollment returns one-time recovery codes (each works
once) and closes older sessions. If an administrator loses the device, run
`python manage.py reset_mfa <username>` from a backend container; the command
requires a staff account and logs an audit event. Access changes, collector
provisioning/revocation, merges, publishing, and MFA changes are recorded in
**Operating status → Audit history** (`/api/v1/audit/`, requires
`accounts.view_auditevent`).

## Monitoring and operating status

- Each worker writes `WorkerStatus` checkpoints; its Compose health check runs
  `manage.py check_worker` and fails when the last success is older than
  `COLLECTION_WORKER_MAX_AGE` / `REGISTRY_WORKER_MAX_AGE` /
  `ENTITIES_WORKER_MAX_AGE`.
- `operations-monitor` polls worker heartbeats and posts stale-worker alerts to
  `OPERATIONS_ALERT_URL`.
- `GET /api/v1/operations/status/` and the **Operating status** screen show the
  last successful run and error text for each worker.
- The `backups` health check fails when the last snapshot is older than twice the
  interval.

## Host nginx entrypoint

The public entrypoint can be nginx on the host instead of the Compose proxy.
The stack publishes only the front port `3007` and the internal TLS port `3443`
(`HTTP_PORT` / `HTTPS_PORT` in `.env`), so ports 80 and 443 stay free for nginx.
Host nginx terminates Let's Encrypt TLS and forwards by hostname to the stack's
internal router, so blue/green releases, the LAN Central route, and the
application health checks keep working unchanged. `BIND_ADDRESS=0.0.0.0` lets
office computers and an nginx on another host reach the stack.

Configuration, bootstrap steps, and certificate commands are in
[`deploy/nginx/`](../deploy/nginx/README.md):

- `mandi-http.conf` — temporary HTTP-only config used to obtain the first
  certificates.
- `mandi.conf` — full TLS config for `inspection.afda.gov.af` and
  `collect.inspection.afda.gov.af`, plus the default port-3007 server that serves
the Central API to phones on the LAN.

Keep ports 80/443 out of the Compose file while nginx is installed on the host;
otherwise nginx cannot bind them.

## Prebuilt release images

`.github/workflows/build-release.yml` builds and pushes versioned Mandi backend,
frontend, proxy, PostGIS, backup, and customized Central images to GHCR. On a
server without the source tree, copy `compose.yml`, `deploy/`, `scripts/`, and the
environment file, set `IMAGE_PREFIX` and `RELEASE` (plus `CENTRAL_RELEASE`), then:

```bash
docker compose up -d --wait
```

Static configuration (Caddyfile, backup program, entrypoints) is baked into the
images. Migrations, administrative bootstrap, and ODK Entity access run as
Compose initialization jobs (`mandi-init`, `collection-init`) and dependent
services wait for them. Secrets and data remain in `.env` and named volumes.
The documented acceptance test is a fresh server with Docker, `.env`, and DNS
starting the whole stack with that single command.

Images can also be transferred to a server with a slow internet link. Load every
image tag the release needs, then run the deployment without rebuilding:

```bash
./scripts/deploy.sh --no-build
```

`--no-build` verifies that the Mandi, Central, PostGIS, and supporting images
exist locally before starting the stack. Set `MANDI_RELEASE` to the tag those
images were built with, for example:

```bash
MANDI_RELEASE=20261208085338-b5ab0d3 ./scripts/deploy.sh --no-build
```

## Central upgrades and operations

Normal Mandi deployments never change Central. For a deliberate Central upgrade,
take a backup first, read ODK's release/upgrade notes, then set the tested
`CENTRAL_VERSION` and `CENTRAL_COMMIT` in `.env` and run
`./scripts/deploy.sh --with-central`. `setup.sh`/`deploy.sh` fetch the matching
tag and verify the commit before building. A checkout with local changes is
never overwritten. Follow upstream instructions for PostgreSQL major upgrades;
changing an image tag alone is not a database upgrade.

Inspect the stack with the normal Compose commands:

```bash
docker compose ps
docker compose logs --tail=100 proxy central-service central-web backend-blue backend-green worker
```

To read the active Mandi slot:

```bash
read -r SLOT RELEASE < deploy/runtime/active
printf 'active %s (%s)\n' "$RELEASE" "$SLOT"
docker compose logs --tail=100 "backend-$SLOT" "web-$SLOT"
```

References: [ODK installation](https://docs.getodk.org/central-install/),
[ODK form API](https://docs.getodk.org/central-api-form-management/),
[ODK account API](https://docs.getodk.org/central-api-accounts-and-users/),
[ODK upgrades](https://docs.getodk.org/central-upgrade/).

## Validation scope

The current checkout passes 331 backend/orchestration tests (run against
PostGIS in the backend container), 29 frontend tests, lint, and a production
frontend build. Compose configuration and the migration check pass, and the
Central Git build fetches its submodule. Earlier acceptance runs verified the
single Compose project, blue/green deployment, rollback, Central bootstrap,
form publishing, and collector provisioning.

Still to verify on the target infrastructure before launch: a fresh install from
published images with real DNS/TLS, collection from physical devices, a complete
encrypted restore into a clean stack, and load testing at expected establishment
and submission volumes. Django's optional HSTS subdomain/preload advisories
remain; deployment checks fail on errors without requiring either policy.

See [registry configuration and testing](registry-and-evidence.md) to enable automatic establishment creation and identity refresh from the Licensing and Survey APIs. Both workers are included in the same Compose project and updated by `scripts/deploy.sh`.
