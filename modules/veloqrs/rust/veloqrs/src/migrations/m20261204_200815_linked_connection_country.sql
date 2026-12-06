-- The country a linked client's internet address was allocated to, decided
-- once when the connection row is written. NULL for a connection on the
-- phone's own network, and for every row from before the column.
ALTER TABLE linked_connections ADD COLUMN country TEXT;
