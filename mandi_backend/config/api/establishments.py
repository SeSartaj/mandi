from apps.accounts import services as accounts
from apps.establishments import services as establishments
from apps.establishments.models import Establishment, SourceLink
from apps.establishments.map_clusters import MAX_POINT_RESULTS, POINT_ZOOM, map_clusters
from apps.integrations import collection
from apps.integrations import documents
from apps.integrations import services as integrations
from django.db.models import Count, F, Max, Q
from django.http import HttpResponse
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .common import filters, paginated, validated
from .serializers import EstablishmentSerializer, SourceLinkSerializer


class Establishments(APIView):
    def get(self, request):
        scoped_submissions = collection.submissions(request.user).order_by().values("pk")
        visible = Q(collection_submissions__in=scoped_submissions)
        queryset = establishments.list_establishments(request.user, filters(request)).annotate(
            inspection_count=Count("collection_submissions", filter=visible),
            last_inspection_at=Max("collection_submissions__submitted_at", filter=visible),
        )
        ordering = request.query_params.get("ordering", "")
        field = ordering.lstrip("-")
        if field in {"inspection_count", "last_inspection_at"}:
            expression = (
                F(field).desc(nulls_last=True)
                if ordering.startswith("-")
                else F(field).asc(nulls_last=True)
            )
            queryset = queryset.order_by(expression, "name", "pk")
        else:
            queryset = queryset.order_by("name", "pk")
        return paginated(
            request,
            queryset.select_related("province", "district").prefetch_related("source_links"),
            EstablishmentSerializer,
        )

    def post(self, request):
        return Response(
            EstablishmentSerializer(
                establishments.save_establishment(
                    request.user, validated(EstablishmentSerializer, request.data)
                )
            ).data,
            status=201,
        )


class EstablishmentDistrictOptions(APIView):
    def get(self, request):
        options = filters(request)
        return Response(establishments.district_filter_options(request.user, options.get("province")))


class EstablishmentDetail(APIView):
    def get(self, request, pk):
        establishment = establishments.get_establishment(request.user, pk)
        data = EstablishmentSerializer(establishment).data
        data["inspection_stats"] = collection.statistics(request.user, establishment.pk)
        return Response(data)

    def patch(self, request, pk):
        data = validated(EstablishmentSerializer, request.data, partial=True)
        return Response(
            EstablishmentSerializer(
                establishments.save_establishment(request.user, data, pk)
            ).data
        )


# Popup fields shared by the main map and the establishment profile map. Both
# endpoints read the values from the source links so the popup renders the same
# details wherever a marker is clicked.
MAP_DETAIL_KEYS = (
    "street",
    "neighborhood",
    "village",
    "house_number",
    "floor",
    "market",
    "landmark",
    "area",
    "pharmacy_type",
    "owner",
    "owner_name",
    "owner_phone",
)


def linked_map_details(establishment_ids):
    """Stored source-link details and linked systems for establishments.

    Licensing owns the establishment identity, so Survey only fills the keys
    Licensing does not provide. One lookup feeds every map popup.
    """
    ids = [int(value) for value in establishment_ids]
    if not ids:
        return {}
    links = SourceLink.objects.filter(establishment_id__in=ids).values_list(
        "establishment_id", "source", "details"
    )
    data_by_id: dict[int, dict] = {}
    for establishment_id, source, details in sorted(
        links, key=lambda link: link[1] != "licensing"
    ):
        entry = data_by_id.setdefault(establishment_id, {"details": {}, "systems": set()})
        entry["systems"].add(source)
        if source not in {"licensing", "survey"} or not isinstance(details, dict):
            continue
        merged = entry["details"]
        for key, value in details.items():
            if key == "location" or value in (None, "", [], {}):
                continue
            if merged.get(key) in (None, "", [], {}):
                merged[key] = value
    return {
        establishment_id: {"details": entry["details"], "systems": sorted(entry["systems"])}
        for establishment_id, entry in data_by_id.items()
    }


def map_row(*, id, name, kind, address, latitude, longitude, details=None, systems=None, **area):
    """A marker row; the popup binds to these keys on both maps."""
    details = details or {}
    return {
        "id": str(id),
        "name": name,
        # English registries store the native name in `name`; popups pick the
        # right variant for the active locale.
        "name_en": details.get("name_en") or "",
        "kind": kind,
        "systems": systems or [],
        "address": address,
        "latitude": latitude,
        "longitude": longitude,
        "province": area.get("province") or "",
        "province_local": area.get("province_local") or "",
        "district": area.get("district") or "",
        "district_local": area.get("district_local") or "",
        **{key: details.get(key) or "" for key in MAP_DETAIL_KEYS},
    }


class EstablishmentsMap(APIView):
    """Return complete area counts, or bounded street-level establishment pins."""

    def get(self, request):
        accounts.require(request.user, "establishments.view_establishment")

        class Input(serializers.Serializer):
            west = serializers.FloatField(min_value=-180, max_value=180)
            south = serializers.FloatField(min_value=-90, max_value=90)
            east = serializers.FloatField(min_value=-180, max_value=180)
            north = serializers.FloatField(min_value=-90, max_value=90)
            zoom = serializers.FloatField(min_value=0, max_value=24)
            kinds = serializers.CharField(required=False, allow_blank=True, max_length=2000)

            def validate(self, values):
                if values["south"] >= values["north"]:
                    raise serializers.ValidationError("The viewport bounds are invalid.")
                return values

        values = validated(Input, request.query_params)
        # The indexed coordinate projection is synced with location on save.
        # Numeric bounds stay rectangular across wide/world views; geography
        # polygon edges follow great circles and cannot represent those views.
        query = accounts.scope_establishments(request.user, Establishment.objects.filter(
            location__isnull=False,
            latitude__gte=values["south"], latitude__lte=values["north"],
        ))
        if values["west"] <= values["east"]:
            query = query.filter(longitude__gte=values["west"], longitude__lte=values["east"])
        else:
            query = query.filter(
                Q(longitude__gte=values["west"]) | Q(longitude__lte=values["east"])
            )

        kind_counts = dict(
            query.order_by().values("kind_id").annotate(total=Count("pk"))
            .values_list("kind_id", "total")
        )
        if "kinds" in values:
            kinds = {kind for kind in values["kinds"].split(",") if kind}
            query = query.filter(kind_id__in=kinds)
            count = sum(total for kind, total in kind_counts.items() if kind in kinds)
        else:
            count = sum(kind_counts.values())

        rows = []
        if values["zoom"] >= POINT_ZOOM and count <= MAX_POINT_RESULTS:
            rows = list(
                query.order_by("id").values(
                    "id",
                    "name",
                    "kind_id",
                    "address",
                    "latitude",
                    "longitude",
                    "province__name",
                    "province__name_local",
                    "district__name",
                    "district__name_local",
                )[: MAX_POINT_RESULTS + 1]
            )
        if count and (values["zoom"] < POINT_ZOOM or count > MAX_POINT_RESULTS or len(rows) > MAX_POINT_RESULTS):
            clusters = map_clusters(query, values)
            return Response({
                "results": [], "clusters": clusters, "kind_counts": kind_counts,
                "count": sum(cluster["count"] for cluster in clusters), "truncated": False,
            })
        details_by_id = linked_map_details(row["id"] for row in rows)
        return Response(
            {
                "results": [
                    map_row(
                        id=row["id"],
                        name=row["name"],
                        kind=row["kind_id"],
                        address=row["address"],
                        latitude=row["latitude"],
                        longitude=row["longitude"],
                        province=row["province__name"],
                        province_local=row["province__name_local"],
                        district=row["district__name"],
                        district_local=row["district__name_local"],
                        details=(details_by_id.get(row["id"]) or {}).get("details"),
                        systems=(details_by_id.get(row["id"]) or {}).get("systems"),
                    )
                    for row in rows
                ],
                "clusters": [],
                "kind_counts": kind_counts,
                "count": len(rows),
                "truncated": False,
            }
        )


class SourceConnection(APIView):
    def get(self, request, pk, source):
        class Input(serializers.Serializer):
            purpose = serializers.ChoiceField(choices=["detail", "evidence"], default="detail")
        options = validated(Input, request.query_params)
        return Response(integrations.source_detail(request.user, pk, source, include_sensitive=False if options["purpose"] == "evidence" else None))

    def post(self, request, pk, source):
        class Input(serializers.Serializer):
            external_id = serializers.CharField(max_length=200)

        values = validated(Input, request.data)
        link = establishments.connect_source(
            request.user, pk, source, values["external_id"]
        )
        return Response(SourceLinkSerializer(link).data)

    def delete(self, request, pk, source):
        establishments.disconnect_source(request.user, pk, source)
        return Response(status=204)


class SourceSearch(APIView):
    def get(self, request, source):
        class Input(serializers.Serializer):
            kind = serializers.CharField(max_length=20)
            search = serializers.CharField(required=False, allow_blank=True, default="")
            page = serializers.IntegerField(min_value=1, default=1)
            page_size = serializers.IntegerField(min_value=1, max_value=100, default=20)
            province = serializers.CharField(required=False, allow_blank=True)
            district = serializers.CharField(required=False, allow_blank=True)
            status = serializers.CharField(required=False, allow_blank=True)
            application_status = serializers.CharField(required=False, allow_blank=True)
            grade = serializers.CharField(required=False, allow_blank=True)
            grade_type = serializers.CharField(required=False, allow_blank=True)

        values = validated(Input, request.query_params)
        filters = {
            key: values.pop(key)
            for key in ("province", "district", "status", "application_status", "grade", "grade_type")
            if values.get(key)
        }
        if filters.get("status") and not filters.get("application_status"):
            filters["application_status"] = filters.pop("status")
        return Response(
            integrations.source_search(
                request.user, source, filters=filters or None, **values
            )
        )


class SourceDocument(APIView):
    """Stream a document held by a source system, with its API key attached.

    Signed links are used by the UI so a new browser tab can open the file without
    holding the integration key; an authenticated request may also pass ``url``.
    """

    permission_classes = [AllowAny]

    def get(self, request, source):
        class Input(serializers.Serializer):
            token = serializers.CharField(required=False, allow_blank=True)
            url = serializers.CharField(required=False, allow_blank=True, max_length=2000)

        values = validated(Input, request.query_params)
        if values.get("token"):
            token_source, url = documents.from_token(values["token"])
            return documents.response(token_source, url)
        documents.require_viewer(request.user)
        integrations.require_unrestricted_registry(request.user)
        if not values.get("url"):
            raise serializers.ValidationError({"url": "A document URL is required."})
        return documents.response(source, values["url"])


class Choices(APIView):
    def get(self, request):
        class Input(serializers.Serializer):
            kind = serializers.CharField(max_length=20, required=False, allow_blank=True)
            checklist_id = serializers.IntegerField(min_value=1, required=False)

        return Response(
            integrations.establishment_choices(
                request.user, **validated(Input, request.query_params)
            )
        )


class EstablishmentsCsv(APIView):
    def get(self, request):
        # The CSV includes Licensing contact details used by deployed forms.
        accounts.require(request.user, "inspections.deploy_checklist")
        integrations.require_unrestricted_registry(request.user)
        response = HttpResponse(
            establishments.establishment_choice_csv(),
            content_type="text/csv; charset=utf-8",
        )
        response["Content-Disposition"] = 'attachment; filename="establishments.csv"'
        return response


class RegistryImport(APIView):
    def post(self, request):
        class Input(serializers.Serializer):
            source = serializers.SlugField(max_length=20)
            external_id = serializers.CharField(max_length=200)
            kind = serializers.SlugField(max_length=20)
        obj = establishments.import_establishment(request.user, **validated(Input, request.data))
        return Response(EstablishmentSerializer(obj).data, status=201)


class RegistryRefresh(APIView):
    def post(self, request, pk):
        return Response(EstablishmentSerializer(establishments.refresh_identity(request.user, pk)).data)


class RegistryOwnership(APIView):
    def post(self, request, pk):
        class Input(serializers.Serializer):
            source = serializers.SlugField(max_length=20, allow_null=True)
        return Response(EstablishmentSerializer(establishments.transfer_ownership(request.user, pk, **validated(Input, request.data))).data)


class RegistryCatalog(APIView):
    def get(self, request):
        accounts.require(request.user, "establishments.view_establishment")
        from apps.establishments.models import EstablishmentType, ExternalSystem
        from apps.integrations import licensing, survey
        from apps.integrations.registry import ADAPTERS
        systems = list(ExternalSystem.objects.filter(is_active=True).values("code", "name", "adapter"))
        for system in systems:
            adapter = ADAPTERS.get(system["adapter"])
            kinds = getattr(adapter, "kinds", None) if adapter is not None else None
            system["kinds"] = sorted(kinds) if isinstance(kinds, dict) else []
            if system["adapter"] == "licensing":
                system["searchable"] = licensing.configured()
            elif system["adapter"] == "survey":
                system["searchable"] = survey.configured()
            else:
                system["searchable"] = system["adapter"] in ADAPTERS
        systems.sort(key=lambda item: (item["code"] != "licensing", item["name"]))
        from apps.accounts.services import allowed_establishment_type_ids, allowed_province_ids
        from apps.core.models import District, Province
        types = EstablishmentType.objects.filter(is_active=True)
        provinces = Province.objects.filter(is_active=True)
        districts = District.objects.filter(is_active=True)
        allowed_types = allowed_establishment_type_ids(request.user)
        if allowed_types is not None:
            types = types.filter(pk__in=allowed_types)
        allowed_provinces = allowed_province_ids(request.user)
        if allowed_provinces is not None:
            provinces = provinces.filter(pk__in=allowed_provinces)
            districts = districts.filter(province_id__in=allowed_provinces)
        return Response({
            "types": list(types.values("code", "name")),
            "systems": systems,
            "provinces": list(provinces.values("id", "name", "name_local")),
            "districts": list(
                districts.values("id", "name", "name_local", "province_id")
            ),
        })


class RegistrySyncStatus(APIView):
    def get(self, request):
        accounts.require(request.user, "establishments.view_establishment")
        from django.conf import settings
        from apps.establishments.models import RegistrySyncCursor
        intervals = []
        if settings.LICENSING_SYNC_ENABLED:
            intervals.append(settings.LICENSING_SYNC_INTERVAL)
        if settings.SURVEY_SYNC_ENABLED:
            intervals.append(settings.SURVEY_SYNC_INTERVAL)
        return Response({"enabled": bool(intervals),
            "interval": min(intervals or [settings.LICENSING_SYNC_INTERVAL]),
            "states": list(RegistrySyncCursor.objects.values("source_id", "kind_id", "next_page", "last_attempt_at", "last_success_at", "last_error", "counts"))})


REGISTRY_SYNC_PERMISSIONS = (
    "view_establishment",
    "view_sourcelink",
    "add_establishment",
    "change_establishment",
    "change_sourcelink",
)


def latest_full_sync(system):
    latest = system.sync_requests.order_by("-requested_at").first()
    if latest is None:
        return None
    had_failures = latest.state == "done" and bool(latest.result.get("failed"))
    return {
        "state": "failed" if had_failures else latest.state,
        "requested_at": latest.requested_at,
        "started_at": latest.started_at,
        "finished_at": latest.finished_at,
        "result": latest.result,
        "error": latest.error or ("Complete sync finished with failures; retry is required." if had_failures else ""),
    }


class RegistrySystems(APIView):
    """Active external systems with connection, sync capability, and sync state."""

    def get(self, request):
        from django.conf import settings
        from apps.establishments.models import ExternalSystem, RegistrySyncCursor, RegistrySyncRequest
        from apps.integrations import licensing, survey
        from apps.integrations.registry import ADAPTERS
        from apps.integrations.models import ProvinceMapping, DistrictMapping

        accounts.require(request.user, "establishments.view_externalsystem")
        can_trigger = all(
            request.user.has_perm(f"establishments.{permission}")
            for permission in REGISTRY_SYNC_PERMISSIONS
        )
        systems = []
        for system in ExternalSystem.objects.filter(is_active=True).order_by("name"):
            adapter = ADAPTERS.get(system.adapter)
            if system.adapter == "licensing":
                configured = licensing.configured()
            elif system.adapter == "survey":
                configured = survey.configured() and adapter is not None
            else:
                # Archive profiles are still delivered through Licensing.
                configured = adapter is not None or (
                    system.adapter == "archive" and licensing.configured()
                )
            syncable = bool(configured and adapter is not None and hasattr(adapter, "list_page"))
            states = list(
                RegistrySyncCursor.objects.filter(source=system).values(
                    "kind_id",
                    "next_page",
                    "last_attempt_at",
                    "last_success_at",
                    "last_error",
                    "counts",
                    "source_total",
                    "source_total_at",
                )
            )
            expected_kinds = getattr(adapter, "kinds", {}) if adapter else {}
            reported = {state["kind_id"]: state["source_total"] for state in states}
            source_total = (
                sum(reported[kind] for kind in expected_kinds)
                if expected_kinds and all(reported.get(kind) is not None for kind in expected_kinds)
                else None
            )
            systems.append({
                "code": system.code,
                "name": system.name,
                "adapter": system.adapter,
                "configured": configured,
                "syncable": syncable,
                "can_sync": syncable and can_trigger,
                "states": states,
                "full_sync": latest_full_sync(system),
                "linked_count": SourceLink.objects.filter(source=system.code).count(),
                "source_total": source_total,
                "location_review": {
                    "provinces": ProvinceMapping.objects.filter(source=system, province__isnull=True).count(),
                    "districts": DistrictMapping.objects.filter(source=system, district__isnull=True).count(),
                },
            })
        intervals = []
        if settings.LICENSING_SYNC_ENABLED:
            intervals.append(settings.LICENSING_SYNC_INTERVAL)
        if settings.SURVEY_SYNC_ENABLED:
            intervals.append(settings.SURVEY_SYNC_INTERVAL)
        return Response({
            "enabled": bool(intervals),
            "interval": min(intervals or [settings.LICENSING_SYNC_INTERVAL]),
            "systems": systems,
        })


class RegistrySystemSync(APIView):
    """Run one bounded sync batch for a directly supported external system."""
    def post(self, request, code):
        integrations.require_unrestricted_registry(request.user)
        from django.conf import settings
        from apps.establishments.models import ExternalSystem
        from apps.integrations import licensing, survey
        from apps.integrations.registry import adapter_for
        from apps.integrations.registry_sync import sync_batch

        system = ExternalSystem.objects.filter(pk=code, is_active=True).first()
        if system is None:
            raise serializers.ValidationError({"source": "Unknown or inactive external system."})
        if system.adapter == "licensing" and not licensing.configured():
            raise serializers.ValidationError({"source": "The Licensing connection is not configured."})
        if system.adapter == "survey" and not survey.configured():
            raise serializers.ValidationError({"source": "The Survey connection is not configured."})
        adapter = adapter_for(code)
        if adapter is None or not hasattr(adapter, "list_page"):
            raise serializers.ValidationError({"source": "This external system does not support direct sync."})
        try:
            page_size = min(100, max(1, int(request.data.get("page_size", settings.LICENSING_SYNC_PAGE_SIZE))))
        except (TypeError, ValueError):
            raise serializers.ValidationError({"page_size": "Enter a whole number."})
        result = sync_batch(request.user, code, page_size)
        return Response(result, status=202 if result.get("busy") else 200)


class RegistrySystemFullSync(APIView):
    """Queue one complete pass; the registry worker executes it in the background."""

    def post(self, request, code):
        integrations.require_unrestricted_registry(request.user)
        from django.db import IntegrityError, transaction
        from apps.establishments.models import ExternalSystem, RegistrySyncRequest
        from apps.integrations import licensing, survey
        from apps.integrations.registry import adapter_for

        system = ExternalSystem.objects.filter(pk=code, is_active=True).first()
        if system is None:
            raise serializers.ValidationError({"source": "Unknown or inactive external system."})
        if system.adapter == "licensing" and not licensing.configured():
            raise serializers.ValidationError({"source": "The Licensing connection is not configured."})
        if system.adapter == "survey" and not survey.configured():
            raise serializers.ValidationError({"source": "The Survey connection is not configured."})
        adapter = adapter_for(code)
        if adapter is None or not hasattr(adapter, "list_page"):
            raise serializers.ValidationError({"source": "This external system does not support direct sync."})
        for permission in REGISTRY_SYNC_PERMISSIONS:
            accounts.require(request.user, f"establishments.{permission}")
        active = RegistrySyncRequest.objects.filter(
            source=system, state__in=["pending", "running"]
        ).first()
        queued = False
        if active is None:
            try:
                with transaction.atomic():
                    active = RegistrySyncRequest.objects.create(
                        source=system, requested_by=request.user
                    )
                    queued = True
            except IntegrityError:
                active = RegistrySyncRequest.objects.filter(
                    source=system, state__in=["pending", "running"]
                ).first()
        if active is None:
            raise serializers.ValidationError("The complete sync request could not be queued.")
        return Response(
            {"state": active.state, "requested_at": active.requested_at, "queued": queued},
            status=202 if queued else 200,
        )


class NearbyEstablishments(APIView):
    def get(self, request):
        import math
        from django.contrib.gis.db.models.functions import Distance
        from django.contrib.gis.geos import Point
        from django.contrib.gis.measure import D

        accounts.require(request.user, "establishments.view_establishment")
        class Input(serializers.Serializer):
            latitude = serializers.FloatField(min_value=-90, max_value=90)
            longitude = serializers.FloatField(min_value=-180, max_value=180)
        center = validated(Input, request.query_params)
        if not all(math.isfinite(value) for value in center.values()):
            raise serializers.ValidationError("Invalid coordinates.")
        point = Point(center["longitude"], center["latitude"], srid=4326)
        candidates = accounts.scope_establishments(request.user, Establishment.objects.filter(
            location__dwithin=(point, D(km=1))
        )).annotate(distance=Distance("location", point)).order_by("distance", "pk")
        candidate_ids = list(candidates.values_list("pk", flat=True))
        details_by_id = linked_map_details(candidate_ids)
        rows = []
        for obj in candidates.select_related("province", "district").only(
            "id",
            "name",
            "kind_id",
            "address",
            "location",
            "province__name",
            "province__name_local",
            "district__name",
            "district__name_local",
        ).iterator(chunk_size=500):
            map_data = details_by_id.get(obj.pk) or {}
            details = map_data.get("details") or {}
            row = map_row(
                id=obj.pk,
                name=obj.name,
                kind=obj.kind_id,
                address=obj.address,
                latitude=obj.location.y,
                longitude=obj.location.x,
                province=obj.province.name if obj.province else details.get("province"),
                province_local=obj.province.name_local if obj.province else "",
                district=obj.district.name if obj.district else details.get("district"),
                district_local=obj.district.name_local if obj.district else "",
                details=details,
                systems=map_data.get("systems"),
            )
            row["distance_km"] = round(obj.distance.km, 3)
            rows.append(row)
        return Response({"results": rows[:100], "count": len(rows), "radius_km": 1})
