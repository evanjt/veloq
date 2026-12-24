-- What every ledger row says about the change it records, beside its run key.
--
-- `quiet` marks a change kept for the full log and left out of counts,
-- insights and the activity page. `before_version` is the version of the
-- newest told row before this one, the line a reader compares with. `actor`
-- names who made the change: detector, athlete, upgrade, restore or source.
-- `batch` names what the change came with: an arrival, a download, an import
-- or a settings change.
--
-- They are columns and not keys of `details`, because pruning and run counts
-- select on them, and because a restore compares `details` exactly.
--
-- A row written before this reads as told, with no version before it, no
-- actor and no batch: nothing recorded who made it, so nothing claims to.

ALTER TABLE section_history ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0;
ALTER TABLE section_history ADD COLUMN before_version INTEGER;
ALTER TABLE section_history ADD COLUMN actor TEXT;
ALTER TABLE section_history ADD COLUMN batch TEXT;
