"""ODK Central HTTP adapter. No access to Central's database or Docker runtime."""

import io
import json
import zlib
from base64 import b64encode
from urllib.parse import quote, urlencode, urljoin, urlsplit

import requests
import segno
from django.conf import settings
from django.utils.dateparse import parse_datetime

from .providers import CollectionError, RemoteSubmission
from .submissions import INSPECTION_FINDINGS_GROUP


AUTOSEND_MODES = ("off", "wifi_only", "cellular_only", "wifi_and_cellular")
COLLECT_PLATFORMS = ("android", "ios")


def settings_payload(server_url, project_name="Mandi", *, autosend="off"):
    """Configure submission sending for a Collect project."""
    payload = {
        "general": {
            "server_url": server_url,
            # Collect downloads the newest published version at project open and
            # checks again periodically, so no manual "Get Blank Form" is needed.
            "form_update_mode": "match_exactly",
            "periodic_form_updates_check": "every_fifteen_minutes",
            # Inspectors can revisit unanswered prompts; Collect validates
            # required answers and constraints before finalization.
            "constraint_behavior": "on_finalize",
            "autosend": autosend,
        },
        "admin": {},
        "project": {"name": project_name, "icon": "M", "color": "#005a5a"},
    }
    if settings.ODK_AUTOSEND_LOCKED:
        payload["admin"]["change_autosend"] = False
    return payload


def build_settings_qr(server_url, project_name="Mandi", *, autosend="off"):
    """Build an ODK Collect settings QR (zlib + base64 JSON, per Collect docs)."""
    payload = settings_payload(server_url, project_name, autosend=autosend)
    encoded = b64encode(zlib.compress(json.dumps(payload).encode("utf-8")))
    buffer = io.BytesIO()
    segno.make(encoded, micro=False).save(buffer, kind="png", scale=6, border=2)
    return "data:image/png;base64," + b64encode(buffer.getvalue()).decode()


def _establishment_answer(data):
    """Return the establishment Entity UUID from a Central submission.

    The question is normally top level, but forms may place it inside a group
    (``visit/establishment_id`` or a nested ``visit`` object); every shape must
    resolve, otherwise the submission is stored without an establishment link.
    """
    for key, item in data.items():
        if not item:
            continue
        if isinstance(item, dict):
            nested = _establishment_answer(item)
            if nested:
                return nested
            continue
        if str(key).rsplit("/", 1)[-1] == "establishment_id":
            return str(item)
    return ""


def request(method, path, **kwargs):
    if not settings.ODK_EMAIL or not settings.ODK_PASSWORD:
        raise CollectionError(
            "Configure ODK_EMAIL and ODK_PASSWORD for the Mandi service account."
        )
    url = settings.ODK_BASE_URL.rstrip("/") + "/v1/" + path.lstrip("/")
    headers = {"X-Forwarded-Proto": "https", **(kwargs.pop("headers", None) or {})}
    try:
        response = requests.request(
            method,
            url,
            auth=(settings.ODK_EMAIL, settings.ODK_PASSWORD),
            timeout=settings.ODK_TIMEOUT,
            allow_redirects=False,
            headers=headers,
            **kwargs,
        )
        response.raise_for_status()
        if response.is_redirect:
            raise CollectionError("Central returned a redirect. Check ODK_BASE_URL.")
        return response
    except requests.Timeout as exc:
        raise CollectionError(
            "ODK Central timed out. Check the server and network, then retry."
        ) from exc
    except requests.ConnectionError as exc:
        raise CollectionError(
            "ODK Central is unreachable from Mandi. Check ODK_BASE_URL, DNS and "
            "network connectivity."
        ) from exc
    except requests.RequestException as exc:
        # Never echo URLs, response bodies, or credentials into API errors.
        status = exc.response.status_code if exc.response is not None else None
        if status == 401:
            message = (
                "ODK Central rejected the service account credentials (401). "
                "Check ODK_EMAIL and ODK_PASSWORD."
            )
        elif status == 403:
            message = (
                "The ODK service account is not allowed to perform this action (403)."
            )
        elif status:
            message = f"ODK Central returned an error ({status})."
        else:
            message = (
                "ODK Central request failed. Check connectivity and service "
                "account permissions."
            )
        raise CollectionError(message) from exc


def form_path(project, form_id):
    return f"projects/{int(project)}/forms/{quote(str(form_id), safe='')}"

def list_projects():
    return request("GET", "projects").json()


def create_project(name):
    return request("POST", "projects", json={"name": name}).json()


def update_project(project_id, payload):
    return request("PATCH", f"projects/{int(project_id)}", json=payload).json()


class OdkProvider:
    name = "odk"

    def form_url(self, deployment):
        if not settings.ODK_PUBLIC_URL:
            return None
        return f"{settings.ODK_PUBLIC_URL.rstrip('/')}/projects/{deployment.project_id}/forms/{quote(deployment.form_id, safe='')}"

    def open_attachment(self, deployment, submission_id, filename, version=None):
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + "/submissions/"
            + quote(submission_id, safe="")
        )
        if version:
            # Central keeps every published version and its own attachments.
            path += "/versions/" + quote(version, safe="")
        path += "/attachments/" + quote(filename, safe="")
        return request("GET", path, stream=True)

    @staticmethod
    def _submission_path(deployment, submission_id):
        return (
            form_path(deployment.project_id, deployment.form_id)
            + "/submissions/"
            + quote(submission_id, safe="")
        )

    def submission_xml(self, deployment, submission_id):
        """Current version of a submission as XML, for editing."""
        return request(
            "GET", self._submission_path(deployment, submission_id) + ".xml"
        ).text

    def form_definition(self, deployment):
        """Published form XML, used to re-run the form's own calculations."""
        return request(
            "GET", form_path(deployment.project_id, deployment.form_id) + ".xml"
        ).text

    def submission_version(self, deployment, submission_id):
        """Instance ID of the current submission version (edit precondition)."""
        payload = request(
            "GET", self._submission_path(deployment, submission_id)
        ).json()
        version = payload.get("currentVersion") or {}
        return str(version.get("instanceId") or "")

    def update_submission(self, deployment, submission_id, xml):
        """Publish a new submission version; ``deprecatedID`` must be current."""
        response = request(
            "PUT",
            self._submission_path(deployment, submission_id),
            data=xml.encode("utf-8"),
            headers={"Content-Type": "application/xml"},
        )
        try:
            return response.json()
        except ValueError:
            return {}

    def upload_attachment(
        self, deployment, submission_id, filename, content, content_type=None
    ):
        """Replace the binary for an expected attachment of the current version."""
        return request(
            "POST",
            self._submission_path(deployment, submission_id)
            + "/attachments/"
            + quote(filename, safe=""),
            data=content,
            headers={"Content-Type": content_type or "application/octet-stream"},
        )

    @staticmethod
    def _includes_findings(deployment):
        schema = getattr(deployment, "schema", None)
        if not isinstance(schema, dict):
            return False
        if INSPECTION_FINDINGS_GROUP in (schema.get("repeats") or []):
            return True
        versions = getattr(deployment, "versions", None)
        return versions is not None and versions.filter(
            schema__repeats__contains=[INSPECTION_FINDINGS_GROUP]
        ).exists()

    def submission(self, deployment, submission_id):
        """One projected OData row, used to refresh Mandi right after an edit."""

        escaped = submission_id.replace("'", "''")
        params = {"$filter": f"__id eq '{escaped}'", "$top": 1}
        if self._includes_findings(deployment):
            params["$expand"] = "*"
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + ".svc/Submissions?"
            + urlencode(params)
        )
        payload = request("GET", path).json()
        for data in payload.get("value", []):
            identity = data.get("__id")
            if not identity:
                continue
            attachments = request(
                "GET",
                self._submission_path(deployment, identity) + "/attachments",
            ).json()
            data["_attachments"] = [
                {"filename": item["name"]}
                for item in attachments
                if item.get("exists", True)
            ]
            return self.normalize(data)
        return None

    @staticmethod
    def _response(exc):
        cause = exc.__cause__
        return getattr(cause, "response", None)

    @classmethod
    def _missing(cls, exc):
        response = cls._response(exc)
        return response is not None and response.status_code == 404

    @classmethod
    def _form_warnings(cls, exc):
        """Warnings Central returned for an otherwise valid upload (400.16).

        Central answers ``400.16`` when a form is valid but triggers a workflow
        warning, e.g. a structural change that drops fields, a form ID that is
        still in the Trash, or non-fatal XLSForm warnings. The payload is
        ``{"code": 400.16, "details": {"warnings": {...}}}``.
        """
        response = cls._response(exc)
        if response is None or response.status_code != 400:
            return None
        try:
            body = response.json() or {}
        except ValueError:
            return None
        if not isinstance(body, dict) or body.get("code") != 400.16:
            return None
        details = body.get("details")
        details = details if isinstance(details, dict) else {}
        warnings = details.get("warnings")
        warnings = dict(warnings) if isinstance(warnings, dict) else {}
        # Older Central versions listed removed fields directly in details.
        legacy_fields = details.get("fields")
        if isinstance(legacy_fields, list) and legacy_fields:
            warnings["workflowWarnings"] = [
                *(warnings.get("workflowWarnings") or []),
                {"type": "structureChanged", "details": legacy_fields},
            ]
        return warnings

    @staticmethod
    def _structure_fields(warnings):
        """Field names removed by a structural change, if that is the warning."""
        fields = []
        for warning in warnings.get("workflowWarnings") or []:
            if not isinstance(warning, dict):
                continue
            if warning.get("type") != "structureChanged":
                continue
            removed = warning.get("details")
            if isinstance(removed, list):
                fields.extend(str(item) for item in removed if item)
        return fields

    @classmethod
    def _trash_warning_only(cls, warnings):
        """True when the only warning is a Trash entry with the same form ID.

        Central keeps a deleted form in its Trash and asks for explicit
        confirmation before the same ID is created again. Mandi deleted that
        form (or the checklist was already gone), so nothing is live and no
        submissions can be lost by proceeding.
        """
        workflow = [
            warning
            for warning in warnings.get("workflowWarnings") or []
            if isinstance(warning, dict)
        ]
        return (
            bool(workflow)
            and not warnings.get("xlsFormWarnings")
            and all(warning.get("type") == "deletedFormExists" for warning in workflow)
        )

    @classmethod
    def _warnings_error(cls, warnings):
        fields = cls._structure_fields(warnings)
        if fields:
            changed = ", ".join(fields)
            return CollectionError(
                "The form's structure differs from the version already published in "
                f"ODK Central ({changed}). Mandi will not overwrite the structure "
                "silently because existing submissions could become unreadable. "
                "Hint: keep existing question names, types and choice lists unchanged; "
                "publish structural changes as a new checklist with a new code so it "
                "gets its own form."
            )
        reasons = []
        for item in warnings.get("xlsFormWarnings") or []:
            if isinstance(item, dict):
                reasons.append(str(item.get("message") or item.get("code") or item))
            elif item:
                reasons.append(str(item))
        for item in warnings.get("workflowWarnings") or []:
            if not isinstance(item, dict):
                continue
            kind = str(item.get("type") or "warning")
            if kind == "deletedFormExists":
                continue
            details = item.get("details")
            detail = ""
            if isinstance(details, dict):
                detail = ", ".join(str(value) for value in details.values() if value)
            elif isinstance(details, list):
                detail = ", ".join(str(value) for value in details if value)
            reasons.append(f"{kind}{f' ({detail})' if detail else ''}")
        reason = "; ".join(reasons) or "Central reported form warnings"
        return CollectionError(
            "ODK Central accepted the form but reported warnings: "
            f"{reason}. Fix the XLSForm and deploy again."
        )

    def deploy(self, deployment, content, force=False, dataset=None):
        base = form_path(deployment.project_id, deployment.form_id)
        headers = {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }

        def upload(path, **kwargs):
            retried = False
            while True:
                try:
                    return request("POST", path, **kwargs)
                except CollectionError as exc:
                    warnings = self._form_warnings(exc)
                    if warnings is None:
                        raise
                    if not retried and (
                        force or self._trash_warning_only(warnings)
                    ):
                        # Either an operator confirmed the structural change, or
                        # the same form ID only exists in Central's Trash. A
                        # trashed form is not live, so nothing can be overwritten.
                        retried = True
                        params = dict(kwargs.get("params") or {})
                        params["ignoreWarnings"] = "true"
                        kwargs["params"] = params
                        continue
                    if not force:
                        error = self._warnings_error(warnings)
                        error.structure_conflict = bool(
                            self._structure_fields(warnings)
                        )
                        raise error from exc
                    raise

        # Probe first: never interpret auth/network/server errors as 'form missing'.
        try:
            request("GET", base)
        except CollectionError as exc:
            if not self._missing(exc):
                raise
            upload(
                f"projects/{deployment.project_id}/forms",
                params={"publish": "false"},
                data=content,
                headers=headers,
            )
        else:
            upload(base + "/draft", data=content, headers=headers)
        attachments = request("GET", base + "/draft/attachments").json()
        if dataset and any(
            item["name"] == "establishments.csv" for item in attachments
        ):
            request(
                "PATCH",
                base + "/draft/attachments/establishments.csv",
                json={"dataset": dataset},
            )
        request("POST", base + "/draft/publish")

    def delete_form(self, deployment):
        """Move the deployed form and its submissions to Central's Trash."""
        try:
            request("DELETE", form_path(deployment.project_id, deployment.form_id))
        except CollectionError as exc:
            if not self._missing(exc):
                raise

    def discard_draft(self, deployment):
        """Remove an unpublished draft while retaining the published form."""
        try:
            request(
                "DELETE",
                form_path(deployment.project_id, deployment.form_id) + "/draft",
            )
        except CollectionError as exc:
            if not self._missing(exc):
                raise

    def form_version_xlsform(self, deployment, version):
        """Download a published XLSForm version from Central."""
        identity = str(version or "___")
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + "/versions/"
            + quote(identity, safe="")
            + ".xlsx"
        )
        return request("GET", path).content

    def submissions(self, deployment):
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + ".svc/Submissions?$top=250"
        )
        if self._includes_findings(deployment):
            path += "&$expand=*"
        # A small overlap tolerates clock skew and retries boundary records.
        from datetime import timedelta
        cursor = getattr(deployment, "last_synced_at", None)
        if cursor is not None and not hasattr(cursor, "_mock_name"):
            since = (cursor - timedelta(minutes=5)).isoformat()
            path += "&" + urlencode({"$filter": f"__system/submissionDate ge {since} or __system/updatedAt ge {since}"})
        seen = set()
        while path:
            if path in seen:
                raise CollectionError("Central returned a repeated pagination link.")
            seen.add(path)
            payload = request("GET", path).json()
            for data in payload["value"]:
                identity = data.get("__id")
                if identity:
                    attachments = request(
                        "GET",
                        form_path(deployment.project_id, deployment.form_id)
                        + "/submissions/"
                        + quote(identity, safe="")
                        + "/attachments",
                    ).json()
                    data["_attachments"] = [
                        {"filename": item["name"]}
                        for item in attachments
                        if item.get("exists", True)
                    ]
                yield self.normalize(data)
            link = payload.get("@odata.nextLink")
            if not link:
                return
            base = settings.ODK_BASE_URL.rstrip("/") + "/v1/" + path
            resolved = urlsplit(urljoin(base, link))
            expected = urlsplit(settings.ODK_BASE_URL)
            if (resolved.scheme, resolved.netloc) != (
                expected.scheme,
                expected.netloc,
            ) or not resolved.path.startswith("/v1/"):
                raise CollectionError("Central returned an unsafe pagination link.")
            path = resolved.path[4:] + ("?" + resolved.query if resolved.query else "")

    @staticmethod
    def normalize(data):
        metadata = data.get("__system") or {}
        timestamp = metadata.get("submissionDate") or ""
        return RemoteSubmission(
            submission_id=data.get("__id") or "",
            establishment_id=_establishment_answer(data),
            submitted_at=parse_datetime(timestamp),
            form_version=str(metadata.get("formVersion") or ""),
            data=data,
        )

    def form_versions(self, deployment):
        payload = request(
            "GET",
            form_path(deployment.project_id, deployment.form_id) + "/versions",
        ).json()
        items = payload.get("value", []) if isinstance(payload, dict) else payload
        versions = []
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            version = str(item.get("version") or "")
            if not version and not item.get("publishedAt"):
                continue
            versions.append(
                {"version": version, "published_at": item.get("publishedAt")}
            )
        versions.sort(
            key=lambda item: item.get("published_at") or item["version"],
            reverse=True,
        )
        return versions

    def create_collector(self, project_id, display_name):
        user = request(
            "POST",
            f"projects/{int(project_id)}/app-users",
            json={"displayName": display_name},
        ).json()
        return {"id": str(user["id"]), "token": user["token"]}

    def collector_token(self, project_id, remote_id):
        """Return the current App User token without rotating the credential."""
        users = request("GET", f"projects/{int(project_id)}/app-users").json()
        for user in users if isinstance(users, list) else []:
            if str(user.get("id")) != str(remote_id) or user.get("deletedAt"):
                continue
            token = str(user.get("token") or "")
            if token:
                return token
        raise CollectionError(
            "ODK Central no longer has this credential. Revoke it and assign "
            "the checklist again to create a new one."
        )

    def assign_scope(self, deployment, remote_id, user):
        from .odk_access_scope import permitted_scope_keys
        self.assign_scope_keys(deployment, remote_id, permitted_scope_keys(user))

    def assign_scope_keys(self, deployment, remote_id, keys):
        self._assign_actor_scope(
            deployment, f"projects/{int(deployment.project_id)}/app-users/{int(remote_id)}", keys
        )

    def assign_public_link_scope_keys(self, deployment, remote_id, keys):
        try:
            self._assign_actor_scope(
                deployment, form_path(deployment.project_id, deployment.form_id)
                + f"/public-links/{quote(str(remote_id), safe='')}", keys
            )
        except CollectionError as exc:
            if self._missing(exc):
                link = self.get_public_link(deployment, remote_id)
                if link is None or link.get("deletedAt") or not link.get("token"):
                    return False
            raise
        return True

    def _assign_actor_scope(self, deployment, actor_path, keys):
        from .odk_access_scope import _base, set_actor_scope
        if not deployment.entity_list:
            if keys is not None:
                raise CollectionError("This form does not use a protected establishment Entity List.")
            return
        metadata = request("GET", _base(deployment.project_id, deployment.entity_list)).json()
        if metadata.get("accessFilter") is None and not metadata.get("ownerOnly"):
            if keys is not None:
                raise CollectionError("Configure Central Entity access before provisioning restricted users.")
            return
        set_actor_scope(deployment.project_id, deployment.entity_list, actor_path, keys)

    def assign_collector(self, deployment, remote_id):
        request(
            "POST",
            form_path(deployment.project_id, deployment.form_id)
            + f"/assignments/app-user/{quote(str(remote_id), safe='')}",
        )

    def unassign_collector(self, deployment, remote_id):
        try:
            request(
                "DELETE",
                form_path(deployment.project_id, deployment.form_id)
                + f"/assignments/app-user/{quote(str(remote_id), safe='')}",
            )
        except CollectionError as exc:
            if not self._missing(exc):
                raise

    def delete_collector(self, project_id, remote_id):
        try:
            request(
                "DELETE",
                f"projects/{int(project_id)}/app-users/"
                f"{quote(str(remote_id), safe='')}",
            )
        except CollectionError as exc:
            # External administrators may already have removed this credential.
            if not self._missing(exc):
                raise

    def web_form_info(self, deployment):
        """Return the Central form metadata needed to build web-form links."""
        return request(
            "GET", form_path(deployment.project_id, deployment.form_id)
        ).json()

    def create_public_link(self, deployment, display_name, properties=None):
        payload = {"displayName": display_name, "once": False}
        if properties:
            payload["properties"] = properties
        return request(
            "POST",
            form_path(deployment.project_id, deployment.form_id) + "/public-links",
            json=payload,
        ).json()

    def get_public_link(self, deployment, remote_id):
        try:
            return request(
                "GET",
                form_path(deployment.project_id, deployment.form_id)
                + f"/public-links/{quote(str(remote_id), safe='')}",
                headers={"X-Extended-Metadata": "true"},
            ).json()
        except CollectionError as exc:
            if self._missing(exc):
                return None
            raise

    def delete_public_link(self, deployment, remote_id):
        try:
            request(
                "DELETE",
                form_path(deployment.project_id, deployment.form_id)
                + f"/public-links/{quote(str(remote_id), safe='')}",
            )
        except CollectionError as exc:
            if not self._missing(exc):
                raise

    def collector_configuration(
        self, project_id, token, *, autosend="off", platform="android"
    ):
        project_id = str(int(project_id))
        try:
            project_name = (
                request("GET", f"projects/{project_id}").json().get("name")
                or f"Mandi project {project_id}"
            )
        except CollectionError:
            project_name = f"Mandi project {project_id}"
        # Preserve the original URL format for ODK Collect. GIC Collect can
        # escape an already encoded key twice, so leave ! and $ literal on iOS.
        url_key = quote(token, safe="!$" if platform == "ios" else "")
        server_url = f"{settings.ODK_PUBLIC_URL.rstrip('/')}/v1/key/{url_key}/projects/{project_id}"
        return {
            "server_url": server_url,
            "qr": build_settings_qr(server_url, project_name, autosend=autosend),
            "message": "Scan this QR in your Collect app, or save the server URL. Mandi does not store the token.",
        }
