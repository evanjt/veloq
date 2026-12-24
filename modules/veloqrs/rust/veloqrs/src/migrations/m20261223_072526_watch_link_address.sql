-- The place number at which the phone last moved the set in hand, ended or
-- carried on the lift, or changed which set an address names, and what the
-- addresses named then, exercise by exercise, so a watch press about a set is
-- stale only after such a change and not after any change to the plan. A row
-- from before the columns takes its place number, so a press judged stale
-- before the upgrade is judged stale after it, and no addresses, which the
-- phone's next change fills.
ALTER TABLE strength_watch_link ADD COLUMN address_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE strength_watch_link ADD COLUMN addresses TEXT NOT NULL DEFAULT '[]';
UPDATE strength_watch_link SET address_no = place_no;
