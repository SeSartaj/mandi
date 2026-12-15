"""Correct submitted answers through the collection provider.

Mandi owns this workflow; the provider keeps ownership of the submission data.
Every correction publishes a new submission version in Central, records who
changed what, and re-imports the record so the review starts again.
"""

from __future__ import annotations

import mimetypes
import uuid
import xml.etree.ElementTree as ET
from datetime import date
from urllib.parse import quote

from django.shortcuts import get_object_or_404
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from apps.accounts.services import require

from .models import CollectionSubmission, SubmissionCorrection
from .providers import CollectionError, provider
from .reviews import is_submitter
from .submissions import INSPECTION_FINDINGS_GATE, flatten_answers, group_name, submission_answers

EDITABLE_TYPE_PREFIXES = (
    "text",
    "string",
    "integer",
    "decimal",
    "date",
    "time",
    "select_one",
    "select_multiple",
    "range",
)
ATTACHMENT_TYPE_PREFIXES = ("image", "audio", "video", "file")
UNSUPPORTED_WORDS = ("calculate", "note", "begin", "end")
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024


class CorrectionConflict(APIException):
    status_code = 409
    default_detail = "This submission changed. Reload it before correcting."


class CorrectionUnavailable(APIException):
    status_code = 503
    default_detail = "ODK Central is unavailable."


def _schema(deployment):
    return (deployment.schema if deployment else {}) or {}


def _question_type(schema, name):
    return str((schema.get("types") or {}).get(name) or "")


def _is_editable(name, question_type):
    if str(name).startswith(("_", "meta")) or name in {"establishment_id", INSPECTION_FINDINGS_GATE}:
        return False
    kind = question_type.casefold()
    return (
        kind.startswith(EDITABLE_TYPE_PREFIXES)
        and "from_file" not in kind
        and not any(word in kind for word in UNSUPPORTED_WORDS)
    )


def _is_attachment(name, question_type):
    return not str(name).startswith(("_", "meta")) and question_type.casefold().startswith(
        ATTACHMENT_TYPE_PREFIXES
    )


def _choices(schema, name):
    translations = (schema.get("choice_translations") or {}).get(name) or {}
    return [
        {
            "value": str(value),
            "label": label,
            "translations": translations.get(str(value), {}) or {},
        }
        for value, label in ((schema.get("choices") or {}).get(name) or {}).items()
    ]


def _current_answers(submission):
    schema = _schema(submission.deployment)
    answers = submission_answers(flatten_answers(submission.data or {}), schema)
    return schema, {row["name"]: row["value"] for row in answers}


def _answer_paths(value, prefix=""):
    """Leaf question name to its path, from the stored submission structure."""
    paths = {}
    for key, item in (value or {}).items():
        if str(key).startswith("__"):
            continue
        path = f"{prefix}/{key}" if prefix else key
        if isinstance(item, dict) and item.get("type") != "Point":
            paths.update(_answer_paths(item, path))
        else:
            paths[path.rsplit("/", 1)[-1]] = path
    return paths


def _repeat_state(schema, submission):
    """Question names and group names that live inside a repeat.

    A repeat can hold several rows with the same question name, so Mandi cannot
    address a single answer there. Deployments made before repeats were recorded
    recover them from the checklist workbook, then from the stored submission
    structure where repeats appear as ``<group>@odata.navigationLink`` keys.
    """
    if "repeat_questions" in schema:
        return set(schema.get("repeat_questions") or ()), set(schema.get("repeats") or ())
    from .submissions import form_schema_from_xlsform

    recovered = form_schema_from_xlsform(submission.deployment.checklist) or {}
    if "repeat_questions" in recovered:
        return (
            set(recovered.get("repeat_questions") or ()),
            set(recovered.get("repeats") or ()),
        )
    groups = set()
    data = submission.data or {}
    for item in data.values():
        if not isinstance(item, dict):
            continue
        for key in item:
            text = str(key)
            if text.endswith("@odata.navigationLink"):
                groups.add(text.split("@", 1)[0])
    paths = schema.get("paths") or _answer_paths(data)
    names = {name for name, path in paths.items() if group_name(path) in groups}
    return names, groups


def correction_form(actor, pk):
    """Questions the actor may correct, with their current values."""
    from .collection import submissions as scoped_submissions

    require(actor, "integrations.change_collectionsubmission")
    submission = get_object_or_404(scoped_submissions(actor), pk=pk)
    schema, answers = _current_answers(submission)
    labels = schema.get("labels") or {}
    label_translations = schema.get("label_translations") or {}
    paths = schema.get("paths") or _answer_paths(submission.data)
    groups = schema.get("groups") or {}
    group_translations = schema.get("group_translations") or {}
    order = schema.get("order") or list(labels)
    # Sections follow the form order; unanswered questions inherit their section.
    name_group = {}
    current_group = ""
    for item in order:
        if not item:
            continue
        path = paths.get(item, "")
        group = group_name(path) if path else ""
        if group:
            current_group = group
        else:
            group = current_group
        name_group[item] = group
    questions = []
    attachments = []
    repeat_questions, repeat_groups = _repeat_state(schema, submission)
    for name in order:
        if not name or (name == "agreed_corrective_actions" and INSPECTION_FINDINGS_GATE in submission.data):
            continue
        question_type = _question_type(schema, name)
        label = labels.get(name) or name
        group = name_group.get(name, "")
        value = answers.get(name)
        if name in repeat_questions or (group and group in repeat_groups):
            continue
        if _is_editable(name, question_type):
            questions.append(
                {
                    "name": name,
                    "label": label,
                    "label_translations": label_translations.get(name, {}),
                    "type": question_type,
                    "group": groups.get(group) or "",
                    "group_translations": group_translations.get(group, {}),
                    "choices": _choices(schema, name),
                    "value": "" if value is None else str(value),
                }
            )
        elif _is_attachment(name, question_type) and value:
            questions.append(
                {
                    "name": name,
                    "label": label,
                    "label_translations": label_translations.get(name, {}),
                    "type": question_type,
                    "group": groups.get(group) or "",
                    "group_translations": group_translations.get(group, {}),
                    "choices": [],
                    "value": str(value),
                }
            )
            attachments.append(
                {
                    "name": name,
                    "label": label,
                    "label_translations": label_translations.get(name, {}),
                    "type": question_type,
                    "group": groups.get(group) or "",
                    "group_translations": group_translations.get(group, {}),
                    "filename": str(value).rsplit("/", 1)[-1],
                }
            )
    return {
        "id": submission.pk,
        "provider": submission.deployment.provider,
        "can_correct": submission.deployment.provider == "odk",
        "questions": questions,
        "attachments": attachments,
        "corrections": correction_history(submission, schema),
    }


def _attachment_filenames(submission):
    """Uploaded file each attachment question currently points at.

    Replacement keeps the original filename, so the name also identifies the file
    in the version that was current before the correction.
    """
    schema, answers = _current_answers(submission)
    return {
        name: value.rsplit("/", 1)[-1]
        for name, value in answers.items()
        if value and _is_attachment(name, _question_type(schema, name))
    }


def correction_history(submission, schema=None):
    """Past corrections with labelled previous and current values, newest first."""
    from .submissions import media_kind

    schema = schema or _schema(submission.deployment)
    labels = schema.get("labels") or {}
    label_translations = schema.get("label_translations") or {}
    filenames = _attachment_filenames(submission)
    rows = []
    for record in submission.corrections.select_related("actor").all():
        previous = record.previous or {}
        changes = [
            {
                "name": name,
                "label": labels.get(name) or name,
                "label_translations": label_translations.get(name, {}),
                # Older corrections did not record the previous value.
                "previous": str(previous[name]) if name in previous else None,
                "current": str(value),
            }
            for name, value in (record.changes or {}).items()
            if name not in previous or str(previous[name]) != str(value)
        ]
        if not changes and not record.replaced_files:
            continue
        rows.append(
            {
                "id": record.pk,
                "actor_name": str(record.actor) if record.actor_id else None,
                "note": record.note,
                "created_at": record.created_at,
                "previous_version": record.previous_version,
                "new_version": record.new_version,
                "replaced_files": record.replaced_files or [],
                "previous_files": [
                    {
                        "name": name,
                        "label": labels.get(name) or name,
                        "filename": filenames.get(name, ""),
                        "url": (
                            f"/collection-submissions/{submission.pk}/corrections/"
                            f"{record.pk}/attachments/{quote(filenames[name], safe='')}/"
                            if filenames.get(name)
                            else ""
                        ),
                        "kind": media_kind(mimetypes.guess_type(filenames.get(name, ""))[0]),
                    }
                    for name in (record.replaced_files or [])
                    if record.previous_version
                ],
                "recalculated_fields": record.recalculated_fields,
                "changes": changes,
            }
        )
    return rows


def _local_name(tag):
    return str(tag).rsplit("}", 1)[-1]


def _elements(root, name):
    return [element for element in root.iter() if _local_name(element.tag) == name]


def _parse_xml(text):
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:  # pragma: no cover - provider contract
        raise ValidationError(
            {"collection": "The submission stored upstream is not readable XML."}
        ) from exc
    if root.tag.startswith("{"):
        ET.register_namespace("", root.tag[1:].split("}", 1)[0])
    return root


def _set_answer(root, name, value):
    elements = _elements(root, name)
    if not elements:
        raise ValidationError({name: "This question is not part of the submitted form."})
    if len(elements) > 1:
        raise ValidationError(
            {name: "Questions inside repeats cannot be corrected from Mandi."}
        )
    elements[0].text = value


def _recalculate(adapter, deployment, root):
    """Refresh the form's calculated answers (scores) after patching answers.

    Central stores the values the device computed and does not re-run the form's
    ``calculate`` bindings when a submission version is replaced, so the score
    would otherwise keep describing the old answers.
    """
    from .calculations import form_calculations, recalculate

    fetch = getattr(adapter, "form_definition", None)
    if fetch is None:
        return 0
    try:
        definition = fetch(deployment)
    except CollectionError:
        return 0
    try:
        return recalculate(root, form_calculations(definition))
    except ET.ParseError:
        return 0


def _set_versions(root, current_version):
    """New version identifier plus the deprecated identifier of the current one."""
    identifiers = _elements(root, "instanceID")
    if not identifiers:
        raise ValidationError(
            {"collection": "The submission has no instanceID; it cannot be edited."}
        )
    previous = current_version or identifiers[0].text or ""
    new_id = f"uuid:{uuid.uuid4()}"
    identifiers[0].text = new_id
    deprecated = _elements(root, "deprecatedID")
    if deprecated:
        deprecated[0].text = previous
        return new_id
    meta = _elements(root, "meta")
    if not meta:
        raise ValidationError(
            {"collection": "The submission has no meta block; it cannot be edited."}
        )
    tag = identifiers[0].tag
    if tag.startswith("{"):
        namespace, _, _ = tag[1:].partition("}")
        tag = f"{{{namespace}}}deprecatedID"
    else:
        tag = "deprecatedID"
    child = ET.SubElement(meta[0], tag)
    child.text = previous
    return new_id


def _clean_value(question, raw):
    value = "" if raw is None else str(raw).strip()
    kind = question["type"].casefold()
    if kind.startswith("select_multiple"):
        tokens = value.split()
        values = {choice["value"] for choice in question["choices"]}
        if values and any(token not in values for token in tokens):
            raise ValidationError({question["name"]: "Select values from the form's choices."})
        return " ".join(tokens)
    if kind.startswith("select_one"):
        values = {choice["value"] for choice in question["choices"]}
        if value and values and value not in values:
            raise ValidationError({question["name"]: "Select a value from the form's choices."})
        return value
    if kind.startswith(("integer", "decimal")):
        if value == "":
            return ""
        try:
            float(value)
        except ValueError as exc:
            raise ValidationError({question["name"]: "Enter a number."}) from exc
        return value
    if kind.startswith("date"):
        if value:
            try:
                date.fromisoformat(value)
            except ValueError as exc:
                raise ValidationError({question["name"]: "Enter a date (YYYY-MM-DD)."}) from exc
        return value
    return value


def apply_correction(actor, pk, *, changes, files=None, note="", expected_version=""):
    """Patch answers and (optionally) replace files, then refresh the record."""
    from .collection import store_remote_submission, submissions as scoped_submissions

    require(actor, "integrations.change_collectionsubmission")
    submission = get_object_or_404(scoped_submissions(actor), pk=pk)
    if submission.deployment.provider != "odk":
        raise ValidationError({"provider": "Corrections are only supported for ODK forms."})
    if is_submitter(actor, submission):
        raise PermissionDenied("You cannot correct your own submission.")
    form = correction_form(actor, pk)
    replaceable = {item["name"]: item for item in form["attachments"]}
    # Attachments and repeat answers are edited elsewhere (upload) or not at all.
    editable = {
        item["name"]: item for item in form["questions"] if item["name"] not in replaceable
    }
    repeat_questions, _ = _repeat_state(_schema(submission.deployment), submission)
    cleaned = {}
    skipped_repeat = ""
    for name, value in (changes or {}).items():
        question = editable.get(name)
        if question is not None:
            cleaned_value = _clean_value(question, value)
            # Unchanged answers are left exactly as they are: nothing to record.
            if cleaned_value != question["value"]:
                cleaned[name] = cleaned_value
            continue
        if name in repeat_questions:
            skipped_repeat = skipped_repeat or name
            continue
        if name in replaceable:
            # Files are replaced by uploading them, never by renaming the reference.
            continue
        raise ValidationError({name: "This answer cannot be corrected here."})
    uploads = {}
    for name, upload in (files or {}).items():
        if name not in replaceable:
            raise ValidationError({name: "This question has no file to replace."})
        if upload.size > MAX_ATTACHMENT_BYTES:
            raise ValidationError({name: "Keep replacement files under 25 MB."})
        uploads[name] = upload
    if not cleaned and not uploads:
        if skipped_repeat:
            raise ValidationError(
                {skipped_repeat: "Answers inside repeats cannot be corrected from Mandi."}
            )
        raise ValidationError("Change an answer or replace a file before saving.")

    adapter = provider(submission.deployment.provider)
    try:
        current_version = adapter.submission_version(
            submission.deployment, submission.submission_id
        )
        if expected_version and current_version and expected_version != current_version:
            raise CorrectionConflict()
        root = _parse_xml(
            adapter.submission_xml(submission.deployment, submission.submission_id)
        )
        for name, value in cleaned.items():
            _set_answer(root, name, value)
        recalculated = _recalculate(adapter, submission.deployment, root)
        new_version = _set_versions(root, current_version)
        adapter.update_submission(
            submission.deployment,
            submission.submission_id,
            ET.tostring(root, encoding="utf-8", xml_declaration=True).decode("utf-8"),
        )
        for name, upload in uploads.items():
            adapter.upload_attachment(
                submission.deployment,
                submission.submission_id,
                replaceable[name]["filename"],
                upload.read(),
                getattr(upload, "content_type", None),
            )
        remote = adapter.submission(submission.deployment, submission.submission_id)
    except CollectionError as exc:
        message = str(exc)
        if "unreachable" in message or "timed out" in message:
            raise CorrectionUnavailable(message) from exc
        raise ValidationError({"collection": message}) from exc

    record = SubmissionCorrection.objects.create(
        submission=submission,
        actor=actor,
        note=str(note or "").strip()[:2000],
        changes=cleaned,
        previous={
            name: editable[name]["value"] for name in cleaned if name in editable
        },
        replaced_files=sorted(uploads),
        previous_version=current_version,
        new_version=new_version,
        recalculated_fields=recalculated,
    )
    if remote is not None:
        store_remote_submission(submission.deployment, remote)
    from .reviews import reopen_after_correction

    submission = reopen_after_correction(submission, actor, record.note)
    return submission, record
