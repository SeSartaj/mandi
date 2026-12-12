from datetime import datetime, time, timedelta

from apps.establishments import services as establishments
from apps.integrations import collection
from django.contrib.auth import get_user_model
from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from django.db.models.functions import Coalesce, Cast
from django.db.models import CharField
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView


class DashboardSummary(APIView):
    def get(self, request):
        establishment_counts = dict(
            establishments.list_establishments(request.user, {})
            .order_by()
            .values("kind_id")
            .annotate(total=Count("pk"))
            .values_list("kind_id", "total")
        )

        now = timezone.localtime()
        today = timezone.localdate()
        local_tz = timezone.get_current_timezone()

        def start_of_day(day):
            return timezone.make_aware(datetime.combine(day, time.min), local_tz)

        tomorrow_start = start_of_day(today + timedelta(days=1))
        today_start = start_of_day(today)
        week_start = start_of_day(today - timedelta(days=today.weekday()))
        month_start = start_of_day(today.replace(day=1))
        series_start = today - timedelta(days=29)
        inspection_start = now - timedelta(days=90)

        # Submission metrics need their own permission; roles that only browse
        # establishments or manage employees still get the rest of the overview.
        can_view_submissions = request.user.has_perm(
            "integrations.view_collectionsubmission"
        )
        submissions = (
            collection.submissions(request.user) if can_view_submissions else None
        )
        if submissions is None:
            submission_totals = {"total": 0, "today": 0, "this_week": 0, "this_month": 0}
            daily_counts = {}
            inspected_counts = {}
            approved_counts = {}
        else:
            submission_totals = submissions.aggregate(
                total=Count("pk"),
                today=Count(
                    "pk",
                    filter=Q(submitted_at__gte=today_start, submitted_at__lt=tomorrow_start),
                ),
                this_week=Count(
                    "pk", filter=Q(submitted_at__gte=week_start, submitted_at__lt=tomorrow_start)
                ),
                this_month=Count(
                    "pk", filter=Q(submitted_at__gte=month_start, submitted_at__lt=tomorrow_start)
                ),
            )
            daily_counts = {
                item["day"]: item["count"]
                for item in submissions.filter(
                    submitted_at__gte=start_of_day(series_start),
                    submitted_at__lt=tomorrow_start,
                )
                .order_by()
                .annotate(day=TruncDate("submitted_at", tzinfo=local_tz))
                .values("day")
                .annotate(count=Count("pk"))
            }
            inspected_submissions = submissions.filter(
                establishment__isnull=False,
                submitted_at__gte=inspection_start,
            ).exclude(review_status="rejected")
            inspected_counts = dict(
                inspected_submissions.order_by()
                .values("establishment__kind_id")
                .annotate(inspected=Count("establishment_id", distinct=True))
                .values_list("establishment__kind_id", "inspected")
            )
            approved_counts = dict(
                inspected_submissions.filter(review_status="approved")
                .order_by()
                .values("establishment__kind_id")
                .annotate(total=Count("establishment_id", distinct=True))
                .values_list("establishment__kind_id", "total")
            )

        submission_series = [
            {
                "date": (series_start + timedelta(days=offset)).isoformat(),
                "count": daily_counts.get(series_start + timedelta(days=offset), 0),
            }
            for offset in range(30)
        ]

        types = establishments.list_establishment_types(request.user)
        employee_count = None
        if request.user.has_perm("accounts.view_user"):
            from apps.accounts.services import scope_employees

            employee_count = scope_employees(
                request.user, get_user_model().objects.all()
            ).count()

        return Response(
            {
                "establishment_count": sum(establishment_counts.values()),
                "employee_count": employee_count,
                "submission_count": submission_totals["total"],
                "submissions_today": submission_totals["today"],
                "submissions_this_week": submission_totals["this_week"],
                "submissions_this_month": submission_totals["this_month"],
                "submission_series": submission_series,
                "coverage_days": 90,
                "establishment_types": [
                    {
                        "code": item.code,
                        "name": item.name,
                        "total": establishment_counts.get(item.code, 0),
                        "inspected": inspected_counts.get(item.code, 0),
                        "approved": approved_counts.get(item.code, 0),
                    }
                    for item in types
                ],
            }
        )


class DashboardEmployeeActivity(APIView):
    def get(self, request):
        from apps.accounts.services import require, scope_checklists, scope_employees
        from apps.integrations.models import CollectorGrant

        require(request.user, "accounts.view_user")
        users = list(
            scope_employees(
                request.user, get_user_model().objects.order_by("display_name", "username")
            )
        )
        if not request.user.has_perm("integrations.view_collectionsubmission"):
            # Counting submissions needs its own permission; show an empty list
            # instead of failing the whole overview for employee-only roles.
            return Response([])
        grants = scope_checklists(
            request.user,
            CollectorGrant.objects.all(),
            "deployment__checklist_id",
        ).values_list("deployment_id", "remote_id", "user_id")
        grant_owners = {
            (deployment_id, remote_id): user_id for deployment_id, remote_id, user_id in grants
        }
        employee_submission_counts = {user.pk: 0 for user in users}
        activity = (
            collection.submissions(request.user).order_by()
            .annotate(submitter=Coalesce(KeyTextTransform("submitterId", KeyTransform("__system", "data")), KeyTextTransform("_submitted_by", "data")))
            .values("deployment_id", "submitter")
            .annotate(total=Count("pk"))
        )
        for item in activity:
            submitted_by = item["submitter"]
            if submitted_by is None:
                continue
            owner_id = grant_owners.get((item["deployment_id"], str(submitted_by)))
            if owner_id in employee_submission_counts:
                employee_submission_counts[owner_id] += item["total"]
        return Response(
            [
                {
                    "id": user.pk,
                    "name": user.display_name or user.username,
                    "username": user.username,
                    "position": user.position,
                    "submission_count": employee_submission_counts[user.pk],
                }
                for user in users
            ]
        )
