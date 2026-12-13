"""ODK Central HTTP adapter. No access to Central's database or Docker runtime."""

import io
import json
import zlib
from base64 import b64encode
from urllib.parse import quote, urljoin, urlsplit

import requests
import segno
from django.conf import settings
from django.utils.dateparse import parse_datetime

from .providers import CollectionError, RemoteSubmission


AUTOSEND_MODES = ("off", "wifi_only", "cellular_only", "wifi_and_cellular")


def settings_payload(server_url, project_name="Mandi"):
    """Settings a device gets when it scans the access QR code from Mandi.

    ``autosend`` is what makes finalized forms upload as soon as the device has
    connectivity again; without it they wait in "Ready to send" until someone
    taps Send. Collect ignores unknown values, but send a known one anyway.
    """
    mode = settings.ODK_AUTOSEND if settings.ODK_AUTOSEND in AUTOSEND_MODES else "wifi_and_cellular"
    payload = {
        "general": {
            "server_url": server_url,
            # Collect downloads the newest published version at project open and
            # checks again periodically, so no manual "Get Blank Form" is needed.
            "form_update_mode": "previously_downloaded",
            "periodic_form_updates_check": "every_fifteen_minutes",
            "autosend": mode,
        },
        "admin": {},
        "project": {"name": project_name, "icon": "M", "color": "#005a5a"},
    }
    if settings.ODK_AUTOSEND_LOCKED:
        # Hide the switch so collectors cannot turn automatic sending off.
        payload["admin"]["change_autosend"] = False
    return payload


def build_settings_qr(server_url, project_name="Mandi"):
    """Build an ODK Collect settings QR (zlib + base64 JSON, per Collect docs)."""
    payload = settings_payload(server_url, project_name)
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

    def submission(self, deployment, submission_id):
        """One projected OData row, used to refresh Mandi right after an edit."""
        from urllib.parse import urlencode

        escaped = submission_id.replace("'", "''")
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + ".svc/Submissions?"
            + urlencode({"$filter": f"__id eq '{escaped}'", "$top": 1})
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
    def _structure_warning(cls, exc):
        response = cls._response(exc)
        if response is None or response.status_code != 400:
            return False
        try:
            return (response.json() or {}).get("code") == 400.16
        except ValueError:
            return False

    @classmethod
    def _structure_fields(cls, exc):
        response = cls._response(exc)
        try:
            body = response.json() if response is not None else {}
        except ValueError:
            body = {}
        details = body.get("details") if isinstance(body, dict) else None
        fields = (details or {}).get("fields") if isinstance(details, dict) else None
        return [str(item) for item in fields or []]

    @classmethod
    def _structure_error(cls, exc):
        fields = cls._structure_fields(exc)
        changed = ", ".join(fields) if fields else "one or more questions or choice lists"
        return CollectionError(
            "The form's structure differs from the version already published in "
            f"ODK Central ({changed}). Mandi will not overwrite the structure "
            "silently because existing submissions could become unreadable. "
            "Hint: keep existing question names, types and choice lists unchanged; "
            "publish structural changes as a new checklist with a new code so it "
            "gets its own form."
        )

    def deploy(self, deployment, content, force=False, dataset=None):
        base = form_path(deployment.project_id, deployment.form_id)
        headers = {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }

        def upload(path, **kwargs):
            try:
                return request("POST", path, **kwargs)
            except CollectionError as exc:
                if not self._structure_warning(exc):
                    raise
                if not force:
                    error = self._structure_error(exc)
                    error.structure_conflict = True
                    raise error from exc
                # Explicit operator confirmation: publish the structural change.
                params = dict(kwargs.get("params") or {})
                params["ignoreWarnings"] = "true"
                kwargs["params"] = params
                return request("POST", path, **kwargs)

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

    def submissions(self, deployment):
        path = (
            form_path(deployment.project_id, deployment.form_id)
            + ".svc/Submissions?$top=250"
        )
        # A small overlap tolerates clock skew and retries boundary records.
        from datetime import timedelta
        from urllib.parse import urlencode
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
            if not version:
                continue
            versions.append(
                {"version": version, "published_at": item.get("publishedAt")}
            )
        versions.sort(key=lambda item: item["version"], reverse=True)
        return versions

    def create_collector(self, project_id, display_name):
        user = request(
            "POST",
            f"projects/{int(project_id)}/app-users",
            json={"displayName": display_name},
        ).json()
        return {"id": str(user["id"]), "token": user["token"]}

    def assign_scope(self, deployment, remote_id, user):
        from .odk_access_scope import _base, assign_collector_scope
        if not deployment.entity_list:
            if user.has_establishment_restrictions and not user.is_superuser:
                raise CollectionError("This form does not use a protected establishment Entity List.")
            return
        metadata = request("GET", _base(deployment.project_id, deployment.entity_list)).json()
        if metadata.get("accessFilter") is None and not metadata.get("ownerOnly"):
            if user.has_establishment_restrictions and not user.is_superuser:
                raise CollectionError("Configure Central Entity access before provisioning restricted users.")
            return
        assign_collector_scope(deployment.project_id, deployment.entity_list, remote_id, user)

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

    def collector_configuration(self, project_id, token):
        project_id = str(int(project_id))
        try:
            project_name = (
                request("GET", f"projects/{project_id}").json().get("name")
                or f"Mandi project {project_id}"
            )
        except CollectionError:
            project_name = f"Mandi project {project_id}"
        server_url = f"{settings.ODK_PUBLIC_URL.rstrip('/')}/v1/key/{quote(token, safe='')}/projects/{project_id}"
        return {
            "server_url": server_url,
            "qr": build_settings_qr(server_url, project_name),
            "message": "Scan this QR in ODK Collect, or save the server URL. Mandi does not store the token.",
        }
