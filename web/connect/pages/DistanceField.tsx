// The distance field a section's end is typed into: what it shows, and what committing it does.

import { useState } from 'react';

import { distanceValue, metresOfDistance } from '../format';
import { TextField } from '../ui';

/** The distance field a handle is typed into: what it shows, and what committing it does. */
export function DistanceField(props: {
  label: string;
  metres: number | undefined;
  onCommit: (metres: number) => void;
}) {
  const shown = props.metres === undefined ? '' : distanceValue(props.metres);
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    const value = Number.parseFloat((typed ?? '').replace(',', '.'));
    setTyped(null);
    if (Number.isFinite(value)) props.onCommit(metresOfDistance(value));
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <TextField
        label={props.label}
        inputMode="decimal"
        value={typed ?? shown}
        onChange={setTyped}
        onBlur={() => typed !== null && commit()}
      />
    </form>
  );
}
