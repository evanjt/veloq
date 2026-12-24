-- A file whose sessions name more than one sport is typed Other, as a file that
-- names no sport is, and the identity rule let it match any row at its start.
-- The mark keeps the two apart. NULL is a row not yet read: a row stored before
-- this column whose kept original is read once on the open that follows, and
-- every row stored after carries 0 or 1.

ALTER TABLE ride_identity ADD COLUMN multisport INTEGER;
