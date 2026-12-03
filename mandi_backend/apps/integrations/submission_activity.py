"""Form entry metadata and ODK Collect lifecycle events, separate from answers."""

import csv
import io
import math
from datetime import datetime, timezone

import requests

from django.utils.dateparse import parse_datetime

from .providers import CollectionError, provider
from .submissions import flatten_answers, normalize, submission_attachments

MAX_AUDIT_BYTES = 5 * 1024 * 1024
MAX_AUDIT_ROWS = 100_000
LIFECYCLE_EVENTS = {"form start", "form exit", "form resume", "form finalize"}


def _date(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = parse_datetime(value)
    except (ValueError, OverflowError):
        return None
    # Do not silently assign a timezone to ambiguous device metadata.
    return parsed.astimezone(timezone.utc) if parsed and parsed.tzinfo else None


def _point(value):
    if isinstance(value, dict) and value.get("type") == "Point":
        coords = value.get("coordinates") or []
        value = [coords[1], coords[0]] if len(coords) >= 2 else []
    parts = value if isinstance(value, list) else str(value or "").split()
    try:
        latitude, longitude = float(parts[0]), float(parts[1])
        accuracy = float(parts[3]) if len(parts) > 3 else None
        if not math.isfinite(latitude) or not math.isfinite(longitude) or abs(latitude) > 90 or abs(longitude) > 180:
            return None
        if accuracy is not None and (not math.isfinite(accuracy) or accuracy < 0):
            accuracy = None
        return {"latitude": latitude, "longitude": longitude, "accuracy": accuracy}
    except (TypeError, ValueError, IndexError):
        return None


def entry_metadata(data):
    values = normalize(flatten_answers(data or {}))
    start = _date(values.get("start"))
    end = _date(values.get("end"))
    duration = (end - start).total_seconds() if start and end and end >= start else None
    return {
        "started_at": start.isoformat() if start else None,
        "finished_at": end.isoformat() if end else None,
        "duration_seconds": duration,
        "location": _point(values.get("start_location")),
    }


def _audit_time(value):
    try:
        milliseconds = float(value)
        if not math.isfinite(milliseconds):
            return None
        return datetime.fromtimestamp(milliseconds / 1000, timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def parse_audit(content):
    """Count recorded lifecycle events; final submission closure is not a break."""
    reader = csv.DictReader(io.StringIO(content))
    if not reader.fieldnames or not {"event", "start", "end", "node"}.issubset(reader.fieldnames):
        raise ValueError("Invalid audit header")
    events = []
    for index, row in enumerate(reader):
        if index >= MAX_AUDIT_ROWS:
            raise ValueError("Audit row limit exceeded")
        kind = (row.get("event") or "").strip().lower()
        if kind not in LIFECYCLE_EVENTS:
            continue
        timestamp = _audit_time(row.get("start"))
        if timestamp is None:
            raise ValueError("Invalid audit timestamp")
        events.append({"type": kind, "at": timestamp.isoformat()})
    if not events:
        raise ValueError("No lifecycle events in audit")
    # Stable ordering preserves events emitted at the same millisecond.
    events.sort(key=lambda event: event["at"])
    exits = []
    interruptions = []
    pending_exit = None
    for index, event in enumerate(events):
        timestamp = _date(event["at"])
        if event["type"] == "form exit":
            # Collect writes form exit and form finalize together when saving
            # a finished form. That expected closure is not an interruption.
            neighbors = events[max(0, index - 1):index] + events[index + 1:index + 2]
            terminal = any(neighbor["type"] == "form finalize" and
                           abs((_date(neighbor["at"]) - timestamp).total_seconds()) <= 1
                           for neighbor in neighbors)
            event["terminal"] = terminal
            if not terminal:
                exits.append(event)
                pending_exit = event
        elif event["type"] in {"form resume", "form start"} and pending_exit:
            left = _date(pending_exit["at"])
            interruptions.append({
                "left_at": pending_exit["at"], "returned_at": event["at"],
                "seconds": max(0, (timestamp - left).total_seconds()),
            })
            pending_exit = None
        elif event["type"] == "form finalize":
            pending_exit = None
    return {
        "status": "available",
        "starts": sum(event["type"] == "form start" for event in events),
        "exits": len(exits),
        "resumes": sum(event["type"] == "form resume" for event in events),
        "outside_seconds": sum(item["seconds"] for item in interruptions),
        "interruptions": interruptions,
        "events": events,
    }


def submission_activity(submission):
    """Fetch only this authorized submission's audit attachment, on demand."""
    entry = entry_metadata(submission.data)
    empty_audit = {"status": "not_recorded", "starts": None, "exits": None, "resumes": None,
                   "outside_seconds": None, "interruptions": [], "events": []}
    values = normalize(flatten_answers(submission.data))
    filename = values.get("audit")
    # Only fetch filenames present in the submission's own attachment manifest.
    attachment = next((item for item in submission_attachments(submission.data)
                       if item["filename"] == filename or item["basename"].lower() == "audit.csv"), None)
    if not attachment:
        return {"entry": entry, "audit": empty_audit}
    response = None
    try:
        response = provider(submission.deployment.provider).open_attachment(
            submission.deployment, submission.submission_id, attachment["filename"],
        )
        content = bytearray()
        for chunk in response.iter_content(chunk_size=65536):
            content.extend(chunk)
            if len(content) > MAX_AUDIT_BYTES:
                raise ValueError("Audit byte limit exceeded")
        audit = parse_audit(content.decode("utf-8-sig"))
        if not entry["started_at"]:
            entry["started_at"] = next((event["at"] for event in audit["events"] if event["type"] == "form start"), None)
        if not entry["finished_at"]:
            entry["finished_at"] = next((event["at"] for event in reversed(audit["events"]) if event["type"] == "form finalize"), None)
        start, end = _date(entry["started_at"]), _date(entry["finished_at"])
        entry["duration_seconds"] = (end - start).total_seconds() if start and end and end >= start else None
        return {"entry": entry, "audit": audit}
    except (CollectionError, requests.RequestException):
        return {"entry": entry, "audit": {**empty_audit, "status": "unavailable"}}
    except (ValueError, UnicodeError, csv.Error):
        return {"entry": entry, "audit": {**empty_audit, "status": "invalid"}}
    finally:
        if response is not None:
            response.close()
