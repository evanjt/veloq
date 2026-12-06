-- What each linked device may do to the library, granted on the phone at
-- pairing: `kind` is what the client said it is (`browser` or `computer`) and
-- `scope` the rights held, a comma-separated set of `read`, `edit`, `import`
-- and `delete`.
--
-- Every device linked before this column keeps what a linked browser could do
-- until now, which is all four.
ALTER TABLE linked_devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'browser';
ALTER TABLE linked_devices ADD COLUMN scope TEXT NOT NULL DEFAULT 'read,edit,import,delete';
