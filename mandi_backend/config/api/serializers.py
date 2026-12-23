"""API input validation and response shapes; domain rules live in services."""

from apps.core.models import District, Province
from apps.establishments.models import Establishment, EstablishmentType, SourceLink
from apps.inspections.models import Checklist
from apps.integrations.models import CollectionSubmission
from apps.integrations.addresses import address_text
from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework import serializers


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = get_user_model()
        fields = ("id", "username", "email", "display_name", "position", "is_active", "is_staff", "groups", "restrict_checklist_access", "allowed_checklists", "is_superuser", "restrict_province_access", "restrict_establishment_type_access", "allowed_provinces", "allowed_establishment_types")


class EmployeeDetailSerializer(UserSerializer):
    groups_info = serializers.SerializerMethodField()
    allowed_checklists_info = serializers.SerializerMethodField()
    has_collection_access = serializers.SerializerMethodField()

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + (
            "date_joined",
            "last_login",
            "groups_info",
            "allowed_checklists_info",
            "has_collection_access",
        )

    def get_has_collection_access(self, obj):
        from apps.integrations.models import CollectorCredential, CollectorGrant

        return (
            CollectorCredential.objects.filter(user=obj, active=True).exists()
            or CollectorGrant.objects.filter(user=obj, active=True).exists()
        )

    def get_groups_info(self, obj):
        return [
            {
                "id": group.pk,
                "name": group.name,
                "permissions": sorted(
                    f"{permission.content_type.app_label}.{permission.codename}"
                    for permission in group.permissions.all()
                ),
            }
            for group in obj.groups.all().order_by("name")
        ]

    def get_allowed_checklists_info(self, obj):
        return [
            {"id": checklist.pk, "code": checklist.code, "name": checklist.name}
            for checklist in obj.allowed_checklists.all().order_by("name")
        ]


class EmployeeInput(serializers.Serializer):
    email = serializers.EmailField(max_length=150)
    display_name = serializers.CharField(max_length=200)
    position = serializers.CharField(max_length=200, allow_blank=True, default="")
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    group_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list
    )
    restrict_checklist_access = serializers.BooleanField(required=False)
    checklist_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list
    )
    restrict_province_access = serializers.BooleanField(required=False)
    restrict_establishment_type_access = serializers.BooleanField(required=False)
    province_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list
    )
    establishment_type_ids = serializers.ListField(
        child=serializers.SlugField(), required=False, default=list
    )


class LoginInput(serializers.Serializer):
    email = serializers.EmailField(max_length=150)
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    otp = serializers.CharField(required=False, allow_blank=True, max_length=100)
    device = serializers.CharField(required=False, allow_blank=True, max_length=200)


class EstablishmentTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = EstablishmentType
        fields = ("code", "name", "is_active")


class SourceLinkSerializer(serializers.ModelSerializer):
    class Meta:
        model = SourceLink
        fields = (
            "id",
            "source",
            "external_id",
            "details",
            "linked_by",
            "linked_at",
            "is_primary",
            "last_synced_at",
        )


class ProvinceField(serializers.PrimaryKeyRelatedField):
    def __init__(self, **kwargs):
        kwargs.setdefault("queryset", Province.objects.all())
        kwargs.setdefault("allow_null", True)
        kwargs.setdefault("required", False)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if data in (None, ""):
            return None
        if isinstance(data, str) and not data.isdigit():
            from apps.establishments.services import _location_value

            return _location_value(data)
        return super().to_internal_value(data)


class DistrictField(serializers.PrimaryKeyRelatedField):
    def __init__(self, **kwargs):
        kwargs.setdefault("queryset", District.objects.all())
        kwargs.setdefault("allow_null", True)
        kwargs.setdefault("required", False)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if data in (None, ""):
            return None
        if isinstance(data, str) and not data.isdigit():
            return District.objects.filter(name__iexact=data).first()
        return super().to_internal_value(data)


class EstablishmentSerializer(serializers.ModelSerializer):
    inspection_count = serializers.IntegerField(read_only=True)
    last_inspection_at = serializers.DateTimeField(read_only=True, allow_null=True)
    province = ProvinceField()
    district = DistrictField()
    province_name = serializers.CharField(source="province.name", read_only=True)
    province_name_local = serializers.CharField(source="province.name_local", read_only=True)
    district_name = serializers.CharField(source="district.name", read_only=True)
    district_name_local = serializers.CharField(source="district.name_local", read_only=True)
    source_links = SourceLinkSerializer(many=True, read_only=True)
    primary_source = serializers.ReadOnlyField()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # List/detail queries prefetch these links. Display source names while
        # mappings await review, without assigning source IDs to catalog fields.
        primary = next((link for link in instance.source_links.all() if link.is_primary), None)
        details = primary.details if primary and isinstance(primary.details, dict) else {}
        source_names = {}
        for field in ("province", "district"):
            value = details.get(field)
            native = address_text(value)
            if isinstance(value, dict):
                english = address_text(value.get("name_en")) or address_text(value.get("name")) or native
                local = address_text(value.get("name_fa")) or address_text(value.get("name_ps")) or native
            else:
                english = local = native
            source_names[field] = (english, local)

        for field in ("province", "district"):
            if getattr(instance, f"{field}_id") is not None:
                continue
            english, local = source_names[field]
            if field == "district" and instance.province_id:
                # A pending source province can disagree with a retained catalog
                # province. Do not display a district from that other province.
                source_province = {name.casefold() for name in source_names["province"] if name}
                catalog_province = {name.casefold() for name in (instance.province.name, instance.province.name_local) if name}
                if not source_province.intersection(catalog_province):
                    english = local = ""
            data[f"{field}_name"] = english
            data[f"{field}_name_local"] = local
        return data

    class Meta:
        model = Establishment
        fields = (
            "id",
            "name",
            "kind",
            "province",
            "province_name",
            "province_name_local",
            "district",
            "district_name",
            "district_name_local",
            "address",
            "latitude",
            "longitude",
            "source_links",
            "primary_source",
            "inspection_count",
            "last_inspection_at",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")


class ChecklistSerializer(serializers.ModelSerializer):
    submission_count = serializers.SerializerMethodField()
    collection = serializers.SerializerMethodField()

    class Meta:
        model = Checklist
        fields = "__all__"

    def get_collection(self, obj):
        from apps.integrations.collection import deployment_url

        deployment = obj.deployments.filter(provider=settings.COLLECTION_PROVIDER).first()
        if not deployment:
            return {
                "provider": settings.COLLECTION_PROVIDER,
                "project_id": None,
                "form_id": "",
                "status": "not_deployed",
                "error": "",
                "deployed_at": None,
                "url": None,
            }
        return {
            "provider": deployment.provider,
            "project_id": int(deployment.project_id),
            "form_id": deployment.form_id,
            "status": deployment.status,
            "error": deployment.error,
            "deployed_at": deployment.deployed_at,
            "url": deployment_url(deployment),
        }

    def get_submission_count(self, obj):
        count = getattr(obj, "submission_count", None)
        if count is not None:
            return count
        return CollectionSubmission.objects.filter(deployment__checklist=obj).count()


class Filters(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True)
    search_fields = serializers.CharField(required=False, allow_blank=True)
    kind = serializers.CharField(required=False, allow_blank=True)
    province = serializers.CharField(required=False, allow_blank=True)
    district = serializers.CharField(required=False, allow_blank=True)
    source = serializers.ChoiceField(
        choices=["licensing", "survey", "archive", "none"], required=False
    )
    is_official = serializers.ChoiceField(choices=["true", "false"], required=False)
    establishment_kind = serializers.CharField(max_length=20, required=False)
    establishment_id = serializers.UUIDField(required=False)
    checklist_id = serializers.IntegerField(min_value=1, required=False)
    inspector_id = serializers.IntegerField(min_value=1, required=False)
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)
    approved = serializers.ChoiceField(choices=["true", "false"], required=False)

    def validate(self, data):
        if (
            data.get("date_from")
            and data.get("date_to")
            and data["date_from"] > data["date_to"]
        ):
            raise serializers.ValidationError("Start date must be before end date.")
        return data

    def validate_search_fields(self, value):
        allowed = {
            "name",
            "owner",
            "owner_phone",
            "address",
            "province",
            "district",
            "license_number",
        }
        fields = list(dict.fromkeys(part.strip() for part in value.split(",") if part.strip()))
        if not fields:
            return ["name"]
        unknown = sorted(set(fields) - allowed)
        if unknown:
            raise serializers.ValidationError(
                f"Unsupported establishment search field: {', '.join(unknown)}."
            )
        return fields


class SubmissionFilters(serializers.Serializer):
    review_status = serializers.ChoiceField(choices=CollectionSubmission.ReviewStatus.choices, required=False)
    search = serializers.CharField(required=False, allow_blank=True)
    establishment_id = serializers.UUIDField(required=False)
    establishment_kind = serializers.CharField(max_length=20, required=False)
    checklist_id = serializers.IntegerField(min_value=1, required=False)
    submitter = serializers.RegexField(r"^[^:]+:[^:]+:[^:]+$", required=False, max_length=352)
    ordering = serializers.ChoiceField(choices=("duration", "-duration", "score", "-score"), required=False)
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)

    def validate(self, data):
        if (
            data.get("date_from")
            and data.get("date_to")
            and data["date_from"] > data["date_to"]
        ):
            raise serializers.ValidationError(
                {"date_to": "The end date must be on or after the start date."}
            )
        return data


class EmployeeUpdate(serializers.Serializer):
    email = serializers.EmailField(max_length=150, required=False)
    display_name = serializers.CharField(max_length=200, required=False)
    position = serializers.CharField(max_length=200, allow_blank=True, required=False)
    password = serializers.CharField(write_only=True, trim_whitespace=False, required=False)
    is_active = serializers.BooleanField(required=False)
    group_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False)
    restrict_checklist_access = serializers.BooleanField(required=False)
    checklist_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False)
    restrict_province_access = serializers.BooleanField(required=False)
    restrict_establishment_type_access = serializers.BooleanField(required=False)
    province_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False)
    establishment_type_ids = serializers.ListField(child=serializers.SlugField(), required=False)
    # Accepted for older clients; normal scope changes no longer revoke access.
    revoke_collection_access = serializers.BooleanField(required=False, default=False)
