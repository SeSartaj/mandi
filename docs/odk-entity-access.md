# ODK Central establishment access

Mandi can configure the project Entity List so Central filters records before
ODK Collect downloads them. An Entity is assigned a key made from its reviewed
Mandi province ID and establishment type. A restricted collector receives the
union of their allowed province/type pairs. An empty selection grants no
establishments when that restriction is enabled.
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
entities. It will not enable a filter if an active App User or Public Link
cannot be mapped to a managed Mandi credential or assignment. Resolve those
accounts in Central before retrying. All managed App Users and Public Links
receive their existing scope properties before the filter is enabled. Never manually set
Mandi's reserved `mandi_access_*` actor or Entity properties.

Deploy forms through Mandi with the `establishments` Entity List attached.
Restricted collectors can only be provisioned for forms with a configured Mandi
Entity List. A Mandi employee has a persistent App User per ODK project. Add
or remove checklist assignments without rotating the project's credential. The
credential is retained even when the employee has no assigned checklists. Editing
province or establishment type access updates existing App User and Public Link
properties, explicitly clearing old scope values. Removing a checklist from
the employee's Mandi scope also removes its ODK assignment. Use the credential
revocation action only when the connection must be invalidated (for example, a
lost device or departure). A first assignment in a different project requires a
separate credential.

New QR configurations use Collect's Exactly match server mode. Existing devices
can select that setting once in Collect without changing the server credential.
Access changes and Entity List changes require the device to synchronize. Data
already downloaded to an offline device cannot be remotely erased by Central.
The Entity worker must run continuously to synchronize registry changes.
