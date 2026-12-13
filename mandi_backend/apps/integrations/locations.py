"""Translate source-scoped location IDs without trusting names or foreign PKs."""
import hashlib
import unicodedata

from django.db.models import Q

from apps.core.models import District, Province
from .models import DistrictMapping, ProvinceMapping


def _text(value):
    return str(value).strip() if value is not None else ""


def external_id(value):
    """Only a structured object's ID (or an explicit ID field) is an identity."""
    return _text(value.get("id")) if isinstance(value, dict) else ""


def mapping_key(remote_id, name, parent_key=""):
    if _text(remote_id):
        return "id:" + _text(remote_id)
    normalized = " ".join(unicodedata.normalize("NFKC", _text(name)).casefold().split())
    if not normalized:
        return ""
    return "name:" + hashlib.sha256(f"{parent_key}\0{normalized}".encode()).hexdigest()


def _normalized_location_name(value):
    normalized = unicodedata.normalize("NFKC", _text(value)).casefold()
    return " ".join(normalized.split())


def _matching_provinces(name):
    """Return active Afghan provinces whose English or local name matches exactly."""
    normalized = _normalized_location_name(name)
    if not normalized:
        return Province.objects.none()
    matches = []
    for province in Province.objects.filter(
        country__code="AF", country__is_active=True, is_active=True,
    ).only("pk", "name", "name_local"):
        if normalized in {
            _normalized_location_name(province.name),
            _normalized_location_name(province.name_local),
        }:
            matches.append(province.pk)
    return Province.objects.filter(pk__in=matches)


def _observe(model, source, remote_id, name, parent=None):
    key = mapping_key(remote_id, name, parent.external_key if parent else "")
    if not key:
        return None
    defaults = {"external_id": _text(remote_id), "external_name": _text(name)}
    if model is DistrictMapping:
        defaults["external_province"] = parent
    mapping, _ = model.objects.get_or_create(source_id=source, external_key=key, defaults=defaults)
    if model is DistrictMapping and parent and mapping.external_province_id != parent.pk:
        # A changed upstream parent invalidates the previously reviewed district.
        mapping.external_province = parent
        mapping.district = None
        mapping.save(update_fields=["external_province", "district", "updated_at"])
    # Names can change without changing an external location's identity.
    if name and mapping.external_name != _text(name):
        mapping.external_name = _text(name)
        mapping.save(update_fields=["external_name", "updated_at"])
    if model is ProvinceMapping and mapping.province_id is None:
        candidates = list(_matching_provinces(mapping.external_name))
        if len(candidates) == 1:
            mapping.province = candidates[0]
            mapping.full_clean()
            mapping.save(update_fields=["province", "updated_at"])
    return mapping


def suggestions(mapping):
    """Exact multilingual name matches are suggestions, never approvals."""
    names = Q(name__iexact=mapping.external_name) | Q(name_local__iexact=mapping.external_name)
    if not mapping.external_name:
        return Province.objects.none() if isinstance(mapping, ProvinceMapping) else District.objects.none()
    if isinstance(mapping, ProvinceMapping):
        return _matching_provinces(mapping.external_name)
    parent = mapping.external_province
    if not parent or not parent.province_id:
        return District.objects.none()
    return District.objects.filter(names, province_id=parent.province_id, is_active=True)


def resolve_locations(source, details):
    """Observe pending mappings and return only reviewed, coherent locations.

    Callers keep the source names and review IDs even when no canonical location
    is available. District IDs are source-wide; name-only keys include the parent.
    """
    province_map = _observe(ProvinceMapping, source, details.get("province_external_id"), details.get("province"))
    district_map = _observe(DistrictMapping, source, details.get("district_external_id"), details.get("district"), province_map)
    province = province_map.province if province_map and province_map.province_id else None
    district = district_map.district if district_map and district_map.district_id else None
    review = {}
    if province_map and (not province or not province.is_active or not province.country.is_active):
        province = None
        review["province"] = province_map.pk
    if district_map and (
        not district or not district.is_active or not province
        or district.province_id != province.pk
        or district_map.external_province_id != (province_map.pk if province_map else None)
    ):
        district = None
        review["district"] = district_map.pk
    return province, district, review


def apply_locations(source, details, establishment=None):
    province, district, review = resolve_locations(source, details)
    if establishment is not None:
        # Preserve unresolved fields independently; a pending district must not
        # discard a province that has already been reviewed.
        province = province or establishment.province
        district = district or establishment.district
        if district and province and district.province_id != province.pk:
            district = None
    return {"province": province, "district": district}, review
