import type { DataFieldType } from '../types';

/** One cell of a mode's field grid: a chosen field, or the dashed cell that adds one. */
type FieldGridCell = { kind: 'field'; field: DataFieldType } | { kind: 'add' };

/**
 * The cells a mode's grid draws: its fields in order, then an add cell while
 * fewer than `max` are chosen.
 */
export function fieldGridCells(fields: readonly DataFieldType[], max: number): FieldGridCell[] {
  const cells: FieldGridCell[] = fields.map((field) => ({ kind: 'field', field }));
  if (fields.length < max) cells.push({ kind: 'add' });
  return cells;
}
