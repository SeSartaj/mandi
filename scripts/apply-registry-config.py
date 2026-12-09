#!/usr/bin/env python3
"""Copy Licensing/Survey settings from a source env file into the stack .env.

Run on the server from the stack directory:

    python3 apply-registry-config.py /path/to/dev.env

The source file can be a copy of the development .env. Only LICENSING_* and
SURVEY_* keys are copied; both sync switches are forced on.
"""
import re
import sys
from pathlib import Path

if len(sys.argv) != 2:
    raise SystemExit("Usage: apply-registry-config.py SOURCE_ENV")

source = Path(sys.argv[1])
env = Path(".env")
if not source.is_file() or not env.is_file():
    raise SystemExit("SOURCE_ENV and .env must both exist")

updates = {}
for line in source.read_text().splitlines():
    if re.match(r"^(LICENSING|SURVEY)_[A-Z0-9_]+=", line):
        key, value = line.split("=", 1)
        updates[key] = value
updates["LICENSING_SYNC_ENABLED"] = "1"
updates["SURVEY_SYNC_ENABLED"] = "1"

text = env.read_text()
for key, value in updates.items():
    pattern = re.compile(r"^%s=.*$" % re.escape(key), re.MULTILINE)
    if pattern.search(text):
        text = pattern.sub(lambda _: "%s=%s" % (key, value), text, count=1)
    else:
        if not text.endswith("\n"):
            text += "\n"
        text += "%s=%s\n" % (key, value)
env.write_text(text)
print("Applied %d registry settings; both sync switches are on." % len(updates))
