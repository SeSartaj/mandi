"""Encrypted, verified snapshots; the age private key stays off this server."""
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

STORE = Path("/backups")
STATUS = STORE / "status.json"


def run(args, **kwargs):
    # Do not log commands or upstream output: either may contain private data.
    subprocess.run(args, check=True, stderr=subprocess.PIPE, **kwargs)


def backup():
    recipient, remote = os.getenv("BACKUP_AGE_RECIPIENT"), os.getenv("BACKUP_REMOTE")
    if not recipient:
        raise RuntimeError("Set BACKUP_AGE_RECIPIENT to an age public recipient.")
    if os.getenv("ENVIRONMENT") == "production" and not remote:
        raise RuntimeError("Set BACKUP_REMOTE to off-server storage.")
    STORE.mkdir(parents=True, exist_ok=True)
    name = datetime.datetime.now(datetime.timezone.utc).strftime("mandi-%Y%m%dT%H%M%SZ")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for label, host, user, key in [("mandi", "mandi-db", "mandi", "POSTGRES_PASSWORD"), ("central", "central-db", "odk", "ODK_DB_PASSWORD")]:
            path = root / (label + ".dump")
            with path.open("wb") as out:
                run(["pg_dump", "-h", host, "-U", user, "-d", label if label == "mandi" else "odk", "-Fc"], stdout=out, env={**os.environ, "PGPASSWORD": os.environ[key]})
            run(["pg_restore", "--list", str(path)], stdout=subprocess.DEVNULL)
        run(["redis-cli", "-h", "central-redis-main", "--rdb", str(root / "redis-main.rdb")], stdout=subprocess.DEVNULL)
        run(["redis-cli", "-h", "central-redis-cache", "-p", "6380", "--rdb", str(root / "redis-cache.rdb")], stdout=subprocess.DEVNULL)
        shutil.copy("/config/mandi.env", root / "mandi.env")
        (root / "manifest.json").write_text(json.dumps({"created_at": name, "central_version": os.getenv("CENTRAL_VERSION"), "release": os.getenv("RELEASE"), "format": 1}))
        archive = root / "snapshot.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            for path in root.iterdir():
                if path != archive:
                    tar.add(path, arcname=path.name)
            for source, target in [("/media", "media"), ("/central-secrets", "central-secrets"), ("/proxy-routes", "proxy-routes")]:
                tar.add(source, arcname=target)
        with tarfile.open(archive) as tar:
            tar.getmembers()
        target = STORE / (name + ".tar.gz.age")
        partial = target.with_suffix(".partial")
        run(["age", "-r", recipient, "-o", str(partial), str(archive)])
        partial.replace(target)
        if remote:
            run(["rclone", "copyto", str(target), remote.rstrip("/") + "/" + target.name])
            run(["rclone", "check", str(STORE), remote, "--include", target.name, "--one-way", "--download"])
        cutoff = time.time() - int(os.getenv("BACKUP_RETENTION_DAYS", "30")) * 86400
        for path in STORE.glob("mandi-*.tar.gz.age"):
            if path.stat().st_mtime < cutoff:
                path.unlink()
        # Remote retention is deliberately scoped to this backup filename pattern.
        if remote:
            run(["rclone", "delete", remote, "--include", "mandi-*.tar.gz.age", "--min-age", os.getenv("BACKUP_RETENTION_DAYS", "30") + "d"])
    STATUS.write_text(json.dumps({"succeeded_at": time.time(), "error": False}))
    print("Encrypted backup verified and copied to configured storage.", flush=True)


def main():
    if "--health" in sys.argv:
        data = json.loads(STATUS.read_text())
        return int(data.get("error", True) or time.time() - data["succeeded_at"] > int(os.getenv("BACKUP_INTERVAL_SECONDS", "86400")) * 2)
    while True:
        if os.getenv("BACKUP_ENABLED", "0") == "1" or "--once" in sys.argv:
            try:
                backup()
            except Exception:
                STORE.mkdir(parents=True, exist_ok=True)
                STATUS.write_text(json.dumps({"error": True}))
                print("Backup failed; check storage, encryption recipient and database connectivity.", file=sys.stderr, flush=True)
                hook = os.getenv("OPERATIONS_ALERT_URL")
                if hook:
                    try:
                        urllib.request.urlopen(urllib.request.Request(hook, data=b'{"text":"Mandi backup failed"}', headers={"Content-Type": "application/json"}), timeout=10).close()
                    except Exception:
                        pass
                if "--once" in sys.argv:
                    return 1
        else:
            STORE.mkdir(parents=True, exist_ok=True)
            STATUS.write_text(json.dumps({"succeeded_at": time.time(), "error": False}))
        if "--once" in sys.argv:
            return 0
        time.sleep(min(int(os.getenv("BACKUP_INTERVAL_SECONDS", "86400")), 86400))


if __name__ == "__main__":
    raise SystemExit(main())
