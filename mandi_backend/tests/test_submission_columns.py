from io import BytesIO
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from openpyxl import Workbook

from apps.establishments.models import Establishment, EstablishmentType
from apps.inspections.models import Checklist
from apps.integrations.models import CollectionSubmission, FormDeployment, FormVersion
from apps.integrations.submissions import form_schema, submission_answers
from config.api.collection import CollectionSubmissionSerializer


class SubmissionColumnsTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(
            username="admin", password="TestPassword-2026!", email="admin@example.test"
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.establishment = Establishment.objects.create(
            name="Pharmacy", kind=EstablishmentType.objects.get(pk="pharmacy")
        )
        self.checklist = Checklist.objects.create(code="q", name="Questions")
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="mandi_q",
            status="deployed",
            schema={
                "labels": {
                    "q1": "Clean?",
                    "q2": "Notes",
                    "deviceid": "Device ID",
                    "Actions@odata.navigationLink": "Actions",
                    "Inspectors@odata.navigationLink": "Inspectors",
                },
                "label_translations": {"q1": {"ps": "پاک دی؟", "en": "Clean?"}},
                "types": {"q1": "select_one yesno", "q2": "text"},
                "paths": {"q1": "sec/q1", "q2": "sec/q2"},
                "groups": {"sec": "Section"},
                "order": ["q1", "q2", "deviceid", "Actions@odata.navigationLink", "Inspectors@odata.navigationLink"],
                "choices": {"q1": {"yes": "Yes", "no": "No"}},
                "choice_translations": {
                    "q1": {"yes": {"ps": "هو", "en": "Yes"}, "no": {"ps": "نه", "en": "No"}}
                },
            },
        )
        for index, (q1, q2) in enumerate([("yes", "clean shop"), ("no", "dusty")]):
            CollectionSubmission.objects.create(
                deployment=self.deployment,
                submission_id=f"s{index}",
                establishment=self.establishment,
                data={"q1": q1, "q2": q2},
            )

    def tearDown(self):
        if self.checklist.xlsform:
            self.checklist.xlsform.delete(save=False)

    def test_questions_endpoint_returns_form_columns(self):
        response = self.client.get(f"/api/v1/checklists/{self.checklist.pk}/questions/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["name"] for item in response.data], ["q1", "q2"])
        self.assertEqual(response.data[0]["group"], "Section")
        self.assertEqual(response.data[0]["label_translations"]["ps"], "پاک دی؟")
        yes = next(choice for choice in response.data[0]["choices"] if choice["value"] == "yes")
        self.assertEqual(yes["translations"]["ps"], "هو")

    def test_form_schema_preserves_question_group_and_choice_translations(self):
        schema = form_schema(
            {
                "content": {
                    "survey": [
                        {
                            "name": "section",
                            "type": "begin_group",
                            "label": "Section",
                            "label::Pashto (ps)": "برخه",
                        },
                        {
                            "name": "q1",
                            "type": "select_one yesno",
                            "select_from_list_name": "yesno",
                            "label": "Clean?",
                            "label::Dari (fa)": "پاک؟",
                            "label::Pashto (ps)": "پاک دی؟",
                        },
                    ],
                    "choices": [
                        {
                            "list_name": "yesno",
                            "name": "yes",
                            "label": "Yes",
                            "label::Pashto (ps)": "هو",
                        }
                    ],
                }
            }
        )
        self.assertEqual(schema["label_translations"]["q1"], {"fa": "پاک؟", "ps": "پاک دی؟"})
        self.assertEqual(schema["group_translations"]["section"]["ps"], "برخه")
        self.assertEqual(schema["choice_translations"]["q1"]["yes"]["ps"], "هو")

    def test_questions_recover_translations_for_legacy_deployments(self):
        workbook = Workbook()
        survey = workbook.active
        survey.title = "survey"
        survey.append(["type", "name", "label", "label::Pashto (ps)"])
        survey.append(["select_one yesno", "q1", "Clean?", "پاک دی؟"])
        choices = workbook.create_sheet("choices")
        choices.append(["list_name", "name", "label", "label::Pashto (ps)"])
        choices.append(["yesno", "yes", "Yes", "هو"])
        content = BytesIO()
        workbook.save(content)
        workbook.close()
        self.checklist.xlsform.save(
            "translated.xlsx",
            SimpleUploadedFile("translated.xlsx", content.getvalue()),
            save=True,
        )

        response = self.client.get(f"/api/v1/checklists/{self.checklist.pk}/questions/")

        self.assertEqual(response.data[0]["label_translations"]["ps"], "پاک دی؟")
        yes = next(choice for choice in response.data[0]["choices"] if choice["value"] == "yes")
        self.assertEqual(yes["translations"]["ps"], "هو")

    def test_answer_metadata_fields_are_not_returned_as_answers(self):
        answers = submission_answers(
            {
                "q1": "yes",
                "deviceid": "device-123",
                "Actions@odata.navigationLink": "actions-url",
                "Inspectors@odata.navigationLink": "inspectors-url",
            },
            self.deployment.schema,
        )
        self.assertEqual([answer["name"] for answer in answers], ["q1"])

    def test_submission_detail_returns_translated_answers_and_metadata(self):
        submission = CollectionSubmission.objects.get(submission_id="s0")
        submission.data["inspection_date"] = "2026-12-14"
        submission.save(update_fields=["data"])

        response = self.client.get(f"/api/v1/collection-submissions/{submission.pk}/")

        self.assertEqual(response.status_code, 200)
        answers = {answer["name"]: answer for answer in response.data["answers"]}
        self.assertEqual(answers["q1"]["label_translations"]["ps"], "پاک دی؟")
        self.assertEqual(answers["q1"]["display_translations"]["ps"], "هو")
        self.assertEqual(answers["inspection_date"]["label_translations"]["ps"], "د تفتیش نېټه")
        self.assertEqual(answers["inspection_date"]["display"], "2026-12-14")

    def test_submission_detail_keeps_findings_and_their_photos_separate(self):
        self.deployment.schema["choices"]["finding_category"] = {"overpricing": "گران‌فروشی ادویه"}
        self.deployment.schema["choice_translations"]["finding_category"] = {
            "overpricing": {"ps": "د درملو ګران پلور"}
        }
        self.deployment.save(update_fields=["schema"])
        submission = CollectionSubmission.objects.get(submission_id="s0")
        submission.data.update({
            "has_inspection_findings": "yes",
            "inspection_findings": [
                {"finding_category": "overpricing", "finding_note": "First price observed",
                 "finding_has_evidence": "yes", "finding_photo": "first.jpg"},
                {"finding_category": "overpricing", "finding_note": "Second price observed",
                 "finding_has_evidence": "yes", "finding_photo": "second.jpg"},
                {"finding_category": "overpricing", "finding_note": "No invoice shown",
                 "finding_has_evidence": "no"},
            ],
            "_attachments": [{"filename": "second.jpg"}, {"filename": "first.jpg"}],
        })
        submission.save(update_fields=["data"])

        response = self.client.get(f"/api/v1/collection-submissions/{submission.pk}/")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["findings_reported"])
        findings = response.data["findings"]
        self.assertEqual(len(findings), 3)
        self.assertEqual(findings[0]["label_translations"]["ps"], "د درملو ګران پلور")
        self.assertEqual(findings[0]["media"][0]["filename"], "first.jpg")
        self.assertIn("/attachments/1/", findings[0]["media"][0]["url"])
        self.assertEqual(findings[1]["note"], "Second price observed")
        self.assertIn("/attachments/0/", findings[1]["media"][0]["url"])
        self.assertFalse(findings[2]["has_evidence"])
        self.assertEqual(findings[2]["media"], [])
        self.assertNotIn("inspection_findings", {item["name"] for item in response.data["answers"]})

    def test_submission_recovers_translations_from_its_published_version(self):
        workbook = Workbook()
        survey = workbook.active
        survey.title = "survey"
        survey.append(["type", "name", "label", "label::Pashto (ps)"])
        survey.append(["begin_group", "old_section", "Previous section", "پخوانۍ برخه"])
        survey.append(["select_one old_choices", "q1", "Previous question", "پخوانۍ پوښتنه؟"])
        survey.append(["end_group", "", "", ""])
        choices = workbook.create_sheet("choices")
        choices.append(["list_name", "name", "label", "label::Pashto (ps)"])
        choices.append(["old_choices", "yes", "Previous choice", "پخوانی انتخاب"])
        content = BytesIO()
        workbook.save(content)
        workbook.close()
        version = FormVersion.objects.create(
            deployment=self.deployment,
            version="old",
            schema={"labels": {"q1": "Previous question"}},
            xlsform=SimpleUploadedFile("old.xlsx", content.getvalue()),
        )
        self.addCleanup(version.xlsform.delete, save=False)
        submission = CollectionSubmission.objects.create(
            deployment=self.deployment,
            form_version="old",
            submission_id="archived-language",
            data={"old_section": {"q1": "yes"}},
        )

        answer = CollectionSubmissionSerializer(submission).data["answers"][0]

        self.assertEqual(answer["label_translations"]["ps"], "پخوانۍ پوښتنه؟")
        self.assertEqual(answer["display_translations"]["ps"], "پخوانی انتخاب")
        self.assertEqual(answer["group_translations"]["ps"], "پخوانۍ برخه")

    def test_submission_location_answer_preserves_geojson_accuracy(self):
        self.deployment.schema["labels"]["inspection_location"] = "Inspection location"
        self.deployment.schema["types"]["inspection_location"] = "background-geopoint"
        self.deployment.save(update_fields=["schema"])
        submission = CollectionSubmission.objects.create(
            deployment=self.deployment,
            submission_id="with-location-accuracy",
            data={
                "inspection_location": {
                    "type": "Point",
                    "properties": {"accuracy": 6.644},
                    "coordinates": [69.1744479, 34.5195238, 1781.7],
                }
            },
        )

        answer = next(
            item
            for item in CollectionSubmissionSerializer(submission).data["answers"]
            if item["name"] == "inspection_location"
        )

        self.assertEqual(answer["value"], [34.5195238, 69.1744479])
        self.assertEqual(answer["accuracy"], 6.644)

    def test_submission_submitter_display_and_filter(self):
        submissions = list(CollectionSubmission.objects.order_by("pk"))
        submissions[0].data = {"__system": {"submitterId": 123, "submitterName": "Inspector"}, "_submitted_by": "456"}
        submissions[0].save()
        submissions[1].data = {"_submitted_by": "456"}
        submissions[1].save()
        response = self.client.get("/api/v1/submissions/", {"submitter": "odk:1:123"})
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["submitted_by"], "Inspector")
        self.assertEqual(self.client.get("/api/v1/submissions/", {"submitter": "odk:1:456"}).data["count"], 1)
        self.assertEqual(self.client.get("/api/v1/submissions/", {"submitter": "odk:2:123"}).data["count"], 0)
        self.assertEqual(self.client.get("/api/v1/submissions/", {"submitter": "bad"}).status_code, 400)
        users = self.client.get("/api/v1/submissions/users/")
        self.assertIn({"id": "odk:1:123", "name": "Inspector"}, users.data["submitters"])

    def test_submitter_choices_respect_checklist_access(self):
        item = CollectionSubmission.objects.filter(deployment=self.deployment).first()
        item.data = {"__system": {"submitterId": "123", "submitterName": "Inspector"}}
        item.save()
        user = get_user_model().objects.create_user(username="scoped", restrict_checklist_access=True)
        user.user_permissions.add(
            Permission.objects.get(content_type__app_label="establishments", codename="view_establishment"),
            Permission.objects.get(
                content_type__app_label="integrations", codename="view_collectionsubmission"
            ),
        )
        self.client.force_authenticate(user)
        self.assertEqual(self.client.get("/api/v1/submissions/users/").data["submitters"], [])
        self.assertEqual(self.client.get("/api/v1/submissions/", {"submitter": "odk:1:123"}).data["count"], 0)
        user.allowed_checklists.add(self.checklist)
        self.assertEqual(self.client.get("/api/v1/submissions/", {"submitter": "odk:1:123"}).data["count"], 1)
        self.assertIn({"id": "odk:1:123", "name": "Inspector"}, self.client.get("/api/v1/submissions/users/").data["submitters"])

    def test_answer_column_filter_matches_values_and_choice_labels(self):
        response = self.client.get(
            "/api/v1/submissions/",
            {"checklist_id": self.checklist.pk, "answer.q1": "Yes"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["submission_id"], "s0")

        response = self.client.get(
            "/api/v1/submissions/",
            {"checklist_id": self.checklist.pk, "answer.q2": "dust"},
        )
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["submission_id"], "s1")

    def test_submissions_sort_computed_values_before_pagination(self):
        items = list(CollectionSubmission.objects.order_by("pk"))
        items[0].data = {"start": "2026-01-01T10:00:00Z", "end": "2026-01-01T10:10:00Z", "result_pct": "80"}
        items[0].save()
        items[1].data = {"visit": {"start": "2026-01-01T10:00:00Z", "end": "2026-01-01T10:02:00Z", "result_pct": "25"}}
        items[1].save()
        CollectionSubmission.objects.create(deployment=self.deployment, submission_id="missing", establishment=self.establishment, data={})
        for field in ("duration", "score"):
            with self.subTest(field=field):
                ascending = self.client.get("/api/v1/submissions/", {"ordering": field})
                descending = self.client.get("/api/v1/submissions/", {"ordering": f"-{field}"})
                self.assertEqual([row["submission_id"] for row in ascending.data["results"]], ["s1", "s0", "missing"])
                self.assertEqual([row["submission_id"] for row in descending.data["results"]], ["s0", "s1", "missing"])
                page = self.client.get("/api/v1/submissions/", {"ordering": field, "page": 2, "page_size": 1})
                self.assertEqual(page.data["results"][0]["submission_id"], "s0")
                filtered = self.client.get("/api/v1/submissions/", {"ordering": field, "answer.result_pct": "80"})
                self.assertEqual([row["submission_id"] for row in filtered.data["results"]], ["s0"])
        self.assertEqual(self.client.get("/api/v1/submissions/", {"ordering": "invalid"}).status_code, 400)

    def test_computed_sort_respects_checklist_access(self):
        other_checklist = Checklist.objects.create(code="hidden", name="Hidden")
        other_deployment = FormDeployment.objects.create(checklist=other_checklist, provider="odk", project_id="1", form_id="hidden")
        CollectionSubmission.objects.create(deployment=other_deployment, submission_id="hidden", data={"result_pct": "100"})
        user = get_user_model().objects.create_user(username="sort-scoped", restrict_checklist_access=True)
        user.user_permissions.add(
            Permission.objects.get(content_type__app_label="establishments", codename="view_establishment"),
            Permission.objects.get(
                content_type__app_label="integrations", codename="view_collectionsubmission"
            ),
        )
        user.allowed_checklists.add(self.checklist)
        self.client.force_authenticate(user)
        response = self.client.get("/api/v1/submissions/", {"ordering": "-score"})
        self.assertEqual(response.data["count"], 2)
        self.assertNotIn("hidden", [row["submission_id"] for row in response.data["results"]])

    def test_establishment_choices_can_be_scoped_to_a_checklist(self):
        response = self.client.get(
            "/api/v1/integrations/establishment-choices/",
            {"checklist_id": self.checklist.pk},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["name"] for item in response.data], [str(self.establishment.pk)])
        unfiltered = self.client.get("/api/v1/integrations/establishment-choices/")
        self.assertEqual(unfiltered.status_code, 200)
        self.assertIn(str(self.establishment.pk), [item["name"] for item in unfiltered.data])

    def test_establishment_submissions_are_grouped_by_checklist(self):
        response = self.client.get(
            f"/api/v1/establishments/{self.establishment.pk}/collection-groups/"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["checklist_id"], self.checklist.pk)
        self.assertEqual(response.data[0]["count"], 2)
        self.assertEqual(len(response.data[0]["submissions"]), 2)

    def test_establishment_list_inspection_counts_and_sorting_are_scoped(self):
        other = Establishment.objects.create(name="Other", kind=self.establishment.kind)
        Establishment.objects.create(name="No inspections", kind=self.establishment.kind)
        now = timezone.now()
        CollectionSubmission.objects.filter(deployment=self.deployment).update(submitted_at=now - timedelta(days=1))
        CollectionSubmission.objects.create(
            deployment=self.deployment, submission_id="other", establishment=other, submitted_at=now
        )
        response = self.client.get("/api/v1/establishments/", {"ordering": "-inspection_count"})
        self.assertEqual([row["inspection_count"] for row in response.data["results"]], [2, 1, 0])
        response = self.client.get("/api/v1/establishments/", {"ordering": "inspection_count", "page_size": 1, "page": 2})
        self.assertEqual(response.data["results"][0]["name"], "Other")
        response = self.client.get("/api/v1/establishments/", {"ordering": "-last_inspection_at"})
        self.assertEqual([row["name"] for row in response.data["results"]], ["Other", "Pharmacy", "No inspections"])
        response = self.client.get("/api/v1/establishments/", {"ordering": "last_inspection_at"})
        self.assertEqual([row["name"] for row in response.data["results"]], ["Pharmacy", "Other", "No inspections"])
        user = get_user_model().objects.create_user(username="restricted", restrict_checklist_access=True)
        user.user_permissions.add(
            Permission.objects.get(content_type__app_label="establishments", codename="view_establishment"),
            Permission.objects.get(
                content_type__app_label="integrations", codename="view_collectionsubmission"
            ),
        )
        self.client.force_authenticate(user)
        response = self.client.get("/api/v1/establishments/")
        self.assertEqual([row["inspection_count"] for row in response.data["results"]], [0, 0, 0])
        self.assertTrue(all(row["last_inspection_at"] is None for row in response.data["results"]))
        user.allowed_checklists.add(self.checklist)
        response = self.client.get("/api/v1/establishments/", {"ordering": "-inspection_count"})
        self.assertEqual([row["inspection_count"] for row in response.data["results"]], [2, 1, 0])
