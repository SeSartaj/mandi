import csv
import io
import uuid

from django.db import transaction, IntegrityError
from django.core.exceptions import ValidationError as ModelValidationError
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError

from apps.accounts.services import require, scope_establishments
from apps.core.models import District, Province
from apps.integrations.addresses import address_text

from .models import Establishment, EstablishmentType, SourceLink


def _source_location_matches(field, lookup, value):
    """Search stored display names, including multilingual source objects."""
    query = Q(**{f"details__{field}__{lookup}": value})
    for key in ("name", "name_en", "name_fa", "name_ps"):
        query |= Q(**{f"details__{field}__{key}__{lookup}": value})
    return query


def _source_location_names(field, names):
    query = Q()
    for name in sorted({name for name in names if name}):
        query |= _source_location_matches(field, "iexact", name)
    return query


def _province_catalog(value=None):
    provinces = Province.objects.filter(country__code="AF")
    if value:
        key = _location_key(value)
        provinces = provinces.filter(pk=key) if key is not None else provinces.filter(
            Q(name__iexact=str(value)) | Q(name_local__iexact=str(value))
        )
    return provinces


def _primary_source_matches(query):
    # EXISTS keeps secondary links out and avoids duplicating rows or counts.
    return Exists(SourceLink.objects.filter(
        query, establishment_id=OuterRef("pk"), is_primary=True,
    ))


def _source_text_matches(field, value, nested=()):
    """Search a source text field and its known multilingual object values."""
    query = Q(**{f"details__{field}__icontains": value})
    for key in nested:
        query |= Q(**{f"details__{field}__{key}__icontains": value})
    return query


def _province_matches(provinces):
    """Filter missing catalog locations by the primary source's display name.

    This is a read-only fallback; it does not approve location mappings or
    override a reviewed catalog location with conflicting source details.
    """
    rows = list(provinces.values_list("pk", "name", "name_local"))
    query = Q(province_id__in=[pk for pk, _, _ in rows])
    names = {name for _, english, local in rows for name in (english, local) if name}
    if names:
        source_query = Q()
        for name in names:
            source_query |= _source_location_matches("province", "iexact", name)
        query |= Q(province__isnull=True) & Q(_primary_source_matches(source_query))
    return query


def _source_district_matches(names, provinces):
    """Match a primary-source district and its parent in the same source row."""
    query = Q(pk__in=[])
    names = [name for name in names if name]
    if not names:
        return query
    for province in provinces:
        source_query = (
            _source_location_names("district", names)
            & _source_location_names("province", (province.name, province.name_local))
        )
        query |= (
            Q(district__isnull=True)
            & (Q(province__isnull=True) | Q(province_id=province.pk))
            & Q(_primary_source_matches(source_query))
        )
    return query


def _district_matches(value, provinces, province_selected=False):
    districts = District.objects.filter(province__in=provinces).select_related("province")
    if str(value).startswith("name:"):
        # Source-only city districts have no local catalog ID. Encode the local
        # parent ID with their name, never treat an external ID as a local PK.
        parts = str(value).split(":", 2)
        if len(parts) != 3 or not parts[1].isdigit() or not parts[2].strip():
            return Q(pk__in=[])
        try:
            parent_id = int(parts[1])
        except ValueError:
            return Q(pk__in=[])
        parents = provinces.filter(pk=parent_id)
        return _source_district_matches([parts[2]], parents)
    key = _location_key(value)
    if key is None:
        districts = districts.filter(Q(name__iexact=str(value)) | Q(name_local__iexact=str(value)))
    else:
        districts = districts.filter(pk=key)
    rows = list(districts)
    query = Q(district_id__in=[row.pk for row in rows])
    for district in rows:
        query |= _source_district_matches((district.name, district.name_local), [district.province])
    # Also support an explicit source name when the caller provides a province.
    if key is None and province_selected:
        query |= _source_district_matches([str(value)], provinces)
    return query


def district_filter_options(actor, province=None):
    require(actor, "establishments.view_establishment")
    provinces = list(_province_catalog(province))
    by_name = {}
    by_id = {item.pk: item for item in provinces}
    for parent in provinces:
        for name in (parent.name, parent.name_local):
            if name:
                by_name.setdefault(name.casefold(), set()).add(parent.pk)
    options, catalog_names = {}, set()
    for district in District.objects.filter(province__in=provinces).select_related("province"):
        options[str(district.pk)] = {
            "value": str(district.pk), "name": district.name, "name_local": district.name_local,
            "province_name": district.province.name, "province_name_local": district.province.name_local,
        }
        for name in (district.name, district.name_local):
            if name:
                catalog_names.add((district.province_id, name.casefold()))

    source_locations = SourceLink.objects.filter(
        is_primary=True, establishment__district__isnull=True,
    )
    if province:
        establishments = Establishment.objects.filter(_province_matches(_province_catalog(province)))
        source_locations = source_locations.filter(establishment_id__in=establishments.values("pk"))
    source_locations = source_locations.order_by().values_list(
        "details__province", "details__district", "establishment__province_id",
    ).distinct()
    for raw_parent, raw_district, assigned_parent in source_locations:
        name = address_text(raw_district)
        if not name:
            continue
        parent_names = [address_text(raw_parent)]
        if isinstance(raw_parent, dict):
            parent_names += [address_text(raw_parent.get(key)) for key in ("name", "name_en", "name_fa", "name_ps")]
        parents = set().union(*(by_name.get(name.casefold(), set()) for name in parent_names))
        if len(parents) != 1:
            continue
        parent_id = parents.pop()
        if assigned_parent is not None and assigned_parent != parent_id:
            continue
        if (parent_id, name.casefold()) in catalog_names:
            continue
        parent = by_id[parent_id]
        value = f"name:{parent_id}:{name}"
        english = address_text(raw_district.get("name_en")) if isinstance(raw_district, dict) else ""
        options[value] = {
            "value": value,
            "name": english or name,
            "name_local": name,
            "province_name": parent.name, "province_name_local": parent.name_local,
        }
    return sorted(options.values(), key=lambda item: (item["province_name"], item["name"]))


def list_establishments(actor, filters):
    require(actor, "establishments.view_establishment")
    qs = scope_establishments(actor, Establishment.objects.all())
    if filters.get("search"):
        search = filters["search"]
        fields = filters.get("search_fields") or ["name"]
        sensitive_fields = {"owner", "owner_phone"}
        if sensitive_fields.intersection(fields) and not actor.has_perm(
            "establishments.view_sensitive_source_details"
        ):
            from rest_framework.exceptions import PermissionDenied

            raise PermissionDenied("You do not have permission to search owner details.")

        search_query = Q(pk__in=[])
        if "name" in fields:
            search_query |= Q(name__icontains=search)
        if "address" in fields:
            source_address = Q(pk__in=[])
            for key in ("address", "street", "neighborhood", "village", "house_number", "floor", "market", "landmark"):
                source_address |= _source_text_matches(
                    key, search, nested=("name", "name_en", "name_fa", "name_ps")
                )
            search_query |= Q(address__icontains=search) | Q(_primary_source_matches(source_address))
        if "owner" in fields:
            owner_query = (
                _source_text_matches("owner", search, nested=("name", "name_en", "name_fa", "name_ps", "first_name", "last_name"))
                | _source_text_matches("owner_name", search, nested=("name", "name_en", "name_fa", "name_ps"))
            )
            search_query |= Q(_primary_source_matches(owner_query))
        if "owner_phone" in fields:
            phone_query = (
                _source_text_matches("owner_phone", search)
                | _source_text_matches("owner", search, nested=("phone", "phone_number"))
            )
            search_query |= Q(_primary_source_matches(phone_query))
        if "license_number" in fields:
            search_query |= Q(_primary_source_matches(_source_text_matches("license_number", search)))
        if "province" in fields:
            source_query = _source_location_matches("province", "icontains", search)
            search_query |= (
                Q(province__name__icontains=search)
                | Q(province__name_local__icontains=search)
                | Q(_primary_source_matches(source_query))
                | _province_matches(Province.objects.filter(
                    Q(name__icontains=search) | Q(name_local__icontains=search),
                    country__code="AF",
                ))
            )
        if "district" in fields:
            source_query = _source_location_matches("district", "icontains", search)
            search_query |= (
                Q(district__name__icontains=search)
                | Q(district__name_local__icontains=search)
                | Q(_primary_source_matches(source_query))
            )
        qs = qs.filter(search_query)
    if filters.get("kind"):
        qs = qs.filter(kind_id=filters["kind"])
    provinces = _province_catalog(filters.get("province"))
    if filters.get("province"):
        qs = qs.filter(_province_matches(provinces))
    if filters.get("district"):
        qs = qs.filter(_district_matches(filters["district"], provinces, bool(filters.get("province"))))
    source = filters.get("source")
    if source:
        links = SourceLink.objects.filter(establishment=OuterRef("pk"))
        qs = qs.filter(~Exists(links) if source == "none" else Exists(links.filter(source=source)))
    if filters.get("is_official"):
        qs = qs.filter(
            Exists(
                SourceLink.objects.filter(
                    establishment=OuterRef("pk"),
                    source="survey",
                    details__is_official=filters["is_official"] == "true",
                )
            )
        )
    return qs


def _location_key(value):
    """Location filters accept a UUID, an integer ID or (as a fallback) a name."""
    for parse in (uuid.UUID, int):
        try:
            return parse(str(value))
        except (ValueError, TypeError):
            continue
    return None


def get_establishment(actor, pk):
    require(actor, "establishments.view_establishment")
    try:
        return scope_establishments(actor, Establishment.objects.prefetch_related("source_links")).get(pk=pk)
    except Establishment.DoesNotExist as exc:
        raise NotFound("Establishment not found.") from exc


def list_establishment_types(actor):
    require(actor, "establishments.view_establishment")
    from apps.accounts.services import allowed_establishment_type_ids

    queryset = EstablishmentType.objects.order_by("name")
    allowed = allowed_establishment_type_ids(actor)
    if allowed is not None:
        queryset = queryset.filter(pk__in=allowed)
    return queryset


@transaction.atomic
def save_establishment_type(actor, data, code=None):
    require(actor, "establishments.change_establishment")
    if code:
        try:
            obj = EstablishmentType.objects.select_for_update().get(pk=code)
        except EstablishmentType.DoesNotExist as exc:
            raise NotFound("Establishment type not found.") from exc
        for field in ("name", "is_active"):
            if field in data:
                setattr(obj, field, data[field])
    else:
        obj = EstablishmentType(
            code=data["code"],
            name=data["name"],
            is_active=data.get("is_active", True),
        )
    obj.full_clean()
    obj.save()
    return obj


def _location_value(value, province=None):
    """Accept a model instance, an ID-free name, or empty; resolve names to core models."""
    from apps.core.models import District, Province

    if value in (None, ""):
        return None
    if not isinstance(value, str):
        return value
    names = Q(name__iexact=value.strip()) | Q(name_local__iexact=value.strip())
    if province is None:
        matches = Province.objects.filter(names, country__code="AF", is_active=True)
    else:
        matches = District.objects.filter(names, province=province, is_active=True)
    rows = list(matches[:2])
    if len(rows) == 1:
        return rows[0]
    raise ValidationError("Select an existing, unambiguous province or district from the location catalog.")


def _type_value(value):
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        return value
    return EstablishmentType.objects.filter(pk=value).first()


def _type_id(value):
    return getattr(value, "pk", value)


@transaction.atomic
def save_establishment(actor, data, pk=None):
    require(
        actor,
        "establishments.change_establishment"
        if pk
        else "establishments.add_establishment",
    )
    obj = get_establishment(actor, pk) if pk else Establishment()
    if pk:
        obj = Establishment.objects.select_for_update().get(pk=pk)
        if obj.primary_source and any(getattr(obj, key) != value for key, value in data.items()):
            raise ValidationError("Identity is managed by the primary registry. Refresh it from that source.")
    if (
        pk
        and _type_id(data.get("kind", obj.kind)) != obj.kind_id
        and (obj.collection_submissions.exists() or obj.source_links.exists())
    ):
        raise ValidationError(
            {
                "kind": "An establishment with submissions or source links cannot change category."
            }
        )
    values = dict(data)
    values["kind"] = _type_value(values.get("kind", getattr(obj, "kind", None)))
    values["province"] = _location_value(
        values.get("province", getattr(obj, "province", None))
    )
    values["district"] = _location_value(
        values.get("district", getattr(obj, "district", None)), values["province"]
    )
    field_names = {field.name for field in Establishment._meta.fields}
    for key, value in values.items():
        if key in field_names:
            setattr(obj, key, value)
    if not actor.is_superuser:
        if (actor.restrict_province_access and not actor.allowed_provinces.filter(pk=obj.province_id).exists()) or (actor.restrict_establishment_type_access and not actor.allowed_establishment_types.filter(pk=obj.kind_id).exists()):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Establishment is outside your access scope.")
    if not pk:
        obj.created_by = actor
    obj.updated_by = actor
    try:
        obj.full_clean()
    except ModelValidationError as exc:
        raise ValidationError(exc.message_dict) from exc
    obj.save()
    return obj


@transaction.atomic
def connect_source(actor, pk, source, external_id):
    require(actor, "establishments.change_sourcelink")
    obj = Establishment.objects.select_for_update().get(pk=get_establishment(actor, pk).pk)
    from apps.integrations.services import source_record

    record = source_record(actor, source, external_id, obj.kind)
    existing = obj.source_links.filter(source=source).first()
    if existing and existing.is_primary:
        raise ValidationError("Transfer ownership before replacing a primary mapping.")
    _resolve_identity(record, source, obj)
    try:
        with transaction.atomic():
            link, _ = SourceLink.objects.update_or_create(
                establishment=obj,
                source=source,
                defaults={
                    "external_id": external_id,
                    "details": _source_map_details(obj, record),
                    "last_synced_at": timezone.now(),
                    "linked_by": actor,
                },
            )
    except IntegrityError as exc:
        raise ValidationError(
            "This external record is already linked to another establishment."
        ) from exc
    sync_related_mappings(actor, obj, source, record)
    return link


@transaction.atomic
def disconnect_source(actor, pk, source):
    require(actor, "establishments.change_sourcelink")
    obj = Establishment.objects.select_for_update().get(pk=get_establishment(actor, pk).pk)
    link = SourceLink.objects.filter(establishment=obj, source=source).first()
    if link:
        if link.is_primary:
            raise ValidationError("Transfer ownership to Mandi before disconnecting the primary source.")
        link.delete()


def establishment_choice_csv(limit=None, kind=None):
    """CSV consumed by an XLSForm select_one_from_file establishments.csv.

    Includes the Licensing or Survey fields the collector needs after selecting
    an establishment. Only the stored business/contact projection is exported.
    """
    qs = Establishment.objects.filter(merged_into__isnull=True).order_by("-updated_at")
    if kind:
        qs = qs.filter(kind_id=_type_id(kind))
    if limit:
        qs = qs[:limit]
    rows = list(qs)
    from .models import EstablishmentType, SourceLink

    labels = dict(EstablishmentType.objects.values_list("code", "name"))
    establishment_ids = [row.pk for row in rows]
    licensing = dict(
        SourceLink.objects.filter(
            source="licensing", establishment_id__in=establishment_ids
        ).values_list("establishment_id", "details")
    )
    # Survey-only establishments still contribute owner/contact details when
    # Licensing has no mapping for them.
    survey = dict(
        SourceLink.objects.filter(
            source="survey", establishment_id__in=establishment_ids
        ).values_list("establishment_id", "details")
    )
    columns = [
        "name",
        "label",
        "kind",
        "province",
        "district",
        "address",
        "license_number",
        "license_issue_date",
        "license_expiry_date",
        "grade",
        "owner",
        "owner_phone",
        "owner_email",
        "technical_manager",
        "technical_manager_phone",
        "technical_staff_count",
        "activities",
    ]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for establishment in rows:
        details = licensing.get(establishment.pk) or survey.get(establishment.pk) or {}
        source = [details.get(column, "") for column in columns[5:]]
        writer.writerow(
            [
                str(establishment.pk),
                f"{establishment.name} — {establishment.province.name if establishment.province else ''} — {labels.get(establishment.kind_id, establishment.kind_id)}",
                establishment.kind_id,
                establishment.province.name if establishment.province else "",
                establishment.district.name if establishment.district else "",
                *source,
            ]
        )
    return buffer.getvalue().encode("utf-8")


def identity_snapshot(establishment):
    """Identity known at ingestion, not a claim about an offline visit's time."""
    return {
        "id": str(establishment.pk),
        "kind": establishment.kind_id,
        "name": establishment.name,
        "province": establishment.province.name if establishment.province else "",
        "district": establishment.district.name if establishment.district else "",
        "address": establishment.address,
        "latitude": establishment.latitude,
        "longitude": establishment.longitude,
        "captured_at": timezone.now().isoformat(),
        "sources": list(establishment.source_links.values("source", "external_id", "is_primary")),
    }


def _source_map_details(establishment, record):
    details = {"name": establishment.name}
    source_details = record.get("details", {})
    for key in (
        "province",
        "district",
        "address",
        "village",
        "street",
        "address_format_version",
        "house_number",
        "floor",
        "market",
        "landmark",
        "neighborhood",
        "license_number",
        "license_issue_date",
        "license_expiry_date",
        "grade",
        "pharmacy_type",
        "owner",
        "owner_name",
        "owner_phone",
        "owner_email",
        "technical_manager",
        "technical_manager_name",
        "technical_manager_phone",
        "technical_staff_count",
        "activities",
        "status",
        "tin_number",
        "opening_letter_number",
        "opening_letter_date",
        "years_of_activity",
        "current_entity_area",
        "required_entity_area",
        "wholesale_count_nearby",
        "pharmacy_count_nearby",
        "distance_to_nearest_pharmacy",
        "distance_to_nearest_health_center",
        "type_of_health_center",
        "is_official",
        "application_step",
        "has_lawyer",
        "has_pharmacist",
        "confirmed_by_team_leader",
        "confirmed_by_project_coordinator",
        "confirmed_by_audit",
        "rejection_reason",
        "is_resent",
    ):
        value = source_details.get(key)
        if value is not None and value != "":
            details[key] = value
    for key in ("province_external_id", "district_external_id"):
        if key in source_details:
            details[key] = source_details[key]
    if record.get("location_review"):
        details["location_review"] = record["location_review"]
    location = source_details.get("location")
    if location:
        details["location"] = location
    mappings = record.get("external_mappings") or {}
    for related in ("survey", "archive"):
        if mappings.get(related):
            details[f"{related}_id"] = str(mappings[related])
    return details


def _identity(record):
    details = record.get("details", {})
    location = details.get("location") or {}
    result = {
        "name": str(record.get("name") or details.get("name") or ""),
        "province": str(details.get("province") or ""),
        "district": str(details.get("district") or ""),
        "address": str(details.get("address") or ""),
        "latitude": location.get("latitude"),
        "longitude": location.get("longitude"),
    }
    if not result["name"]:
        raise ValidationError("The registry must provide a name before import.")
    return result


def _resolve_identity(record, source, obj=None):
    from apps.integrations.locations import apply_locations

    resolved = _identity(record)
    locations, review = apply_locations(source, record.get("details", {}), obj)
    resolved.update(locations)
    record["location_review"] = review
    return resolved


def _identity_matches(obj, identity):
    return all(getattr(obj, key) == value for key, value in identity.items())


def _apply_identity(obj, identity):
    for key, value in identity.items():
        setattr(obj, key, value)


@transaction.atomic
def import_establishment(actor, source, external_id, kind):
    require(actor, "establishments.add_establishment")
    require(actor, "establishments.view_establishment")
    require(actor, "establishments.view_sourcelink")
    require(actor, "establishments.change_sourcelink")
    from apps.integrations.services import source_record, require_unrestricted_registry
    require_unrestricted_registry(actor)
    from .models import EstablishmentType
    if not EstablishmentType.objects.filter(pk=kind, is_active=True).exists():
        raise ValidationError({"kind": "Select an active establishment type."})
    existing = SourceLink.objects.select_related("establishment").filter(source=source, external_id=external_id).first()
    if existing:
        if existing.establishment.kind_id != kind:
            raise ValidationError("This external record already belongs to a different establishment type.")
        return existing.establishment
    record = source_record(actor, source, external_id, kind)
    obj = save_establishment(actor, dict(_resolve_identity(record, source), kind=kind))
    try:
        with transaction.atomic():
            SourceLink.objects.create(establishment=obj, source=source, external_id=external_id,
                details=_source_map_details(obj, record), is_primary=True,
                linked_by=actor, last_synced_at=timezone.now())
    except IntegrityError as exc:
        raise ValidationError("This external record was imported concurrently; retry the import.") from exc
    sync_related_mappings(actor, obj, source, record)
    return obj


@transaction.atomic
def refresh_identity(actor, pk):
    require(actor, "establishments.change_establishment")
    require(actor, "establishments.view_sourcelink")
    from apps.integrations.services import source_record
    obj = Establishment.objects.select_for_update().get(pk=get_establishment(actor, pk).pk)
    link = obj.source_links.filter(is_primary=True).first()
    if not link:
        raise ValidationError("This establishment is managed by Mandi.")
    record = source_record(actor, link.source, link.external_id, obj.kind_id)
    _apply_identity(obj, _resolve_identity(record, link.source, obj))
    obj.updated_by = actor
    try:
        obj.full_clean()
    except ModelValidationError as exc:
        raise ValidationError(exc.message_dict) from exc
    obj.save()
    link.details = _source_map_details(obj, record)
    link.last_synced_at = timezone.now()
    link.save(update_fields=["details", "last_synced_at"])
    sync_related_mappings(actor, obj, link.source, record)
    return obj


@transaction.atomic
def transfer_ownership(actor, pk, source=None):
    require(actor, "establishments.change_establishment")
    require(actor, "establishments.change_sourcelink")
    obj = Establishment.objects.select_for_update().get(pk=get_establishment(actor, pk).pk)
    link = None
    if source:
        link = obj.source_links.filter(source=source).first()
        if not link:
            raise ValidationError("Connect this source before transferring ownership.")
    obj.source_links.filter(is_primary=True).update(is_primary=False)
    if link:
        link.is_primary = True
        link.save(update_fields=["is_primary"])
        return refresh_identity(actor, pk)
    obj.updated_by = actor
    obj.save(update_fields=["updated_by", "updated_at"])
    return obj


@transaction.atomic
def sync_registry_record(actor, source, kind, record):
    """Apply a trusted adapter projection; never reclaim locally owned mappings."""
    require(actor, "establishments.add_establishment")
    require(actor, "establishments.change_establishment")
    require(actor, "establishments.change_sourcelink")
    external_id = str(record["id"])
    link = SourceLink.objects.filter(source=source, external_id=external_id).first()
    if link:
        obj = Establishment.objects.select_for_update().get(pk=link.establishment_id)
        link.refresh_from_db()
        if obj.kind_id != kind:
            # Survey IDs are global: a `survey_id` already connected to another
            # establishment is the same record. Do not create a duplicate.
            return "skipped"
        if not link.is_primary:
            return "skipped"
        mapping = sync_related_mappings(actor, obj, source, record)
        identity = _resolve_identity(record, source, obj)
        if _identity_matches(obj, identity):
            link.details = _source_map_details(obj, record)
            link.last_synced_at = timezone.now()
            link.save(update_fields=["details", "last_synced_at"])
            return "skipped" if mapping == "conflict" else "unchanged"
        _apply_identity(obj, identity)
        obj.updated_by = actor
        try:
            obj.full_clean()
        except ModelValidationError as exc:
            raise ValidationError("The registry identity is incomplete or invalid.") from exc
        obj.save()
        link.details = _source_map_details(obj, record)
        link.last_synced_at = timezone.now()
        link.save(update_fields=["details", "last_synced_at"])
        return "skipped" if mapping == "conflict" else "updated"
    # A related identity already connected elsewhere means the same facility is
    # already represented. Licensing is authoritative: attach it to that
    # establishment and demote the Survey/archive link to secondary.
    related, ambiguous = _related_establishment(record)
    if ambiguous:
        return "skipped"
    if source == "licensing" and related is not None:
        return _link_licensing_to_existing(actor, related, kind, record)
    obj = save_establishment(actor, dict(_resolve_identity(record, source), kind=kind))
    try:
        with transaction.atomic():
            SourceLink.objects.create(establishment=obj, source=source, external_id=external_id,
                details=_source_map_details(obj, record), is_primary=True,
                linked_by=actor, last_synced_at=timezone.now())
            mapping = sync_related_mappings(actor, obj, source, record)
            if mapping == "conflict":
                transaction.set_rollback(True)
                return "skipped"
    except IntegrityError as exc:
        raise ValidationError("A concurrent import claimed this record; it will be retried.") from exc
    return "created"


def _related_establishment(record):
    """Find the establishment already connected to this record's related IDs."""
    found = {}
    for related_source, related_id in (record.get("external_mappings") or {}).items():
        if related_source not in {"archive", "survey"} or not related_id:
            continue
        link = SourceLink.objects.filter(source=related_source, external_id=str(related_id)).select_related("establishment").first()
        if link:
            found[link.establishment_id] = link.establishment
    if len(found) > 1:
        return None, True
    return (next(iter(found.values())), False) if found else (None, False)


def _link_licensing_to_existing(actor, obj, kind, record):
    """Make the Licensing record the primary identity of an existing facility."""
    obj = Establishment.objects.select_for_update().get(pk=obj.pk)
    if obj.kind_id != kind:
        return "skipped"
    if obj.source_links.filter(source="licensing").exists():
        # A different Licensing identity already owns this establishment.
        return "skipped"
    with transaction.atomic():
        identity = _resolve_identity(record, "licensing", obj)
        obj.source_links.filter(is_primary=True).update(is_primary=False)
        _apply_identity(obj, identity)
        obj.updated_by = actor
        try:
            obj.full_clean()
        except ModelValidationError as exc:
            raise ValidationError("The registry identity is incomplete or invalid.") from exc
        obj.save()
        SourceLink.objects.create(
            establishment=obj, source="licensing", external_id=str(record["id"]),
            details=_source_map_details(obj, record), is_primary=True,
            linked_by=actor, last_synced_at=timezone.now(),
        )
        if sync_related_mappings(actor, obj, "licensing", record) == "conflict":
            transaction.set_rollback(True)
            return "skipped"
        return "updated"


@transaction.atomic
def sync_related_mappings(actor, establishment, source, record):
    if source != "licensing":
        return "ok"
    for related_source, external_id in record.get("external_mappings", {}).items():
        if related_source not in {"archive", "survey"}:
            continue
        existing = establishment.source_links.filter(source=related_source).first()
        if not external_id:
            if existing and existing.derived_from == source and not existing.is_primary:
                existing.delete()
            continue
        if existing and (existing.is_primary or not existing.derived_from):
            if existing.external_id != external_id:
                raise ValidationError("A manually linked source conflicts with the Licensing reference. Review that mapping before syncing.")
            continue
        try:
            with transaction.atomic():
                SourceLink.objects.update_or_create(establishment=establishment, source=related_source,
                    defaults={"external_id": str(external_id), "details": {},
                        "derived_from": source, "linked_by": actor, "last_synced_at": timezone.now()})
        except IntegrityError:
            # The related record is already connected to a different
            # establishment: an upstream duplicate, not a sync failure.
            return "conflict"
    return "ok"
