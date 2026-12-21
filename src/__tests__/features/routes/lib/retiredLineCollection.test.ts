/**
 * Scenario: after a re-cut the detection preview draws the retired sections and the whole
 * catalogue the screen read returned, and a tap on one line names the sections on its ground.
 *
 * Expected behaviour: retired and current rows each draw in their own collection carrying their
 * pair ids, a hidden current row is flagged, a row with no line stays in the list and out of the
 * collections, and a selection marks the selected line and its pairs and nothing else.
 */
import { describeRetiredSelection } from '@/features/routes/lib/retiredLineCollection';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));

// Link values as the engine's enum carries them; the builder compares by name through the stub.
const { FfiRetiredPairLink } = require('@/__tests__/__shared__/veloqrsStub');

const buf = (n: number): ArrayBuffer => new Uint8Array([n]).buffer;
const NO_LINE = new ArrayBuffer(0);

function retired(id: string, line: ArrayBuffer | undefined, over = {}) {
  return {
    section: {
      sectionId: id,
      kind: 'dissolved',
      at: '2026-10-01T00:00:00Z',
      versions: [],
      name: `Old ${id}`,
      distanceMeters: 900,
      visitCount: 7,
      ...over,
    },
    ...(line ? { encodedPolyline: line } : {}),
  };
}

function current(id: string, line: ArrayBuffer, over = {}) {
  return {
    id,
    name: `New ${id}`,
    isUserDefined: false,
    pinned: false,
    hidden: false,
    distanceMeters: 1200,
    visitCount: 4,
    encodedPolyline: line,
    ...over,
  };
}

const DATA = {
  retired: [retired('r-north', buf(1)), retired('r-bare', undefined), retired('r-far', buf(3))],
  current: [
    current('c-north', buf(1)),
    current('c-hidden', buf(1), { hidden: true, supersededBy: 'c-north' }),
    current('c-south', buf(2)),
    current('c-empty', NO_LINE),
  ],
  pairs: [
    { retiredId: 'r-north', currentId: 'c-north', link: FfiRetiredPairLink.Ground, overlap: 0.82 },
    { retiredId: 'r-north', currentId: 'c-hidden', link: FfiRetiredPairLink.Supersedes },
  ],
  pairsPending: false,
};

describe('naming the pair of a tapped line', () => {
  it('names each current section on a retired section’s ground with its link', () => {
    const named = describeRetiredSelection(DATA, 'r-north');

    expect(named?.kind).toBe('retired');
    expect(named?.name).toBe('Old r-north');
    expect(named?.pairs).toEqual([
      {
        id: 'c-north',
        name: 'New c-north',
        kind: 'current',
        link: 'ground',
        overlap: 0.82,
        hidden: false,
        distanceMeters: 1200,
        visitCount: 4,
      },
      {
        id: 'c-hidden',
        name: 'New c-hidden',
        kind: 'current',
        link: 'supersedes',
        overlap: null,
        hidden: true,
        distanceMeters: 1200,
        visitCount: 4,
      },
    ]);
    expect([named?.distanceMeters, named?.visitCount]).toEqual([900, 7]);
  });

  it('carries a retired section’s length to its own selection and to the pair on the other side', () => {
    const data = {
      ...DATA,
      retired: [
        retired('r-north', buf(1), { distanceMeters: 1250 }),
        retired('r-far', buf(3), { distanceMeters: null }),
      ],
    };
    expect(describeRetiredSelection(data, 'r-north')?.distanceMeters).toBe(1250);
    expect(describeRetiredSelection(data, 'c-north')?.pairs[0]?.distanceMeters).toBe(1250);
    expect(describeRetiredSelection(data, 'r-far')?.distanceMeters).toBeNull();
  });
});
