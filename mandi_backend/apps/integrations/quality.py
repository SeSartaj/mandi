from .submission_activity import entry_metadata
from .submissions import submission_attachments


def quality_warnings(submission):
    checklist = submission.deployment.checklist
    entry = entry_metadata(submission.data)
    warnings = []
    if checklist.require_location and not entry["location"]:
        warnings.append("Required location evidence is missing.")
    if checklist.require_photo and not any(item["kind"] == "image" for item in submission_attachments(submission.data)):
        warnings.append("Required photo evidence is missing.")
    if checklist.minimum_duration and (entry["duration_seconds"] is None or entry["duration_seconds"] < checklist.minimum_duration):
        warnings.append("The recorded visit is shorter than the checklist's minimum duration.")
    return warnings
