-- How each linked connection reached the phone: 'direct' when the browser
-- dialled the phone's own address on its network, 'relay' when the two ends
-- met through the relay. NULL for every row from before the column.
ALTER TABLE linked_connections ADD COLUMN route TEXT;
