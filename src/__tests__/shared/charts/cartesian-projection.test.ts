import {
  dataExtent,
  domainContains,
  placeLabels,
  projectPoints,
  projectRuns,
} from '@/shared/charts/cartesian';

const bounds = { left: 10, right: 110, top: 4, bottom: 104 };

describe('domainContains', () => {
  // Scenario: pace charts write the domain as [slowest, fastest] so the fast
  // end draws at the top, and the critical speed sits between the two.
  // Expected behaviour: it is inside the domain whichever way round it is.
  it('reads an inverted domain', () => {
    expect(domainContains([403, 134], 314)).toBe(true);
    expect(domainContains([403, 134], 134)).toBe(true);
    expect(domainContains([403, 134], 403)).toBe(true);
    expect(domainContains([403, 134], 500)).toBe(false);
    expect(domainContains([403, 134], 100)).toBe(false);
  });

  it('refuses a value that is not a number', () => {
    expect(domainContains([403, 134], Number.NaN)).toBe(false);
  });
});

describe('dataExtent', () => {
  it('returns the min and max of the finite values', () => {
    expect(dataExtent([{ x: 3 }, { x: NaN }, { x: -1 }, { x: 7 }], (d) => d.x)).toEqual([-1, 7]);
  });

  it('falls back to [0, 1] with nothing to measure', () => {
    expect(dataExtent([], (d: { x: number }) => d.x)).toEqual([0, 1]);
    expect(dataExtent([{ x: NaN }], (d) => d.x)).toEqual([0, 1]);
  });
});

describe('projectPoints', () => {
  const data = [
    { x: 0, y: 0 },
    { x: 5, y: 200 },
    { x: 10, y: 400 },
  ];

  it('projects every point into the box', () => {
    const pts = projectPoints(
      data,
      (d) => d.x,
      (d) => d.y,
      [0, 10],
      [0, 400],
      bounds
    );
    expect(pts).toEqual([
      { x: 10, y: 104, xValue: 0, yValue: 0 },
      { x: 60, y: 54, xValue: 5, yValue: 200 },
      { x: 110, y: 4, xValue: 10, yValue: 400 },
    ]);
  });

  it('drops points without a finite y', () => {
    const holes = [
      { x: 0, y: 1 },
      { x: 1, y: null },
      { x: 2, y: NaN },
      { x: 3, y: 2 },
    ];
    const pts = projectPoints(
      holes,
      (d) => d.x,
      (d) => d.y,
      [0, 3],
      [0, 2],
      bounds
    );
    expect(pts.map((p) => p.xValue)).toEqual([0, 3]);
  });
});

describe('placeLabels', () => {
  it('does not draw a label outside the domain', () => {
    const placed = placeLabels(
      [
        { label: '5s', value: Math.log10(5) },
        { label: '1h', value: Math.log10(3600) },
      ],
      [Math.log10(60), Math.log10(600)],
      400,
      15
    );
    expect(placed).toEqual([]);
  });
});

describe('projectRuns', () => {
  const runsFor = (ys: (number | null | undefined)[]) =>
    projectRuns(
      ys.map((y, i) => ({ x: i, y })),
      (d) => d.x,
      (d) => d.y,
      [0, 10],
      [0, 10],
      bounds
    ).map((run) => run.map((p) => p.yValue));

  it('keeps one run when every sample is present', () => {
    expect(runsFor([1, 2, 3])).toEqual([[1, 2, 3]]);
  });

  it('gives no run when no sample is finite', () => {
    expect(runsFor([NaN, NaN])).toEqual([]);
    expect(runsFor([])).toEqual([]);
  });
});
