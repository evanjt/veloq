/**
 * Scenario: a record badge shines when the record is recent, as the trophy's gold with a band.
 * Expected behaviour: `shine` draws the sweep on the record tone only, never under reduce motion,
 * and speaks the new-record string.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { Badge, BADGE_TONES } from '@/shared/ui/Badge';

let mockReduceMotion = false;
jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockReduceMotion,
}));

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  mockReduceMotion = false;
});

describe('Badge shine', () => {
  it('sweeps a shining record badge and speaks it as new', async () => {
    await render(<Badge tone="record" text="PR" shine isDark={false} testID="b" />);
    expect(screen.getByTestId('b-shine-sweep')).toBeTruthy();
    expect(screen.getByTestId('b').props.accessibilityLabel).toBe('a11y.newRecord');
  });

  it('draws no sweep on a record badge that does not shine', async () => {
    await render(<Badge tone="record" text="PR" isDark={false} testID="b" />);
    expect(screen.queryByTestId('b-shine-sweep')).toBeNull();
    expect(screen.getByTestId('b').props.accessibilityLabel).toBe('PR');
  });

  it.each(BADGE_TONES.filter((tone) => tone !== 'record'))(
    'ignores shine on the %s tone',
    async (tone) => {
      await render(<Badge tone={tone} text="3" shine isDark={false} testID="b" />);
      expect(screen.queryByTestId('b-shine-sweep')).toBeNull();
      expect(screen.getByTestId('b').props.accessibilityLabel).toBe('3');
    }
  );

  it('keeps the still gold and no sweep under reduce motion', async () => {
    mockReduceMotion = true;
    await render(<Badge tone="record" text="PR" shine isDark={false} testID="b" />);
    expect(screen.getByTestId('b-shine')).toBeTruthy();
    expect(screen.queryByTestId('b-shine-sweep')).toBeNull();
  });
});
