-- A health platform reader that filed a day under a wrong year (2569, or year
-- 8) left Apple Health rows the charts cannot place and a newest stored date
-- far in the future. Drop the Apple Health days past tomorrow or before 1970,
-- then have the first open resolve every day again, so a shown day that no
-- source holds any more goes with them. The dates are zero-padded ISO text,
-- so a text comparison orders them as dates.

DELETE FROM wellness_upstream
 WHERE source = 'apple_health'
   AND (date < '1970-01-01' OR date > date('now', '+2 days') OR date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');

INSERT OR REPLACE INTO schema_info (key, value) VALUES ('wellness_resolve_pending', '1');
