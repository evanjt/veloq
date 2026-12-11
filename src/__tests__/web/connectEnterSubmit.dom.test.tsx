// Scenario: a typed distance in a one-field form, committed with Enter.
// Expected behaviour: Enter commits the typed value once, and the later blur adds nothing.

import { fireEvent, screen } from '@testing-library/react';

import { DistanceField } from '../../../web/connect/pages/DistanceField';
import { renderConnect } from '../__shared__/connectMantine';

describe('a one-field form', () => {
  it('commits the typed distance once on Enter', () => {
    const onCommit = jest.fn();
    renderConnect(<DistanceField label="Start" metres={0} onCommit={onCommit} />);
    const input = screen.getByLabelText('Start');
    fireEvent.change(input, { target: { value: '2.5' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onCommit).toHaveBeenCalledTimes(1);
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  vaultIt('does not commit text that is not a number', () => {
    const onCommit = jest.fn();
    renderConnect(<DistanceField label="Start" metres={0} onCommit={onCommit} />);
    const input = screen.getByLabelText('Start');
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
