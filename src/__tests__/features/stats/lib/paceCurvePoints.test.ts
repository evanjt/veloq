import { paceCurveSamples } from '@/features/stats/lib/paceCurvePoints';

describe('paceCurveSamples', () => {
  it('keeps a run curve slower than 10:00/km at every distance', () => {
    const speed = 1000 / 660;
    const samples = paceCurveSamples({
      distances: [400, 1000, 5000, 21097],
      times: [264, 660, 3300, 13924],
      pace: [speed, speed, speed, speed],
    });
    expect(samples.map((s) => s.distance)).toEqual([400, 1000, 5000, 21097]);
  });

  it('keeps sub-100 m run points and sub-50 s/100m swim sprints', () => {
    const samples = paceCurveSamples({ distances: [50, 25], times: [20, 10], pace: [2.5, 2.5] });
    expect(samples).toHaveLength(2);
  });
});
