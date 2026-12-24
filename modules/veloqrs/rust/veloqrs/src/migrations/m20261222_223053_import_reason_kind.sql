-- Why an import refused a file, as a token the app words in its own language.
--
-- `reason_kind` is one of not_activity, route, changed_since_scan, left_out,
-- unreadable, did_not_decode or not_stored. `reason` keeps what the failure
-- itself said, for the reasons whose failure says more than its token, and is
-- empty for the rest.
--
-- An entry recorded before the column was written with an English sentence in
-- `reason`. Each sentence the import wrote is named here by its token, and a
-- refused entry whose sentence is not one of them reads as unreadable with the
-- sentence as its detail.

ALTER TABLE import_entries ADD COLUMN reason_kind TEXT;
ALTER TABLE import_seen ADD COLUMN reason_kind TEXT;

UPDATE import_entries SET reason_kind = CASE
    WHEN reason = 'the file is not an activity' THEN 'not_activity'
    WHEN reason = 'the file is a route, not an activity' THEN 'route'
    WHEN reason = 'the file changed since the import was scanned' THEN 'changed_since_scan'
    WHEN reason = 'reading this file ended the app twice' THEN 'left_out'
    WHEN reason LIKE 'the original did not decode%' THEN 'did_not_decode'
    WHEN reason LIKE 'the activity did not store%' THEN 'not_stored'
    WHEN coalesce(outcome, class) = 'not_activity' THEN 'not_activity'
    WHEN coalesce(outcome, class) = 'unreadable' THEN 'unreadable'
    WHEN reason IS NOT NULL THEN 'unreadable'
END;

UPDATE import_seen SET reason_kind = CASE
    WHEN reason = 'the file is not an activity' THEN 'not_activity'
    WHEN reason = 'the file is a route, not an activity' THEN 'route'
    WHEN reason = 'the file changed since the import was scanned' THEN 'changed_since_scan'
    WHEN reason = 'reading this file ended the app twice' THEN 'left_out'
    WHEN reason LIKE 'the original did not decode%' THEN 'did_not_decode'
    WHEN reason LIKE 'the activity did not store%' THEN 'not_stored'
    WHEN outcome = 'not_activity' THEN 'not_activity'
    WHEN outcome = 'unreadable' THEN 'unreadable'
    WHEN reason IS NOT NULL THEN 'unreadable'
END;

UPDATE import_entries SET reason = NULL
WHERE reason_kind IN ('not_activity', 'route', 'changed_since_scan', 'left_out');
UPDATE import_seen SET reason = NULL
WHERE reason_kind IN ('not_activity', 'route', 'changed_since_scan', 'left_out');
