// The legend of a compare page: one chip per compared item, the name linking to the item's page and
// a button that takes it out of the set by rewriting the address. At the least size the button is
// disabled, since a comparison needs two.

import { useTranslation } from 'react-i18next';

import { MIN_COMPARED } from './compare';
import type { SelectionKind, SelectionRow } from './selectionExport';
import { Button, Menu } from './ui';
import { useSelectionExport } from './useSelectionExport';

export type LegendEntry = {
  id: string;
  name: string;
  colour: string;
  href: string;
  /** Text after the name, such as a pass's elapsed time. */
  detail?: string | null;
};

export function CompareLegend(props: {
  entries: readonly LegendEntry[];
  lit?: string | null;
  onLit?: (id: string | null) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  const atLeast = props.entries.length <= MIN_COMPARED;
  return (
    <ul id="compare-swatches" aria-label={t('connectPage.compare.legend')}>
      {props.entries.map((entry) => (
        <li
          key={entry.id}
          data-compared={entry.id}
          data-lit={props.lit === entry.id ? 'true' : undefined}
          onMouseEnter={() => props.onLit?.(entry.id)}
          onMouseLeave={() => props.onLit?.(null)}
        >
          <span className={`swatch ${entry.colour}`} aria-hidden="true" />
          <a href={entry.href}>{entry.name}</a>
          {entry.detail ? ` · ${entry.detail}` : ''}
          <Button
            variant="ghost"
            size="sm"
            className="compare-remove"
            aria-label={t('connectPage.compare.remove', { name: entry.name })}
            disabled={atLeast}
            onClick={() => props.onRemove(entry.id)}
          >
            <span aria-hidden="true">×</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The Export menu for a compared set, through the selection export the tables use; absent when the
 * phone lists no format for the kind.
 */
export function CompareExport(props: { kind: SelectionKind; rows: readonly SelectionRow[] }) {
  const { t } = useTranslation();
  const actions = useSelectionExport<SelectionRow>(props.kind, (row) => row);
  if (actions.length === 0) return null;
  return (
    <Menu
      label={t('connectPage.compare.export')}
      trigger={t('connectPage.compare.export')}
      items={actions.map((action) => ({
        id: action.key,
        label: action.label,
        onSelect: () => void action.run?.(props.rows),
      }))}
      size="sm"
    />
  );
}
