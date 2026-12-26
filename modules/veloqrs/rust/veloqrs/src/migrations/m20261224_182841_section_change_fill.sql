-- Who made a section change a build before the `actor` column wrote, where
-- the row itself proves it. Every other row keeps no actor.
--
-- An edit kind only the athlete makes is the athlete's. A dissolve that kept
-- the section's records (`prs`) is the detector's. One without them, straight
-- after the live state was archived, is the athlete deleting their section.
--
-- The lengths, moved ends and quiet marks the same rows lack need their lines
-- decoded, so the hook of this step fills them.

UPDATE section_history SET actor = 'athlete'
WHERE actor IS NULL
  AND kind IN ('trimmed', 'expanded', 'bounds_reset', 'reference_set', 'reference_reset',
               'accepted', 'renamed', 'absorbed', 'reverted');

UPDATE section_history SET actor = 'detector'
WHERE actor IS NULL AND kind = 'dissolved'
  AND CASE WHEN NOT json_valid(details) THEN 0
           WHEN json_type(details) <> 'object' THEN 0
           ELSE json_type(details, '$.prs') IS NOT NULL END;

UPDATE section_history SET actor = 'athlete'
WHERE actor IS NULL AND kind = 'dissolved'
  AND (SELECT p.kind FROM section_history p
       WHERE p.section_id = section_history.section_id
         AND (p.at < section_history.at OR (p.at = section_history.at AND p.id < section_history.id))
       ORDER BY p.at DESC, p.id DESC LIMIT 1) = 'archived';
