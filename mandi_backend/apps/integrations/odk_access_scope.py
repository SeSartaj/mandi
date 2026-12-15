"""Canonical scope values for Central's property-based Entity filtering.

A scope key represents one province/type pair; using a combined key avoids
OR-ing a province rule with a type rule, which would grant too much access.
These helpers do not change Central's dataset access policy or credentials.
"""

GLOBAL_SCOPE_PROPERTY = "mandi_global_scope"
ENTITY_SCOPE_PROPERTY = "mandi_access_scope"
GLOBAL_SCOPE_VALUE = "all"


def establishment_scope_key(establishment):
    """Keep unmapped provinces distinguishable from every catalog province."""
    if not establishment.kind_id:
        return ""
    province = establishment.province_id if establishment.province_id is not None else "unassigned"
    return f"{province}:{establishment.kind_id}"


def permitted_scope_keys(user):
    """Return explicit province/type pairs, or None for unrestricted users."""
    if user.is_superuser or not user.has_establishment_restrictions:
        return None
    from apps.establishments.models import EstablishmentType
    from apps.core.models import Province

    province_ids = (user.allowed_provinces if user.restrict_province_access else Province.objects).values_list("pk", flat=True)
    types = (user.allowed_establishment_types if user.restrict_establishment_type_access else EstablishmentType.objects).values_list("pk", flat=True)
    types = list(types)
    province_ids = list(province_ids)
    if not user.restrict_province_access:
        province_ids.append("unassigned")
    return sorted(f"{province_id}:{kind}" for province_id in province_ids for kind in types)


# Central 2026.3.1 combines property filter rules with OR. Each slot matches a
# single province/type key, so the OR never broadens either dimension.
GLOBAL_ACTOR_PROPERTY = "mandi_access_all"
SLOT_PREFIX = "mandi_access_slot_"


def _request(method, path, **kwargs):
    from .odk import request
    return request(method, path, **kwargs)


def _base(project_id, dataset):
    from urllib.parse import quote
    return f"projects/{int(project_id)}/datasets/{quote(dataset, safe='')}"


def _rules(slot_count):
    return [{"datasetProperty": GLOBAL_SCOPE_PROPERTY, "actorProperty": GLOBAL_ACTOR_PROPERTY}] + [
        {"datasetProperty": ENTITY_SCOPE_PROPERTY, "actorProperty": f"{SLOT_PREFIX}{n}"}
        for n in range(1, slot_count + 1)
    ]


def _slot_count(meta):
    """Reject unknown or partially configured filters instead of opening access."""
    from .providers import CollectionError
    access = meta.get("accessFilter")
    if not isinstance(access, dict) or access.get("type") != "property":
        raise CollectionError("Entity access filtering is not configured for this project.")
    rules = access.get("rules") or []
    slots = len(rules) - 1
    if slots < 1 or sorted((r.get("datasetProperty"), r.get("actorProperty")) for r in rules) != sorted((r["datasetProperty"], r["actorProperty"]) for r in _rules(slots)):
        raise CollectionError("Entity access filter differs from Mandi's required policy.")
    return slots


def _ensure_actor_properties(project_id, names):
    from .providers import CollectionError
    base = f"projects/{int(project_id)}"
    existing = {r["name"] for r in _request("GET", f"{base}/actor-properties").json()}
    for name in names:
        if name not in existing:
            _request("POST", f"{base}/actor-properties", json={"name": name})
    if not names:
        raise CollectionError("No actor properties were specified.")


def configure_project_access(project_id, dataset, slot_count=1, *, ensure_existing=False):
    """Initialize a project only after all Mandi entities have been reconciled.

    Existing Central app users must map to exactly one active Mandi user. This
    avoids silently changing access for unrelated users of a shared project.
    """
    from django.db import transaction, connection
    from .entities import download_entities, ensure_dataset, sync_entities
    from .models import CollectorGrant, EntityBinding
    from .providers import CollectionError
    if slot_count < 1:
        raise ValueError("At least one scope slot is required.")
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [1296125508, int(project_id)])
        base = f"projects/{int(project_id)}"
        ensure_dataset(project_id, dataset)
        meta = _request("GET", _base(project_id, dataset)).json()
        if meta.get("accessFilter") or meta.get("ownerOnly"):
            _slot_count(meta)
            if ensure_existing:
                return False
            raise CollectionError("Entity access is already configured; do not reinitialize it.")
        # Central may return token in this response. Never log the payload.
        remote_users = _request("GET", f"{base}/app-users").json()
        grants = CollectorGrant.objects.filter(active=True, deployment__project_id=str(project_id), deployment__provider="odk").select_related("user")
        by_remote = {}
        for grant in grants:
            key = str(grant.remote_id)
            if key in by_remote and by_remote[key].pk != grant.user_id:
                raise CollectionError("A Central credential is assigned to multiple Mandi users.")
            by_remote[key] = grant.user
        active = [u for u in remote_users if u.get("token") and not u.get("deletedAt")]
        if any(str(u["id"]) not in by_remote for u in active):
            raise CollectionError("Central contains active app users not managed by Mandi; reconcile them before enabling filtering.")
        if any(permitted_scope_keys(by_remote[str(u["id"])]) is not None for u in active):
            raise CollectionError("Revoke restricted users' old collection credentials before enabling filtering.")
        # Central does not currently apply actor properties to Web Data
        # Collectors, so those accounts would receive an empty list.
        if _request("GET", f"{base}/assignments/formfill").json():
            raise CollectionError("Project Data Collector web users must be reconciled before enabling Entity filtering.")
        # Property filters also affect Public Links. Mandi does not manage their
        # actor properties, so do not silently change access for such links.
        from urllib.parse import quote
        for form in _request("GET", f"{base}/forms").json():
            form_id = form.get("xmlFormId")
            if not form_id:
                continue
            links = _request("GET", f"{base}/forms/{quote(form_id, safe='')}/public-links").json()
            if any(link.get("token") and not link.get("deletedAt") for link in links):
                raise CollectionError("Active public links must be reconciled before enabling Entity filtering.")
        # Do not create duplicate entities while unknown legacy records exist.
        remote_ids = set(download_entities(project_id, dataset))
        bound_ids = {str(value) for value in EntityBinding.objects.filter(project_id=str(project_id)).values_list("entity_uuid", flat=True)}
        if remote_ids - bound_ids:
            raise CollectionError("The Entity List contains unbound Central records; reconcile them before enabling filtering.")
        counts = sync_entities(project_id, dataset)
        if counts.get("failed") or counts.get("central_only"):
            raise CollectionError("Entity reconciliation is incomplete; no access filter was enabled.")
        names = [GLOBAL_ACTOR_PROPERTY] + [f"{SLOT_PREFIX}{n}" for n in range(1, slot_count + 1)]
        existing_props = {p["name"] for p in _request("GET", f"{base}/actor-properties").json()}
        if existing_props.intersection(names):
            raise CollectionError("Reserved Mandi actor property names already exist; inspect the project before setup.")
        _ensure_actor_properties(project_id, names)
        for remote in active:
            _request("PATCH", f"{base}/app-users/{remote['id']}", json={"properties": {GLOBAL_ACTOR_PROPERTY: GLOBAL_SCOPE_VALUE}})
        policy = {"type": "property", "rules": _rules(slot_count)}
        _request("PATCH", _base(project_id, dataset), json={"accessFilter": policy})
        _slot_count(_request("GET", _base(project_id, dataset)).json())
        return True


def _ensure_scope_slots(project_id, path, count, needed):
    """Expand the Central access filter when a user needs more scope slots."""
    from .providers import CollectionError
    base = f"projects/{int(project_id)}"
    names = [f"{SLOT_PREFIX}{n}" for n in range(count + 1, needed + 1)]
    existing = {p["name"] for p in _request("GET", f"{base}/actor-properties").json()}
    if existing.intersection(names):
        raise CollectionError("Unmanaged reserved scope properties exist in Central.")
    _ensure_actor_properties(project_id, names)
    _request("PATCH", path, json={"accessFilter": {"type": "property", "rules": _rules(needed)}})
    count = _slot_count(_request("GET", path).json())
    if count != needed:
        raise CollectionError("Central did not save the expected access policy.")
    return count


def _scope_properties(count, keys):
    properties = {GLOBAL_ACTOR_PROPERTY: GLOBAL_SCOPE_VALUE if keys is None else None}
    properties.update({
        f"{SLOT_PREFIX}{n}": (keys[n - 1] if keys is not None and n <= len(keys) else None)
        for n in range(1, count + 1)
    })
    return properties


def public_link_scope_properties(project_id, dataset, user):
    """Return non-null Central actor properties for an employee web form link."""
    from django.db import transaction, connection
    from .providers import CollectionError
    if not dataset:
        return {}
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [1296125508, int(project_id)])
        path = _base(project_id, dataset)
        meta = _request("GET", path).json()
        if not isinstance(meta.get("accessFilter"), dict):
            if meta.get("ownerOnly"):
                raise CollectionError("The Entity List is owner-only; a web form link cannot read it.")
            if user.has_establishment_restrictions and not user.is_superuser:
                raise CollectionError("Configure Central Entity access before provisioning restricted users.")
            return {}
        count = _slot_count(meta)
        keys = permitted_scope_keys(user)
        needed = max(1, len(keys or []))
        if needed > count:
            count = _ensure_scope_slots(project_id, path, count, needed)
        return {
            name: value
            for name, value in _scope_properties(count, keys).items()
            if value is not None
        }


def assign_collector_scope(project_id, dataset, remote_id, user):
    """Apply user scope before assigning any forms to a Central app user."""
    from django.db import transaction, connection
    from .providers import CollectionError
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [1296125508, int(project_id)])
        base = f"projects/{int(project_id)}"
        path = _base(project_id, dataset)
        meta = _request("GET", path).json()
        count = _slot_count(meta)
        keys = permitted_scope_keys(user)
        needed = max(1, len(keys or []))
        if needed > count:
            count = _ensure_scope_slots(project_id, path, count, needed)
        properties = _scope_properties(count, keys)
        result = _request("PATCH", f"{base}/app-users/{int(remote_id)}", json={"properties": properties}).json()
        saved = result.get("properties") or {}
        if any(saved.get(k) != v for k, v in properties.items() if v is not None) or any(saved.get(k) for k, v in properties.items() if v is None):
            raise CollectionError("Central did not save the requested collector scope.")
