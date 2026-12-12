import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { RetiredPairCard } from '@/features/routes/components/preview/RetiredPairCard';
import type { RetiredSelection } from '@/features/routes/lib/retiredLineCollection';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const RETIRED: RetiredSelection = {
  id: 'old',
  kind: 'retired',
  name: 'Old Lake Loop',
  restorableVersion: 3,
  pairs: [
    {
      id: 'new',
      name: 'Lake Loop',
      kind: 'current',
      link: 'ground',
      overlap: 0.8,
      hidden: false,
      distanceMeters: null,
      visitCount: null,
    },
  ],
};

function actions(overrides: Partial<React.ComponentProps<typeof RetiredPairCard>> = {}) {
  return {
    onSelect: jest.fn(),
    onClose: jest.fn(),
    onRestore: jest.fn(),
    onPrefer: jest.fn(),
    onRemove: jest.fn(),
    ...overrides,
  };
}

const RETIREDRetiredPairCard: RetiredSelection = {
  id: 'old',
  kind: 'retired',
  name: 'Old Lake Loop',
  pairs: [
    {
      id: 'a',
      name: 'Lake Loop',
      kind: 'current',
      link: 'ground',
      overlap: 0.82,
      hidden: false,
      distanceMeters: null,
      visitCount: null,
    },
    {
      id: 'b',
      name: null,
      kind: 'current',
      link: 'supersedes',
      overlap: null,
      hidden: true,
      distanceMeters: null,
      visitCount: null,
    },
  ],
};

/**
 * Scenario: a tapped retired or current line offers the writes that settle its pairs.
 *
 * Expected behaviour: a retired section offers Restore when the engine named a version, each pair
 * offers both Prefer actions, a current section in the card or among the pairs offers Remove, and
 * a section with no pair offers Restore alone. Every action is a button whose label names the
 * sections it acts on, and each press hands the ids to the owner of the write.
 */

describe('the retired pair card actions', () => {
  it('offers both Prefer actions and Restore on a retired section with a ground pair', async () => {
    const props = actions();
    const tree = await render(<RetiredPairCard selection={RETIRED} {...props} />);

    await fireEvent.press(tree.getByTestId('retired-pair-prefer-current-new'));
    expect(props.onPrefer).toHaveBeenLastCalledWith('new', 'old');

    await fireEvent.press(tree.getByTestId('retired-pair-prefer-this-new'));
    expect(props.onPrefer).toHaveBeenLastCalledWith('old', 'new');

    await fireEvent.press(tree.getByTestId('retired-restore'));
    expect(props.onRestore).toHaveBeenCalledWith('old', 3);
  });

  it('removes the current section of a pair', async () => {
    const props = actions();
    const tree = await render(<RetiredPairCard selection={RETIRED} {...props} />);

    await fireEvent.press(tree.getByTestId('retired-pair-remove-new'));

    expect(props.onRemove).toHaveBeenCalledWith('new');
    expect(tree.queryByTestId('retired-remove')).toBeNull();
  });

  it('removes a tapped current section, and offers no Restore on it', async () => {
    const props = actions();
    const tree = await render(
      <RetiredPairCard
        selection={{
          id: 'new',
          kind: 'current',
          name: 'Lake Loop',
          restorableVersion: null,
          pairs: [
            {
              id: 'old',
              name: 'Old Lake Loop',
              kind: 'retired',
              link: 'ledger',
              distanceMeters: null,
              visitCount: null,
              overlap: null,
              hidden: false,
            },
          ],
        }}
        {...props}
      />
    );

    await fireEvent.press(tree.getByTestId('retired-remove'));
    expect(props.onRemove).toHaveBeenCalledWith('new');
    expect(tree.queryByTestId('retired-restore')).toBeNull();
    expect(tree.queryByTestId('retired-pair-remove-old')).toBeNull();

    await fireEvent.press(tree.getByTestId('retired-pair-prefer-this-old'));
    expect(props.onPrefer).toHaveBeenCalledWith('new', 'old');
  });

  it('offers Restore alone on a retired section with no pair', async () => {
    const tree = await render(
      <RetiredPairCard selection={{ ...RETIRED, pairs: [] }} {...actions()} />
    );

    expect(tree.getByTestId('retired-restore')).toBeTruthy();
    expect(tree.queryByTestId('retired-pair-prefer-this-new')).toBeNull();
    expect(tree.queryByTestId('retired-pair-remove-new')).toBeNull();
  });

  it('offers no Restore when the engine named no version', async () => {
    const tree = await render(
      <RetiredPairCard selection={{ ...RETIRED, restorableVersion: null }} {...actions()} />
    );

    expect(tree.queryByTestId('retired-restore')).toBeNull();
  });

  vaultIt('gives every action a button role and a label naming its sections', async () => {
    const tree = await render(<RetiredPairCard selection={RETIRED} {...actions()} />);

    for (const id of [
      'retired-pair-prefer-current-new',
      'retired-pair-prefer-this-new',
      'retired-pair-remove-new',
      'retired-restore',
    ]) {
      const node = tree.getByTestId(id);
      expect(node.props.accessibilityRole).toBe('button');
      expect(node.props.accessibilityLabel).toMatch(/^sectionHistory\./);
    }
    expect(tree.getByTestId('retired-pair-prefer-current-new').props.accessibilityLabel).toBe(
      'sectionHistory.pairPreferLabel'
    );
  });
});

/**
 * Scenario: a tapped line on the retired layer names the sections paired with it.
 *
 * Expected behaviour: each pair is a button whose label is the sentence the card shows, the
 * wording follows which side was tapped, a ground pair carries its overlap, a hidden row says so,
 * and a section on nobody's ground says that instead.
 */

describe('the retired pair card', () => {
  it('shows a retired section’s length beside its name and on a retired pair', async () => {
    const own = await render(
      <RetiredPairCard
        selection={{ ...RETIREDRetiredPairCard, distanceMeters: 1250 }}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(own.getByTestId('retired-pair-own-stats').props.children).toBe('1.3 km');

    const other = await render(
      <RetiredPairCard
        selection={{
          id: 'new',
          kind: 'current',
          name: 'Lake Loop',
          pairs: [
            {
              id: 'o',
              name: 'Old',
              kind: 'retired',
              link: 'ledger',
              overlap: null,
              hidden: false,
              distanceMeters: 2400,
              visitCount: null,
            },
          ],
        }}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(other.getByTestId('retired-pair-stats-o').props.children).toBe('2.4 km');
  });

  it('lists each pair as a button and follows the one pressed', async () => {
    const onSelect = jest.fn();
    const tree = await render(
      <RetiredPairCard selection={RETIREDRetiredPairCard} onSelect={onSelect} onClose={jest.fn()} />
    );

    expect(tree.getByTestId('retired-pair-a').props.accessibilityRole).toBe('button');
    expect(tree.getByTestId('retired-pair-b').props.accessibilityRole).toBe('button');

    await fireEvent.press(tree.getByTestId('retired-pair-a'));

    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('words a retired section’s pairs from its side and a current section’s from the other', async () => {
    const retired = await render(
      <RetiredPairCard
        selection={RETIREDRetiredPairCard}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(retired.getByTestId('retired-pair-b').props.accessibilityLabel).toBe(
      'sectionHistory.pairRetiredSupersedes'
    );

    const current = await render(
      <RetiredPairCard
        selection={{
          id: 'new',
          kind: 'current',
          name: 'Lake Loop',
          pairs: [
            {
              id: 'o',
              name: 'Old',
              kind: 'retired',
              link: 'ledger',
              overlap: null,
              hidden: false,
              distanceMeters: null,
              visitCount: null,
            },
          ],
        }}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(current.getByTestId('retired-pair-o').props.accessibilityLabel).toBe(
      'sectionHistory.pairCurrentLedger'
    );
  });

  it('shows the length and passes of both sides, and leaves out a figure it does not hold', async () => {
    const tree = await render(
      <RetiredPairCard
        selection={{
          ...RETIREDRetiredPairCard,
          distanceMeters: 900,
          visitCount: 7,
          pairs: [
            { ...RETIREDRetiredPairCard.pairs[0]!, distanceMeters: 1500, visitCount: 4 },
            { ...RETIREDRetiredPairCard.pairs[1]!, distanceMeters: 800, visitCount: null },
          ],
        }}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(tree.getByTestId('retired-pair-own-stats').props.children).toBe('900 m · 7×');
    expect(tree.getByTestId('retired-pair-stats-a').props.children).toBe('1.5 km · 4×');
    expect(tree.getByTestId('retired-pair-stats-b').props.children).toBe('800 m');
  });

  vaultIt('says a section shares its ground with nothing', async () => {
    const tree = await render(
      <RetiredPairCard
        selection={{ ...RETIREDRetiredPairCard, pairs: [] }}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(tree.getByTestId('retired-pair-none')).toBeTruthy();
    expect(tree.queryByTestId('retired-pair-a')).toBeNull();
  });

  vaultIt(
    'says the ground is still being worked out rather than that nothing shares it',
    async () => {
      const empty = await render(
        <RetiredPairCard
          selection={{ ...RETIREDRetiredPairCard, pairs: [], pairsPending: true }}
          onSelect={jest.fn()}
          onClose={jest.fn()}
        />
      );
      expect(empty.getByTestId('retired-pairs-pending')).toBeTruthy();
      expect(empty.queryByTestId('retired-pair-none')).toBeNull();

      const ledgerOnly = await render(
        <RetiredPairCard
          selection={{
            ...RETIREDRetiredPairCard,
            pairs: RETIREDRetiredPairCard.pairs.slice(1),
            pairsPending: true,
          }}
          onSelect={jest.fn()}
          onClose={jest.fn()}
        />
      );
      expect(ledgerOnly.getByTestId('retired-pairs-pending')).toBeTruthy();
      expect(ledgerOnly.getByTestId('retired-pair-b')).toBeTruthy();

      const level = await render(
        <RetiredPairCard
          selection={RETIREDRetiredPairCard}
          onSelect={jest.fn()}
          onClose={jest.fn()}
        />
      );
      expect(level.queryByTestId('retired-pairs-pending')).toBeNull();
    }
  );

  vaultIt('closes from its close button', async () => {
    const onClose = jest.fn();
    const tree = await render(
      <RetiredPairCard selection={RETIREDRetiredPairCard} onSelect={jest.fn()} onClose={onClose} />
    );

    await fireEvent.press(tree.getByTestId('retired-pair-close'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
