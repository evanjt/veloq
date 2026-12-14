/**
 * @jest-environment jsdom
 *
 * Scenario: the Label menu marks each label on all, some or none of a selection and turns the
 * athlete's choices into one write.
 *
 * Expected behaviour: a label on some of the selection is left alone unless the athlete chose it,
 * a label already on every activity is not added again, and a menu that changes nothing sends
 * nothing. An activity page's label chips and the labels list send one write per choice, name the
 * count before a removal, and ask before a rename joins another label.
 */

import { act, fireEvent, screen } from '@testing-library/react';

import {
  labelLimitReached,
  labelsEdit,
  marksOf,
  MAX_LABEL_ACTIVITIES,
  nextChoice,
  type Choice,
} from '../../../web/connect/labelMenu';
import { ActivityLabels } from '../../../web/connect/ActivityLabels';
import { LabelsList } from '../../../web/connect/LabelsList';
import { renderConnect } from '../__shared__/connectMantine';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const selection = [['gravel', 'commute'], ['gravel'], []];

describe('marksOf', () => {
  it('marks a label by how many of the selection carry it', () => {
    const marks = marksOf(selection, ['gravel', 'commute', 'race']);
    expect(Object.fromEntries(marks)).toEqual({ gravel: 'some', commute: 'some', race: 'none' });
    expect(marksOf([['a'], ['a']], ['a']).get('a')).toBe('all');
  });

  it('marks every label unknown when the rows do not say what they carry', () => {
    expect(marksOf(null, ['gravel']).get('gravel')).toBe('unknown');
  });
});

describe('labelsEdit', () => {
  const marks = marksOf([['gravel', 'road'], ['gravel']], ['gravel', 'road', 'race']);

  it('adds a chosen label, removes a label chosen off, and leaves an untouched one out', () => {
    const choices = new Map<string, Choice>([
      ['race', 'on'],
      ['gravel', 'off'],
      ['road', null],
    ]);
    expect(labelsEdit(['a1', 'a2'], marks, choices, [])).toEqual({
      kind: 'labels',
      activityIds: ['a1', 'a2'],
      add: ['race'],
      remove: ['gravel'],
    });
  });

  it('does not add a label every activity already carries, nor remove one none carries', () => {
    const choices = new Map<string, Choice>([
      ['gravel', 'on'],
      ['race', 'off'],
    ]);
    expect(labelsEdit(['a1', 'a2'], marks, choices, [])).toBeNull();
  });

  it('adds a typed label once, trimmed, and not one the library holds', () => {
    expect(labelsEdit(['a1'], marks, new Map(), [' hills ', 'hills', '', 'gravel'])).toEqual({
      kind: 'labels',
      activityIds: ['a1'],
      add: ['hills'],
      remove: [],
    });
  });

  it('sends nothing for an empty selection', () => {
    expect(labelsEdit([], marks, new Map([['race', 'on']]), ['x'])).toBeNull();
  });
});

describe('nextChoice', () => {
  it('walks a label on some through on, off and back to untouched', () => {
    const first = nextChoice('some', null);
    const second = nextChoice('some', first);
    expect([first, second, nextChoice('some', second)]).toEqual(['on', 'off', null]);
  });

  it('offers removal first for a label on all, and addition only for an unknown one', () => {
    expect(nextChoice('all', null)).toBe('off');
    expect(nextChoice('unknown', null)).toBe('on');
    expect(nextChoice('unknown', 'on')).toBeNull();
  });
});

describe('labelLimitReached', () => {
  it('refuses past the most the link takes and not at it', () => {
    expect(labelLimitReached(MAX_LABEL_ACTIVITIES)).toBe(false);
    expect(labelLimitReached(MAX_LABEL_ACTIVITIES + 1)).toBe(true);
  });
});

const LIBRARY = [
  { label: 'gravel', activityCount: 4 },
  { label: 'race', activityCount: 2 },
  { label: 'commute', activityCount: 1 },
];

const handler = (method: string) => {
  if (method === 'labels.list') return { labels: LIBRARY };
  if (method === 'activity.setLabels') return { ok: true, changes: [] };
  if (method === 'labels.remove') return { ok: true, activityIds: [] };
  if (method === 'labels.rename') return { ok: true, activityIds: [] };
  throw new Error(`unexpected ${method}`);
};

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(node: React.ReactElement) {
  const stand = fakePhone(handler);
  renderConnect(stand.wrap(node));
  await settle();
  return stand;
}

describe('an activity page label chips', () => {
  it('sends one setLabels write when a chip is removed', async () => {
    const stand = await mount(<ActivityLabels activityId="ride-1" labels={['gravel', 'race']} />);
    fireEvent.click(screen.getByRole('button', { name: /chipRemove.*gravel/ }));
    await settle();
    expect(stand.callsOf('activity.setLabels')).toEqual([
      {
        method: 'activity.setLabels',
        params: { activityIds: ['ride-1'], add: [], remove: ['gravel'] },
      },
    ]);
  });

  it('offers only the labels the activity lacks, and adds the one chosen', async () => {
    const stand = await mount(<ActivityLabels activityId="ride-1" labels={['gravel', 'race']} />);
    const options = Array.from(screen.getByRole('combobox').querySelectorAll('option')).map((o) =>
      o.getAttribute('value')
    );
    expect(options).toEqual(['', 'commute']);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'commute' } });
    await settle();
    expect(stand.callsOf('activity.setLabels').at(-1)!.params).toEqual({
      activityIds: ['ride-1'],
      add: ['commute'],
      remove: [],
    });
  });
});

describe('the labels list', () => {
  it('names the count before labels.remove is sent', async () => {
    const stand = await mount(<LabelsList open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /removeLabel.*gravel/ }));
    expect(stand.callsOf('labels.remove')).toHaveLength(0);
    expect(screen.getByText(/removeConfirm.*"label":"gravel".*"count":4/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.labels.removeAction' }));
    await settle();
    expect(stand.callsOf('labels.remove')).toEqual([
      { method: 'labels.remove', params: { label: 'gravel' } },
    ]);
  });

  it('renames in place with one write, and asks first when the name joins another label', async () => {
    const stand = await mount(<LabelsList open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /renameLabel.*commute/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ride-to-work' } });
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.labels.renameSave' }));
    await settle();
    expect(stand.callsOf('labels.rename')).toEqual([
      { method: 'labels.rename', params: { from: 'commute', to: 'ride-to-work' } },
    ]);

    fireEvent.click(screen.getByRole('button', { name: /renameLabel.*race/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'gravel' } });
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.labels.renameSave' }));
    expect(stand.callsOf('labels.rename')).toHaveLength(1);
    expect(screen.getByText(/mergeConfirm.*"from":"race".*"to":"gravel"/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.labels.mergeAction' }));
    await settle();
    expect(stand.callsOf('labels.rename').at(-1)!.params).toEqual({ from: 'race', to: 'gravel' });
  });
});
