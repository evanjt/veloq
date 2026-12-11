/**
 * Scenario: the exercise page lists the muscles an exercise works from the strength screen's
 * per-muscle exercise lists.
 *
 * Expected behaviour: targeted muscles come before assisted ones, each in the engine's order, and
 * an exercise the period did not train has none.
 */

import { exerciseMuscles } from '../../../web/connect/strengthView';

const entry = (exerciseCategory: number, isPrimary: boolean) => ({
  exerciseName: `exercise ${exerciseCategory}`,
  exerciseCategory,
  totalSets: 1,
  totalReps: 1,
  volume: 1,
  activityCount: 1,
  isPrimary,
});

const groups = [
  { muscleSlug: 'triceps', exercises: [entry(7, false), entry(9, true)] },
  { muscleSlug: 'chest', exercises: [entry(7, true)] },
  { muscleSlug: 'deltoids', exercises: [entry(7, false)] },
  { muscleSlug: 'abs', exercises: [entry(9, true)] },
];

describe('exerciseMuscles', () => {
  it('lists the targeted muscles first, then the assisted, keeping the engine’s order', () => {
    expect(exerciseMuscles(groups, 7)).toEqual([
      { slug: 'chest', primary: true },
      { slug: 'triceps', primary: false },
      { slug: 'deltoids', primary: false },
    ]);
  });

  vaultIt('is empty for an exercise no muscle lists, and for no groups', () => {
    expect(exerciseMuscles(groups, 99)).toEqual([]);
    expect(exerciseMuscles([], 7)).toEqual([]);
  });
});
