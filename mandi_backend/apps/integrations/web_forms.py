"""Per-employee Public Access Links (web forms) for deployed ODK forms."""

import io
from base64 import b64encode
from urllib.parse import quote

import segno
from django.conf import settings
from django.db import transaction

from .models import WebFormLink
from .providers import CollectionError, provider


def build_link_qr(url):
    buffer = io.BytesIO()
    segno.make(url, micro=False).save(buffer, kind="png", scale=6, border=2)
    return "data:image/png;base64," + b64encode(buffer.getvalue()).decode()


def public_link_url(link):
    base = (getattr(settings, "ODK_PUBLIC_URL", "") or "").rstrip("/")
    if not base or not link or not link.token or not link.enketo_id:
        return None
    encoded_id = quote(str(link.enketo_id), safe="")
    # The /offline action keeps the public link multi-submission: after a
    # successful submit the collector can start the next form immediately.
    return f"{base}/f/{encoded_id}/offline?st={link.token}"


def link_entry(deployment, link=None):
    """Serialize one employee checklist's web-form link state."""
    url = public_link_url(link) if link and link.active else None
    project_id = deployment.project_id
    try:
        project_value = int(project_id)
    except (TypeError, ValueError):
        project_value = project_id
    return {
        "checklist_id": deployment.checklist_id,
        "checklist_name": deployment.checklist.name,
        "project_id": project_value,
        "link_id": link.remote_id if link and link.active else None,
        "url": url,
        "qr": build_link_qr(url) if url else None,
    }


def _saved_properties_match(saved, wanted):
    saved = saved if isinstance(saved, dict) else {}
    return all(str(saved.get(key) or "") == str(value) for key, value in wanted.items())


@transaction.atomic
def ensure_link(user, deployment, adapter=None):
    """Create or repair the employee's Public Access Link for one checklist."""
    from apps.accounts.models import User
    from .odk_access_scope import public_link_scope_properties

    adapter = adapter or provider(deployment.provider)
    if deployment.provider != "odk":
        raise CollectionError("Web form links are available only for ODK Central.")
    # Serialize concurrent link creation for the same employee.
    User.objects.select_for_update().only("pk").get(pk=user.pk)
    info = adapter.web_form_info(deployment)
    enketo_id = str(info.get("enketoId") or "").strip()
    if not enketo_id:
        raise CollectionError(
            "ODK Central has not finished preparing this checklist for web forms. "
            "Deploy the checklist again and retry."
        )
    properties = {}
    if deployment.entity_list:
        properties = public_link_scope_properties(
            deployment.project_id, deployment.entity_list, user
        )
    existing = WebFormLink.objects.filter(
        user=user, deployment=deployment, active=True
    ).first()
    if existing is not None:
        remote = adapter.get_public_link(deployment, existing.remote_id)
        if remote and remote.get("token") and not remote.get("deletedAt"):
            scope_mismatch = properties and not _saved_properties_match(
                remote.get("properties") or {}, properties
            )
            if not scope_mismatch:
                existing.token = str(remote["token"])
                existing.enketo_id = enketo_id
                existing.save(update_fields=["token", "enketo_id", "updated_at"])
                return existing
            # Recreate a link whose Central-side scope no longer matches.
            adapter.delete_public_link(deployment, existing.remote_id)
        existing.active = False
        existing.save(update_fields=["active", "updated_at"])

    display_name = (user.display_name or user.username or f"Employee {user.pk}")[:200]
    created = adapter.create_public_link(deployment, display_name, properties)
    remote_id = str(created.get("id") or "")
    token = str(created.get("token") or "")
    if not remote_id or not token:
        raise CollectionError("ODK Central did not return the web form link details.")
    if properties:
        saved = adapter.get_public_link(deployment, remote_id)
        if not _saved_properties_match((saved or {}).get("properties") or {}, properties):
            try:
                adapter.delete_public_link(deployment, remote_id)
            except CollectionError:
                pass
            raise CollectionError("ODK Central did not save the web form link access scope.")
    return WebFormLink.objects.create(
        user=user,
        deployment=deployment,
        remote_id=remote_id,
        display_name=display_name,
        token=token,
        enketo_id=enketo_id,
        active=True,
    )


def revoke_links_for_grant(grant, adapter=None):
    """Delete the employee's Central web-form links before revoking a grant."""
    links = list(
        WebFormLink.objects.select_for_update().filter(
            user_id=grant.user_id,
            deployment_id=grant.deployment_id,
            active=True,
        )
    )
    if not links:
        return 0
    adapter = adapter or provider(grant.deployment.provider)
    for link in links:
        adapter.delete_public_link(grant.deployment, link.remote_id)
        link.active = False
        link.save(update_fields=["active", "updated_at"])
    return len(links)
