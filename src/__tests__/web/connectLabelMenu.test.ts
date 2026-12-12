/**
 * Scenario: the Label menu marks each label on all, some or none of a selection and turns the
 * athlete's choices into one write.
 *
 * Expected behaviour: a label on some of the selection is left alone unless the athlete chose it,
 * a label already on every activity is not added again, and a menu that changes nothing sends
 * nothing.
 */

import {
  labelLimitReached,
  labelsEdit,
  marksOf,
  MAX_LABEL_ACTIVITIES,
  nextChoice,
  type Choice,
} from '../../../web/connect/labelMenu';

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
