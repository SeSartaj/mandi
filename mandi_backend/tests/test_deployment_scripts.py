"""Exercise deployment orchestration without touching Docker or public ports."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from django.test import SimpleTestCase

ROOT = Path(os.environ.get("MANDI_REPO_ROOT", str(Path(__file__).resolve().parents[2])))


class DeploymentScriptTests(SimpleTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        shutil.copytree(ROOT / "scripts", self.root / "scripts")
        shutil.copy(ROOT / ".env.example", self.root / ".env.example")
        shutil.copy(
            ROOT / ".env.production.example", self.root / ".env.production.example"
        )
        (self.root / "deploy").mkdir()
        (self.root / "bin").mkdir()
        self.log = self.root / "commands.log"
        commands = {
            "docker": """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$COMMAND_LOG"
if [[ "$*" == *"--wait-timeout 240"* && "${FAIL_CANDIDATE:-}" == 1 ]]; then exit 1; fi
if [[ "$*" == *"configure_odk_access"* && "${FAIL_ACCESS_SETUP:-}" == 1 ]]; then exit 1; fi
if [[ "$*" == *" cp proxy:"* ]]; then
  printf 'test-public-ca' > "${@: -1}"
fi
if [[ "$*" == *" czf - "* ]]; then tar czf - --files-from /dev/null; fi
exit 0
""",
            "curl": '#!/usr/bin/env bash\n[[ "${FAIL_PUBLIC:-}" != 1 ]]\n',
            "git": "#!/usr/bin/env bash\necho abc1234\n",
        }
        for name, content in commands.items():
            path = self.root / "bin" / name
            path.write_text(content)
            path.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": str(self.root / "bin") + ":" + os.environ["PATH"],
            "COMMAND_LOG": str(self.log),
        }
        self.run_script("setup.sh")
        path = self.root / ".env"
        path.write_text(path.read_text().replace("example.org", "review.invalid"))

    def run_script(self, name, *, check=True, extra_env=None):
        return subprocess.run(
            [str(self.root / "scripts" / name)],
            cwd=self.root,
            env={**self.env, **(extra_env or {})},
            check=check,
            capture_output=True,
            text=True,
        )

    def test_public_mandi_host_also_serves_the_collect_api(self):
        caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
        self.assertEqual(caddyfile.count("handle /v1/*"), 2)
        self.assertIn("reverse_proxy central-service:8383", caddyfile)

    def test_github_webhook_route_precedes_the_frontend_catch_all(self):
        route = (ROOT / "deploy" / "github-webhook.caddy").read_text()
        self.assertIn("handle /hooks/github/deploy", route)
        self.assertIn("reverse_proxy deploy-webhook:8081", route)
        caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
        imports = [line for line in caddyfile.splitlines() if "github-webhook" in line]
        self.assertEqual(len(imports), 2)
        for line in imports:
            self.assertTrue(line.strip().startswith("import "))

    def test_public_domain_serves_web_forms_and_internal_enketo_route(self):
        caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
        self.assertEqual(caddyfile.count("import mandi_webform_routes"), 2)
        self.assertIn("@mandi_webform_pages path /f /f/*", caddyfile)
        self.assertIn("reverse_proxy central-web:80", caddyfile)
        self.assertIn("header_up Host {$ODK_DOMAIN}", caddyfile)
        self.assertIn("path_regexp ^/assets/(forms/", caddyfile)
        self.assertIn("web-form-renderer-", caddyfile)
        self.assertIn("import /etc/caddy/routes/internal.caddy", caddyfile)
        entrypoint = (ROOT / "deploy" / "proxy-entrypoint.sh").read_text()
        self.assertIn("https://${MANDI_DOMAIN:-mandi.localhost}:443", entrypoint)
        self.assertIn("reverse_proxy central-service:8383", entrypoint)
        compose = (ROOT / "compose.yml").read_text()
        self.assertIn(
            "aliases: ['${ODK_DOMAIN:-collect.localhost}', '${MANDI_DOMAIN:-mandi.localhost}']",
            compose,
        )

    def test_enketo_linked_server_uses_public_collection_url(self):
        compose = (ROOT / "compose.yml").read_text()
        self.assertIn(
            "CENTRAL_PUBLIC_URL: ${PUBLIC_COLLECTION_URL:?Set PUBLIC_COLLECTION_URL in .env}",
            compose,
        )
        self.assertIn(
            "./deploy/central/enketo-config.json.template:/srv/src/enketo/packages/enketo-express/config/config.json.template:ro",
            compose,
        )
        template = (ROOT / "deploy" / "central" / "enketo-config.json.template").read_text()
        self.assertIn('"server url": "${CENTRAL_PUBLIC_URL}"', template)
        self.assertIn('"url": "${BASE_URL}/login?next={RETURNURL}"', template)

    def test_web_forms_pwa_manifest_and_service_worker_routes(self):
        caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
        self.assertIn("handle /f/sw.js", caddyfile)
        self.assertIn("Service-Worker-Allowed", caddyfile)
        self.assertIn("handle /wf-init-check.js", caddyfile)
        self.assertIn("handle /site.webmanifest", caddyfile)
        self.assertIn("rewrite * /api/v1/web-form-manifest/", caddyfile)
        self.assertIn("handle /f/icon-192.png", caddyfile)
        self.assertIn("handle /f/icon-512.png", caddyfile)
        self.assertIn("handle /f/collect/*", caddyfile)
        self.assertIn("rewrite * /portal.html", caddyfile)
        self.assertIn("handle /wf-drafts.js", caddyfile)
        self.assertIn("rewrite * /drafts.js", caddyfile)
        self.assertIn("handle /wf-form-actions.js", caddyfile)
        self.assertIn("rewrite * /form-actions.js", caddyfile)
        self.assertIn("file_server", caddyfile)
        dockerfile = (ROOT / "deploy" / "proxy.Dockerfile").read_text()
        self.assertIn("COPY webforms-pwa /etc/caddy/webforms-pwa", dockerfile)
        script = (ROOT / "deploy" / "webforms-pwa" / "wf-init-check.js").read_text()
        self.assertIn("navigator.serviceWorker", script)
        self.assertIn("register('/f/sw.js', { scope: '/f/' })", script)
        self.assertIn("/api/v1/web-form-manifest/", script)
        worker = (ROOT / "deploy" / "webforms-pwa" / "sw.js").read_text()
        self.assertIn("CACHE_URLS", worker)
        self.assertIn("'/v1/'", worker)
        self.assertIn("offlineNavigationResponse", worker)
        self.assertIn("mandi-webforms-queue", worker)
        self.assertIn("SUBMISSION_PATH", worker)
        self.assertIn("handleSubmissionRequest", worker)
        self.assertIn("syntheticQueuedResponse", worker)
        self.assertIn("instanceId: info.instanceId", worker)
        self.assertIn("flushQueue", worker)
        self.assertIn("isPermanentQueueStatus", worker)
        self.assertIn("permanent", worker)
        self.assertIn("FLUSH_QUEUE", script)
        self.assertIn("queueSummary", script)
        self.assertIn("mandi-offline-queue", script)
        self.assertIn("'/wf-drafts.js'", worker)
        self.assertIn("'/wf-form-actions.js'", worker)
        self.assertIn("importScripts('/wf-drafts.js')", worker)
        self.assertIn("mandi-draft-send", worker)
        self.assertIn("flushDrafts", worker)
        self.assertIn("periodicsync", worker)
        self.assertIn("FLUSH_DRAFTS", worker)
        self.assertIn("cachedPortalFallback", worker)
        self.assertIn("/wf-drafts.js", script)
        self.assertIn("/wf-form-actions.js", script)
        portal = (ROOT / "deploy" / "webforms-pwa" / "portal.html").read_text()
        self.assertIn("/api/v1/web-form-portal/", portal)
        self.assertIn("mandi-webforms-v2", portal)
        self.assertIn("discoverStaticAssets", portal)
        self.assertIn("prefetchForm", portal)
        self.assertIn("mandi-portal-url", portal)
        self.assertIn("/wf-drafts.js", portal)
        self.assertIn("outbox-card", portal)
        self.assertIn("mandi-portal-static-v3", portal)
        self.assertIn("/api/v1/web-form-manifest/?start=", portal)
        self.assertIn("refreshOutbox", portal)
        self.assertIn("registerBackgroundSend", portal)
        self.assertIn("ensureBackgroundSend", portal)
        self.assertIn("waitingForConnection", portal)
        self.assertIn("deleteDraftIfUnlocked", portal)
        self.assertIn("queuedRetry", portal)
        self.assertIn("portalRetryQueued", portal)
        self.assertIn("portalDeleteQueued", portal)
        drafts = (ROOT / "deploy" / "webforms-pwa" / "drafts.js").read_text()
        self.assertIn("MandiDrafts", drafts)
        self.assertIn("mandi-webforms-drafts", drafts)
        self.assertIn("sendDraft", drafts)
        self.assertIn("listQueued", drafts)
        self.assertIn("deleteQueued", drafts)
        self.assertIn("attachmentNames", drafts)
        self.assertIn("saveDraftRecord", drafts)
        self.assertIn("claimDraft", drafts)
        self.assertIn("flushPendingDrafts", drafts)
        self.assertIn("registerBackgroundSend", drafts)
        self.assertIn("sendLockOwner", drafts)
        self.assertIn("periodicSync", drafts)
        self.assertIn("waitingForConnection", drafts)
        actions = (ROOT / "deploy" / "webforms-pwa" / "form-actions.js").read_text()
        self.assertIn("mandi-form-actions", actions)
        self.assertIn("mandi-camera-only", actions)
        self.assertIn("restoreDraftValues", actions)
        self.assertIn("capturePayload", actions)
        self.assertIn("applyDirAuto", actions)
        self.assertIn("onFinalizeClicked", actions)
        self.assertIn("onSendClicked", actions, portal)
        self.assertIn("registerBackgroundSend", actions)
        self.assertIn("saveDraftRecord", actions)
        self.assertIn("syncDraftFromStore", actions)
        self.assertIn("waitingForConnection", actions)
        self.assertIn("mandi-webforms-v2", portal)
        self.assertIn("discoverStaticAssets", portal)
        self.assertIn("prefetchForm", portal)
        self.assertIn("mandi-portal-url", portal)

    def test_setup_generates_secrets_once_and_never_executes_dotenv(self):
        path = self.root / ".env"
        original = path.read_text()
        self.run_script("setup.sh")
        self.assertEqual(path.read_text(), original)
        for key in (
            "DJANGO_SECRET_KEY",
            "POSTGRES_PASSWORD",
            "ODK_PASSWORD",
            "ODK_ADMIN_PASSWORD",
            "MANDI_ADMIN_PASSWORD",
        ):
            self.assertTrue(
                next(
                    line.partition("=")[2]
                    for line in original.splitlines()
                    if line.startswith(key + "=")
                )
            )
        path.write_text(original + f"UNTRUSTED=$(touch {self.root / 'executed'})\n")
        self.run_script("deploy.sh")
        self.assertFalse((self.root / "executed").exists())

    def test_alternating_slots_and_rollback_preserve_previous_release(self):
        self.run_script("deploy.sh")
        first = (self.root / "deploy/runtime/active").read_text()
        self.assertTrue(first.startswith("blue "))
        self.run_script("deploy.sh")
        self.assertTrue(
            (self.root / "deploy/runtime/active").read_text().startswith("green ")
        )
        self.assertEqual((self.root / "deploy/runtime/previous").read_text(), first)
        self.run_script("rollback.sh")
        self.assertEqual((self.root / "deploy/runtime/active").read_text(), first)
        self.assertEqual(
            (self.root / "deploy/runtime/routes/mandi.caddy").read_text(),
            "reverse_proxy web-blue:80\n",
        )
        log = self.log.read_text()
        self.assertNotIn("down -v", log)
        self.assertLess(log.index("build --pull"), log.index("up -d --wait"))
        self.assertLess(
            log.rindex("configure_odk_access"),
            log.rindex(
                "up -d --no-deps --wait --wait-timeout 240 backend-green web-green"
            )
        )

    def test_first_install_configures_access_before_starting_the_backend(self):
        self.run_script("deploy.sh")
        log = self.log.read_text()
        self.assertLess(
            log.index("configure_odk_access"),
            log.rindex("up -d --wait --wait-timeout 900"),
        )

    def test_access_setup_failure_does_not_change_live_route(self):
        self.run_script("deploy.sh")
        active = (self.root / "deploy/runtime/active").read_text()
        route = (self.root / "deploy/runtime/routes/mandi.caddy").read_text()
        result = self.run_script(
            "deploy.sh", check=False, extra_env={"FAIL_ACCESS_SETUP": "1"}
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / "deploy/runtime/active").read_text(), active)
        self.assertEqual(
            (self.root / "deploy/runtime/routes/mandi.caddy").read_text(), route
        )

    def test_failed_candidate_does_not_change_live_route(self):
        self.run_script("deploy.sh")
        active = (self.root / "deploy/runtime/active").read_text()
        route = (self.root / "deploy/runtime/routes/mandi.caddy").read_text()
        result = self.run_script(
            "deploy.sh", check=False, extra_env={"FAIL_CANDIDATE": "1"}
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / "deploy/runtime/active").read_text(), active)
        self.assertEqual(
            (self.root / "deploy/runtime/routes/mandi.caddy").read_text(), route
        )

    def test_failed_public_health_restores_previous_route(self):
        self.run_script("deploy.sh")
        active = (self.root / "deploy/runtime/active").read_text()
        result = self.run_script(
            "deploy.sh", check=False, extra_env={"FAIL_PUBLIC": "1"}
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / "deploy/runtime/active").read_text(), active)
        self.assertEqual(
            (self.root / "deploy/runtime/routes/mandi.caddy").read_text(),
            "reverse_proxy web-blue:80\n",
        )
