// The search that adds an item to a compare page's set: a field, and the matches not yet compared
// as buttons. Each kind gives its own matches; this holds the field and the layout. Absent when
// the set is at its cap.

import { useTranslation } from 'react-i18next';

import { Button, SearchField } from './ui';

export type AddCandidate = { id: string; name: string };

export function CompareAdd(props: {
  label: string;
  needle: string;
  onNeedle: (value: string) => void;
  candidates: readonly AddCandidate[];
  taken: readonly string[];
  max: number;
  onAdd: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (props.taken.length >= props.max) return null;
  const open = props.candidates.filter((candidate) => !props.taken.includes(candidate.id));
  return (
    <div id="compare-add">
      <SearchField
        label={props.label}
        clearLabel={t('connectPage.filter.clear')}
        value={props.needle}
        onChange={props.onNeedle}
      />
      <ul aria-label={props.label}>
        {open.slice(0, ADD_LISTED).map((candidate) => (
          <li key={candidate.id}>
            <Button
              variant="ghost"
              size="sm"
              data-add={candidate.id}
              onClick={() => props.onAdd(candidate.id)}
            >
              {candidate.name}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const ADD_LISTED = 8;
