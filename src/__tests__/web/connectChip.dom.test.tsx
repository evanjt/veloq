/**
 * @jest-environment jsdom
 *
 * Scenario: a sport chip draws its label and a count badge.
 *
 * Expected behaviour: the chip's accessible name is its visible text, label then count, with no
 * separate aria-label, so a screen reader and a voice-control user say the same words that are
 * drawn. A chip at zero that is off is not drawn.
 */

import { fireEvent } from '@testing-library/react';

import { Chip } from '../../../web/connect/ui/Chip';
import { renderConnect } from '../__shared__/connectMantine';

describe('Chip', () => {
  vaultIt('names itself by its visible label and count, with no aria-label', () => {
    const { getByRole } = renderConnect(
      <Chip selected={false} onToggle={() => undefined} count={109}>
        Ride
      </Chip>
    );
    const chip = getByRole('button', { name: 'Ride 109' });
    expect(chip.hasAttribute('aria-label')).toBe(false);
    expect(chip.querySelector('[aria-hidden]')).toBeNull();
  });

  vaultIt('keeps the check mark out of the name when selected', () => {
    const { getByRole } = renderConnect(
      <Chip selected onToggle={() => undefined} count={3}>
        Run
      </Chip>
    );
    expect(getByRole('button', { name: 'Run 3' }).getAttribute('aria-pressed')).toBe('true');
  });

  vaultIt('names a countless chip by its label and still toggles', () => {
    const onToggle = jest.fn();
    const { getByRole } = renderConnect(
      <Chip selected={false} onToggle={onToggle}>
        Swim
      </Chip>
    );
    fireEvent.click(getByRole('button', { name: 'Swim' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  vaultIt('draws nothing for an unselected chip at zero', () => {
    const { queryByRole } = renderConnect(
      <Chip selected={false} onToggle={() => undefined} count={0}>
        Row
      </Chip>
    );
    expect(queryByRole('button')).toBeNull();
  });
});
