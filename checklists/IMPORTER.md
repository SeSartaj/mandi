# Simple importer inspection

`simple_importer_checklist.xlsx` is a short example checklist in Dari, Pashto
and English. It is saved in Mandi as checklist **5**, code
`importer_simple_inspection`, with form version `2026112901`.

It is a draft. The currently configured Central project is for pharmacy
inspections; choose an importer collection project when deploying this form.
Deployment uses Mandi's existing Entity List integration. Only entities with
`kind = 'importer'` appear in the searchable selector.

The form has these pages:

1. Search and select an importer.
2. Review the selected importer's name, license, province, district, address,
   owner and technical manager. Empty details are omitted.
3. Documents: current license, shipment import documents, and batch/expiry
   traceability. Three required questions.
4. Storage and premises: cleanliness, temperature records, and separation of
   damaged/expired products. Three required questions.
5. Two optional photographs: premises and storage.

Each question offers Yes, No and Not applicable. Yes earns one point; No earns
zero. Not applicable is excluded from the denominator. When every answer is
not applicable, the percentage is unavailable. Section and total scores are
calculated in the background for Mandi's comparisons. This is an example
form, not a replacement for an approved regulatory checklist.

`start`, `end`, `username`, `start-geopoint` and `audit` are automatic metadata.
The collector is not asked to enter a location or time. Automatic GPS is best
effort and requires device permissions and a location fix; a missing fix is
shown as missing rather than replaced with the importer's registered location.

Use ODK Collect for the audit workflow. Its audit attachment records starts,
form exits, resumes and finalization. Mandi shows entry times in submission
lists and loads the audit when opening submission details. It counts recorded
exits and returns, excluding the normal finalization exit, and shows paired
exit/return intervals. These are form lifecycle events, not a guaranteed count
of Android app switches. Unsupported clients and older submissions show
unavailable audit counts, not zero.

The audit endpoint uses the same establishment permission and checklist scope
as the submission detail endpoint. It reads only the authorized submission's
listed audit attachment, closes the upstream response, and bounds file and row
sizes. There is no schema migration and no background download of every audit.

Sources: [ODK audit events](https://docs.getodk.org/form-audit-log/) and
[ODK automatic location](https://docs.getodk.org/form-question-types/#start-geopoint-widget).

The source is `build_importer_checklist.mjs`, authored with
`@oai/artifact-tool`. Regenerate in an environment providing that package:

```sh
node checklists/build_importer_checklist.mjs checklists /tmp/importer-previews
```

The XLSForm passed full pyxform/XForm validation after applying Mandi's deployment
preparation. Workbook layout was reviewed through LibreOffice after the Artifact
Tool renderer failed to finish. All 46 targeted backend tests passed and cover metadata, missing and malformed audits,
permission rejection, finalization exits and short breaks. No frontend checks
were run.
