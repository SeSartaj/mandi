"""Helpers that turn raw collection submissions into displayable inspection data."""

import mimetypes
from io import BytesIO
from pathlib import Path
import re
from zipfile import BadZipFile

INSPECTION_FINDINGS_GROUP = "inspection_findings"
INSPECTION_FINDINGS_GATE = "has_inspection_findings"

META_KEYS = {
    "_id",
    "_uuid",
    "_submission_time",
    "_submitted_by",
    "_status",
    "_geolocation",
    "_attachments",
    "_notes",
    "_tags",
    "_validation_status",
    "_xform_id_string",
    "deviceid",
    "device_id",
    "formhub/uuid",
    "meta/instanceID",
    "meta/instanceName",
    "meta/deprecatedID",
    "start",
    "end",
    "today",
    "audit",
    "start_location",
    "instanceID",
    "uuid",
    "rootUuid",
    "__version__",
    "_version",
    # The linkage key for the establishment itself; shown on the page header.
    "establishment_id",
    INSPECTION_FINDINGS_GROUP,
    INSPECTION_FINDINGS_GATE,
}

SECTION_SCORE_PREFIXES = ("score_", "max_", "pct_", "title_", "order_")
COMPUTED_KEYS = {"result_pct", "result_percent", "score_total", "max_total"}
METADATA_LABELS = {
    "inspection_date": {"en": "Inspection date", "fa": "تاریخ بازرسی", "ps": "د تفتیش نېټه"},
    "inspection_location": {"en": "Inspection location", "fa": "محل بازرسی", "ps": "د تفتیش ځای"},
}
BOOLEAN_LABELS = {
    True: {"en": "Yes", "fa": "بلی", "ps": "هو"},
    False: {"en": "No", "fa": "نخیر", "ps": "نه"},
}

# Fallback section order for submissions that predate the ``title_``/``order_``
# fields emitted by the generated AFDA checklists.
SECTION_ORDER_HINT = (
    "license",
    "legality",
    "label",
    "narcotics",
    "storage",
    "building",
    "staff",
)

# Labels for the same indices, used only when a submission predates the
# ``title_<key>`` field emitted by the generated AFDA checklists.
SECTION_LABEL_HINT = {
    "license": "جواز فعالیت",
    "legality": "قانونی بودن ادویه",
    "label": "لیبل ادویه",
    "narcotics": "ادویه مخدر و تحت کنترول",
    "storage": "شرایط نگهداری",
    "building": "وضعیت ساختمان",
    "staff": "کارمندان و خدمات",
}

_REPEAT_INDEX = re.compile(r"\[\d+\]")


def leaf_name(path):
    """Collapse grouped and repeated submission paths to the bare question name.

    Collection forms store answers inside their group or repeat, for example
    ``sec2/q2_1`` or ``samples[2]/sample_trade_name``; the XLSForm name is
    ``q2_1`` / ``sample_trade_name``.
    """
    return _REPEAT_INDEX.sub("", str(path).rsplit("/", 1)[-1])


def normalize(data):
    """Return the submission keyed by question name, in form order."""
    normalized = {}
    for key, value in (data or {}).items():
        # ``meta/`` and ``formhub/`` hold device bookkeeping, never answers.
        if str(key).startswith(("meta/", "formhub/")):
            continue
        name = leaf_name(key)
        if name:
            normalized[name] = value
    return normalized


def first_label(value):
    """Collection forms store labels as one entry per translation; take the default one."""
    if isinstance(value, list):
        for item in value:
            if item:
                return str(item)
        return ""
    return str(value) if value else ""


def _label_translations(row):
    translations = {}
    for key, value in row.items():
        if not isinstance(key, str) or not key.startswith("label::") or not value:
            continue
        language = key.split("::", 1)[1]
        match = re.search(r"\(([a-z]{2}(?:[-_][a-z]{2})?)\)\s*$", language, re.I)
        if match:
            code = match.group(1).replace("_", "-").split("-", 1)[0].lower()
        else:
            normalized = language.casefold()
            code = normalized if normalized in {"en", "fa", "ps"} else next(
                (
                    code
                    for names, code in (
                        (("pashto", "pushto"), "ps"),
                        (("dari", "farsi", "persian"), "fa"),
                        (("english",), "en"),
                    )
                    if any(name in normalized for name in names)
                ),
                "",
            )
        if code:
            translations[code] = str(value)
    return translations


def form_schema(asset):
    """Describe the deployed form.

    Returns ``labels`` (question name to label), ``choices`` (question name to
    ``{choice value: label}``), ``types`` (question name to XLSForm type),
    ``paths`` (question name to submission path), ``groups`` (group name to label),
    ``repeats`` (repeat group names) and ``repeat_questions`` (question name to the
    repeat group that contains it).
    """
    content = (asset or {}).get("content") or {}
    survey = content.get("survey") or []
    choices = content.get("choices") or []

    labelled_choices = {}
    translated_choices = {}
    for choice in choices:
        list_name = choice.get("list_name")
        if not list_name:
            continue
        choice_name = str(choice.get("name"))
        labelled_choices.setdefault(list_name, {})[choice_name] = first_label(choice.get("label"))
        translations = _label_translations(choice)
        if translations:
            translated_choices.setdefault(list_name, {})[choice_name] = translations

    labels = {}
    label_translations = {}
    choice_labels = {}
    choice_translations = {}
    node_types = {}
    paths = {}
    groups = {}
    group_translations = {}
    order = []
    repeats = []
    repeat_questions = {}
    group_stack = []
    for node in survey:
        name = node.get("name")
        if not name:
            continue
        node_type = str(node.get("type") or "")
        if node_type in ("begin_group", "begin_repeat"):
            group_stack.append((name, node_type == "begin_repeat"))
            if node_type == "begin_repeat":
                repeats.append(name)
            groups[name] = first_label(node.get("label"))
            translations = _label_translations(node)
            if translations:
                group_translations[name] = translations
            continue
        if node_type in ("end_group", "end_repeat"):
            if group_stack:
                group_stack.pop()
            continue

        enclosing = next((group for group, is_repeat in reversed(group_stack) if is_repeat), "")
        if enclosing:
            repeat_questions[name] = enclosing

        order.append(name)
        labels[name] = first_label(node.get("label"))
        translations = _label_translations(node)
        if translations:
            label_translations[name] = translations
        node_types[name] = node_type
        path = node.get("$xpath")
        if path:
            paths[name] = str(path).split(" ")[0]

        # Deployed selects use ``type: select_one`` plus
        # ``select_from_list_name``; XLSForms use ``select_one <list>``.
        list_name = node.get("select_from_list_name") or ""
        if not list_name:
            for prefix in ("select_one ", "select_multiple "):
                if node_type.startswith(prefix):
                    list_name = node_type[len(prefix) :].strip()
                    break
        if list_name in labelled_choices:
            choice_labels[name] = labelled_choices[list_name]
            if list_name in translated_choices:
                choice_translations[name] = translated_choices[list_name]
    return {
        "labels": labels,
        "label_translations": label_translations,
        "choices": choice_labels,
        "choice_translations": choice_translations,
        "types": node_types,
        "paths": paths,
        "groups": groups,
        "group_translations": group_translations,
        "order": order,
        "repeats": repeats,
        "repeat_questions": repeat_questions,
    }


def form_schema_from_xlsform(record):
    """Recover translated question metadata for deployments created before it was stored."""
    if not record or not record.xlsform:
        return {}
    from openpyxl import load_workbook

    from .xlsform import XlsFormError, _as_xlsx

    try:
        with record.xlsform.open("rb") as source:
            content, _ = _as_xlsx(Path(record.xlsform.name).name, source.read())
        workbook = load_workbook(BytesIO(content), data_only=True, read_only=True)
    except (OSError, ValueError, BadZipFile, XlsFormError):
        return {}

    def records(sheet_name, required_headers):
        if sheet_name not in workbook.sheetnames:
            return []
        sheet = workbook[sheet_name]
        header_row = None
        headers = []
        # Read-only sheets can report no dimensions, so scan the first rows only.
        for row_number, values in enumerate(sheet.iter_rows(values_only=True), start=1):
            if row_number > 10:
                break
            candidate = [str(value).strip() if value is not None else "" for value in values]
            if required_headers.issubset(candidate):
                header_row = row_number
                headers = candidate
                break
        if header_row is None:
            return []
        result = []
        for values in sheet.iter_rows(min_row=header_row + 1, values_only=True):
            row = {header: value for header, value in zip(headers, values) if header}
            if row.get("name"):
                result.append(row)
        return result

    asset = {
        "content": {
            "survey": records("survey", {"type", "name"}),
            "choices": records("choices", {"list_name", "name"}),
        }
    }
    workbook.close()
    return form_schema(asset)


def group_name(path):
    """Return the parent group/repeat name for a submission question path."""
    parts = [part for part in str(path or "").split("/") if part]
    return _REPEAT_INDEX.sub("", parts[-2]) if len(parts) > 1 else ""


_MEDIA_KINDS = (("image/", "image"), ("audio/", "audio"), ("video/", "video"))


def media_kind(mimetype):
    value = (mimetype or "").lower()
    for prefix, kind in _MEDIA_KINDS:
        if value.startswith(prefix):
            return kind
    if "pdf" in value:
        return "pdf"
    return "file"


def submission_attachments(data):
    """List the uploaded files of a submission, in ``_attachments`` order."""
    attachments = []
    for item in (data or {}).get("_attachments") or []:
        if not isinstance(item, dict):
            continue
        filename = item.get("filename") or item.get("media_file_basename") or ""
        if not filename:
            continue
        attachments.append(
            {
                "index": len(attachments),
                "filename": filename,
                "basename": str(filename).rsplit("/", 1)[-1],
                "mimetype": item.get("mimetype") or mimetypes.guess_type(filename)[0] or "",
                "kind": media_kind(item.get("mimetype") or mimetypes.guess_type(filename)[0]),
                "download_url": item.get("download_url")
                or item.get("download_medium_url")
                or item.get("download_large_url")
                or "",
            }
        )
    return attachments


def _answer_media(value, attachments):
    """Match the media filenames recorded as an answer to the uploads list."""
    if not attachments or isinstance(value, (dict, list)) or value is None:
        return []
    tokens = set(str(value).split())
    matched = []
    for attachment in attachments:
        if attachment["filename"] in tokens or attachment["basename"] in tokens:
            matched.append(
                {
                    "index": attachment["index"],
                    "filename": attachment["basename"],
                    "mimetype": attachment["mimetype"],
                    "kind": attachment["kind"],
                    "url": None,
                }
            )
    return matched


def submission_findings(data, schema, attachments):
    """Keep each repeat entry and its own evidence together in the review UI."""
    rows = data.get(INSPECTION_FINDINGS_GROUP)
    if not isinstance(rows, list) or data.get(INSPECTION_FINDINGS_GATE) == "no":
        return []

    labels = (schema.get("choices") or {}).get("finding_category") or {}
    translations = (schema.get("choice_translations") or {}).get("finding_category") or {}
    findings = []
    for row in rows:
        if not isinstance(row, dict) or not row.get("finding_category"):
            continue
        category = str(row["finding_category"])
        has_evidence = row.get("finding_has_evidence") == "yes"
        findings.append({
            "category": category,
            "label": labels.get(category) or category,
            "label_translations": translations.get(category, {}),
            "note": str(row.get("finding_note") or ""),
            "has_evidence": has_evidence,
            "media": _answer_media(row.get("finding_photo"), attachments) if has_evidence else [],
        })
    return findings


def _as_float(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def _leading_number(value):
    """Parse the section number from ``title_<key>`` labels such as "۲. جواز فعالیت"."""
    if not value:
        return None
    match = re.match(r"(\d+)", str(value).translate(_DIGITS).strip())
    return float(match.group(1)) if match else None


def _section_rank(suffix, data):
    """Sort key for a section, since submission JSON keys are unordered."""
    explicit = _as_float(data.get(f"order_{suffix}"))
    if explicit is not None:
        return explicit
    numbered = _leading_number(data.get(f"title_{suffix}"))
    if numbered is not None:
        return numbered
    if suffix in SECTION_ORDER_HINT:
        return len(SECTION_ORDER_HINT) + SECTION_ORDER_HINT.index(suffix) / 100
    return len(SECTION_ORDER_HINT)


def _humanize(key):
    return key.replace("_", " ").strip().capitalize()


def extract_scores(data, schema=None):
    """Pull the calculated section indices out of a submission."""
    data = normalize(data)
    keys = [key for key in data if key.startswith("score_") and key != "score_total"]
    keys.sort(key=lambda key: (_section_rank(key[len("score_") :], data), key))
    schema = schema or {}
    group_translations = schema.get("group_translations") or {}
    section_labels = {
        label: group_translations[name]
        for name, label in (schema.get("groups") or {}).items()
        if label and name in group_translations
    }

    sections = []
    for key in keys:
        value = data[key]
        suffix = key[len("score_") :]
        score = _as_float(value)
        if score is None:
            continue
        maximum = _as_float(data.get(f"max_{suffix}"))
        percent = _as_float(data.get(f"pct_{suffix}"))
        if percent is None and maximum:
            percent = round(100 * score / maximum, 1)
        label = str(
            data.get(f"title_{suffix}")
            or data.get(f"label_{suffix}")
            or SECTION_LABEL_HINT.get(suffix)
            or _humanize(suffix)
        )
        sections.append(
            {
                "key": suffix,
                "label": label,
                "score": score,
                "max": maximum,
                "percent": percent,
                **({"label_translations": section_labels[label]} if label in section_labels else {}),
            }
        )

    return {
        "sections": sections,
        "score": _as_float(data.get("score_total")),
        "max": _as_float(data.get("max_total")),
        "percent": _as_float(data.get("result_pct")),
    }


def _display_value(name, value, schema, language=None):
    if value is None or value == "":
        return "—"
    if isinstance(value, bool):
        return BOOLEAN_LABELS[value].get(language, BOOLEAN_LABELS[value]["fa"])
    node_type = (schema.get("types") or {}).get(name, "")
    if node_type == "geopoint":
        if isinstance(value, list) and len(value) >= 2:
            return f"{value[0]}, {value[1]}"
        parts = str(value).split()
        if len(parts) >= 2:
            return f"{parts[0]}, {parts[1]}"
    if node_type == "time" and isinstance(value, str):
        return value.split(".")[0][:5]
    choices = (schema.get("choices") or {}).get(name) or {}
    translations = (schema.get("choice_translations") or {}).get(name, {}) if language else {}
    if choices or translations:
        if isinstance(value, list):
            parts = value
        else:
            code = str(value)
            parts = [code] if code in choices or code in translations else code.split()
        mapped = [
            translations.get(str(part), {}).get(language) or choices.get(str(part)) or str(part)
            for part in parts
        ]
        return "، ".join(mapped)
    if isinstance(value, dict):
        return ", ".join(f"{key}: {item}" for key, item in value.items())
    if isinstance(value, list):
        return ", ".join(str(item) for item in value)
    return str(value)


def _translated_display(name, value, schema):
    if isinstance(value, bool):
        return BOOLEAN_LABELS[value]
    translations = (schema.get("choice_translations") or {}).get(name) or {}
    languages = {language for labels in translations.values() for language in labels}
    return {language: _display_value(name, value, schema, language) for language in languages}


def submission_answers(data, schema):
    """Return the answered questions as labelled rows with type and media."""
    raw = data or {}
    data = normalize(raw)
    schema = schema or {}
    labels = schema.get("labels") or {}
    translations = schema.get("label_translations") or {}
    types = schema.get("types") or {}
    paths = schema.get("paths") or {}
    groups = schema.get("groups") or {}
    group_translations = schema.get("group_translations") or {}
    recorded_paths = {leaf_name(path): path for path in raw}
    attachments = submission_attachments(raw)
    form_order = schema.get("order") or list(labels)
    ordered = [name for name in form_order if name in data]
    ordered += [
        name
        for name in data
        if name not in form_order and not _is_internal(name)
    ]

    answers = []
    for name in ordered:
        if _is_internal(name):
            continue
        value = data.get(name)
        if value in (None, "", [], {}):
            continue
        group = group_name(paths.get(name) or recorded_paths.get(name, ""))
        label_translations = {**METADATA_LABELS.get(name, {}), **translations.get(name, {})}
        answers.append(
            {
                "name": name,
                "label": labels.get(name) or _humanize(name),
                "label_translations": label_translations,
                "value": value,
                "display": _display_value(name, value, schema),
                "display_translations": _translated_display(name, value, schema),
                "type": types.get(name, ""),
                "group": groups.get(group) or "",
                "group_translations": group_translations.get(group, {}),
                "media": _answer_media(value, attachments),
            }
        )
    return answers


def _is_internal(name):
    value = str(name).casefold()
    if value in META_KEYS or value in COMPUTED_KEYS or value.startswith("meta/"):
        return True
    if value.endswith("@odata.navigationlink"):
        return True
    # Establishment details injected into the deployed form are prompts, not answers.
    if name.startswith("mandi_est_"):
        return True
    return name.startswith(SECTION_SCORE_PREFIXES)


def matches_answer_filters(data, schema, filters):
    """True when every requested answer column contains its needle.

    Works on the flattened question names used by the table, so grouped and
    repeated questions are matched by their bare XLSForm name. Both the raw
    value and the display label (choice text) are searched.
    """
    if not filters:
        return True
    normalized = normalize(data)
    for name, needle in filters.items():
        value = normalized.get(name)
        display = _display_value(name, value, schema)
        choices = str(value) if not isinstance(value, (dict, list)) else " ".join(
            str(item) for item in (value or [])
        )
        translated = _translated_display(name, value, schema)
        haystack = " ".join(part for part in (choices, display, *translated.values()) if part)
        if needle.casefold() not in haystack.casefold():
            return False
    return True


def flatten_answers(value, prefix=""):
    result = {}
    for key, item in value.items():
        if key.startswith("__") or key == "_attachments":
            continue
        path = f"{prefix}/{key}" if prefix else key
        if isinstance(item, dict) and item.get("type") != "Point":
            result.update(flatten_answers(item, path))
        elif isinstance(item, dict) and item.get("type") == "Point":
            coords = item.get("coordinates", [])
            result[path] = [coords[1], coords[0]] if len(coords) >= 2 else []
        else:
            result[path] = item
    return result


def point_accuracies(value, prefix=""):
    result = {}
    for key, item in (value or {}).items():
        path = f"{prefix}/{key}" if prefix else key
        if isinstance(item, dict) and item.get("type") == "Point":
            properties = item.get("properties") or {}
            accuracy = _as_float(properties.get("accuracy")) if isinstance(properties, dict) else None
            if accuracy is not None:
                result[leaf_name(path)] = accuracy
        elif isinstance(item, dict):
            result.update(point_accuracies(item, path))
    return result
