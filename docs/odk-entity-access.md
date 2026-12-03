# ODK Central establishment access

Mandi can configure the project Entity List so Central filters records before
ODK Collect downloads them. An Entity is assigned a key made from its reviewed
Mandi province ID and establishment type. A restricted collector receives the
union of their allowed province/type pairs. An empty province list grants no
establishments; an empty type list allows all types within selected provinces.
Unrestricted collectors receive all Mandi-synchronized entities, including
entities without a reviewed province.

This integration relies on the OR behavior of property rules in Central 2026.3.1.
Before changing Central versions, verify its behavior with an isolated project
and an actual OpenRosa attachment download. Different Central versions may
combine rules differently. Do not replace server filtering with an XLSForm
choice filter: that only hides choices on the device.

For each Central project, run `python manage.py configure_odk_access --project ID`
with the Mandi backend configuration. Production deployment runs this setup in
idempotent `--ensure` mode for `ODK_PROJECT_ID` before starting or routing to a
Mandi release. If Central contains accounts that cannot be safely reconciled,
deployment stops before the new release serves traffic; resolve those accounts
in Central and retry. Additional projects must be configured explicitly. Setup
first checks active App Users and
Public Links, reconciles the list and checks for incomplete or Central-only
entities. It will not enable a filter if an active App User cannot be mapped to
an active Mandi grant or a Public Link is active. Resolve those accounts in
Central before retrying. Existing managed unrestricted App Users are assigned
the unrestricted property before the filter is enabled. Never manually set
Mandi's reserved `mandi_access_*` actor or Entity properties.

Deploy forms through Mandi with the `establishments` Entity List attached.
Restricted collectors can only be provisioned for forms with a configured Mandi
Entity List. The employee's scope cannot be changed while collection grants are
active: revoke the grants, change the scope, then provision new credentials.
Access changes and Entity List changes require the device to synchronize. Data
already downloaded to an offline device cannot be remotely erased by Central.
The Entity worker must run continuously to synchronize registry changes.
