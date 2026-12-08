"""Run from the backend image with the repository mounted at /repo."""
import logging
import os
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
os.environ.setdefault("MANDI_REPO_ROOT", str(root))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
sys.path.insert(0, str(root / "mandi_backend"))
import django
django.setup()
from django.conf import settings
from django.test.runner import DiscoverRunner

logging.disable(logging.CRITICAL)
with tempfile.TemporaryDirectory(prefix="mandi-test-media-") as media:
    settings.MEDIA_ROOT = media
    raise SystemExit(bool(DiscoverRunner(verbosity=1, interactive=False).run_tests(sys.argv[1:] or ["tests"])))
