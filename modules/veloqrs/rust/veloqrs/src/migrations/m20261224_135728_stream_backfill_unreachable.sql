-- Whether the stream backfill's last counted ask never reached an answer.
--
-- `unreachable` marks an ask the server or the connection failed while the
-- link was known to work. It counts toward the attempt limit like any other,
-- but it is no answer about the activity, so the athlete's Try again releases
-- the row and the series is asked for again. An answer, empty or a 404,
-- clears it. Every row from before the column reads as answered.
ALTER TABLE activity_stream_backfill ADD COLUMN unreachable INTEGER NOT NULL DEFAULT 0;
