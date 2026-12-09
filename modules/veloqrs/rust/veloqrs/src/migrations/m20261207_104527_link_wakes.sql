-- What the phone has registered with the link relay for each link's wake.
--
-- One row per registration: the wake id, the wake key the relay checks a proof
-- under and a removal is made with, a digest of the push token it was sent
-- with and the expiry it was sent with. The digest is null while a
-- registration is on its way, so one whose answer was lost is sent again. A
-- row outlives its link until the relay has been told to remove it, so a
-- removal owed while offline is sent at the next reconcile.

CREATE TABLE IF NOT EXISTS link_wakes (
    id TEXT PRIMARY KEY,
    wake_key BLOB NOT NULL,
    token_digest BLOB,
    expires_at INTEGER NOT NULL
);
