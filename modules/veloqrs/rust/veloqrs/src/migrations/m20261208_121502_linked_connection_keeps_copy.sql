-- Whether the linked browser says it keeps a copy of the library on its
-- computer, as its hello stated it: 1 keeps one, 0 keeps none. NULL when the
-- hello did not say, and for every row from before the column.
ALTER TABLE linked_connections ADD COLUMN client_keeps_copy INTEGER;
