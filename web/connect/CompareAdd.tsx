// The search that adds an item to a set: a field, and the matches not yet taken as buttons. Each
// kind gives its own matches; this holds the field and the layout. In a panel it is drawn in
// place; on a compare page's chip row, or behind a page's own action, it is a menu that holds the
// field and the matches and closes on a pick. Absent when the set is at its cap.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, PopoverFrame, SearchField } from './ui';

export type AddCandidate = { id: string; name: string };

export function CompareAdd(props: {
  label: string;
  needle: string;
  onNeedle: (value: string) => void;
  candidates: readonly AddCandidate[];
  taken: readonly string[];
  max: number;
  onAdd: (id: string) => void;
  /** Draws the search behind a control of this name, as a menu, rather than in place. */
  menu?: { trigger: string; primary?: boolean };
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (props.taken.length >= props.max) return null;
  const listed = props.candidates.filter((candidate) => !props.taken.includes(candidate.id));
  const search = (
    <div id="compare-add">
      <SearchField
        label={props.label}
        clearLabel={t('connectPage.filter.clear')}
        value={props.needle}
        onChange={props.onNeedle}
      />
      <ul aria-label={props.label}>
        {listed.slice(0, ADD_LISTED).map((candidate) => (
          <li key={candidate.id}>
            <Button
              variant="ghost"
              size="sm"
              data-add={candidate.id}
              onClick={() => {
                setOpen(false);
                props.onAdd(candidate.id);
              }}
            >
              {candidate.name}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
  if (!props.menu) return search;
  return (
    <PopoverFrame
      open={open}
      onOpenChange={setOpen}
      label={props.label}
      trigger={
        <Button
          size="sm"
          variant={props.menu.primary ? 'primary' : 'secondary'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {props.menu.trigger}
        </Button>
      }
    >
      {search}
    </PopoverFrame>
  );
}

const ADD_LISTED = 8;
