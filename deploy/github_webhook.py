#!/usr/bin/env python3
"""Accept GitHub push notifications and run the Mandi production deploy."""

import fcntl
import hmac
import json
import os
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore


ROUTE = "/hooks/github/deploy"
MAIN_REF = "refs/heads/main"
MAX_BODY = 25 * 1024 * 1024


class WebhookServer(ThreadingHTTPServer):
    slots = BoundedSemaphore(4)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            request.settimeout(1)
            try:
                request.sendall(b"HTTP/1.0 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n")
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


class WebhookHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def reply(self, status):
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        if self.path != ROUTE:
            return self.reply(404)
        if self.headers.get_content_type() != "application/json":
            return self.reply(415)
        signature = self.headers.get("X-Hub-Signature-256", "")
        if len(signature) != 71 or not signature.startswith("sha256=") or not signature.isascii():
            return self.reply(401)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.reply(400)
        if not 0 < length <= MAX_BODY:
            return self.reply(413)
        body = self.rfile.read(length)
        expected = "sha256=" + hmac.digest(self.server.secret, body, "sha256").hex()
        if len(body) != length or not hmac.compare_digest(expected, signature):
            return self.reply(401)

        try:
            payload = json.loads(body)
            repository_id = payload["repository"]["id"]
        except (KeyError, TypeError, ValueError, RecursionError):
            return self.reply(400)
        if repository_id != self.server.repository_id:
            return self.reply(403)
        event = self.headers.get("X-GitHub-Event")
        if event == "ping":
            return self.reply(204)
        if event != "push" or payload.get("ref") != MAIN_REF or payload.get("deleted"):
            return self.reply(204)

        # Coalesce notifications. The worker always fetches main from GitHub.
        try:
            with self.server.pending.open("xb"):
                pass
        except FileExistsError:
            pass
        except OSError:
            return self.reply(503)
        self.reply(202)


def serve():
    secret = Path("/run/mandi-webhook-secret").read_bytes().strip()
    if len(secret) < 32:
        raise ValueError("Configure a random GitHub webhook secret before starting")
    with WebhookServer(("0.0.0.0", 8081), WebhookHandler) as server:
        server.secret = secret
        server.repository_id = int(os.environ["GITHUB_REPOSITORY_ID"])
        server.pending = Path("/queue/pending")
        server.serve_forever()


def consume(root, state, remote):
    queue = state / "queue"
    pending = queue / "pending"
    processing = state / "processing"
    with (state / "worker.lock").open("a") as worker_lock:
        try:
            fcntl.flock(worker_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        if pending.exists():
            pending.replace(processing)
        elif not processing.exists() or time.time() - processing.stat().st_mtime < 300:
            return
        processing.touch()

        def git(*args):
            return subprocess.check_output(
                ["git", "-C", root, *args], text=True, timeout=90,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
            ).strip()

        try:
            # Do not advance the checkout during a manual deployment or rollback.
            with (root / "deploy/.deploy.lock").open("a") as deploy_lock:
                try:
                    fcntl.flock(deploy_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return
                if git("branch", "--show-current") != "main" or git("status", "--porcelain"):
                    raise RuntimeError("The production checkout must be on a clean main branch")
                git("fetch", "--no-tags", remote, f"{MAIN_REF}:refs/remotes/origin/main")
                revision = git("rev-parse", "refs/remotes/origin/main")
                git("merge", "--ff-only", revision)
                active = (root / "deploy/runtime/active").read_text().split()[1]
                deployed_sha = active.rsplit("-", 1)[-1]
                if len(deployed_sha) >= 7 and revision.startswith(deployed_sha):
                    print(f"{revision} is already deployed", flush=True)
                    processing.unlink()
                    return
        except (OSError, RuntimeError, subprocess.SubprocessError, IndexError) as error:
            print(f"Unable to prepare deployment; retrying in five minutes: {error}", file=sys.stderr)
            return

        print(f"Deploying {revision}", flush=True)
        result = subprocess.run([root / "scripts/deploy.sh"], cwd=root, check=False)
        if result.returncode:
            processing.replace(state / "failed")
            print(f"Deploy failed ({result.returncode}); redeliver the push after fixing the problem", file=sys.stderr)
            return
        processing.unlink()


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    elif len(sys.argv) == 4:
        consume(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), sys.argv[3])
    else:
        raise SystemExit("Usage: github_webhook.py serve | CHECKOUT STATE_DIR GIT_REMOTE")
