import {
  FAB_VISIBILITY_START,
  fabVisibility,
  type FabVisibility,
} from '@/features/recording/lib/fabVisibility';

const SCROLL_RANGE = 1000;

function after(offsets: number[], screenReader = false): FabVisibility {
  return offsets.reduce<FabVisibility>(
    (state, offset) => fabVisibility(state, offset, SCROLL_RANGE, screenReader),
    FAB_VISIBILITY_START
  );
}

describe('record button visibility over the feed', () => {
  it('starts shown', () => {
    expect(FAB_VISIBILITY_START.shown).toBe(true);
  });

  it('hides once a downward scroll passes the threshold', () => {
    expect(after([0, 120]).shown).toBe(false);
  });

  it('shows on an upward scroll past the threshold', () => {
    expect(after([0, 120, 100]).shown).toBe(true);
  });

  it('keeps the current state for a 4 dp jitter in either direction', () => {
    expect(after([0, 4]).shown).toBe(true);
    expect(after([0, 120, 124]).shown).toBe(false);
    expect(after([0, 120, 116]).shown).toBe(false);
    expect(after([0, 120, 124, 120]).shown).toBe(false);
  });

  it('hides on a movement just past the threshold and not at it', () => {
    expect(after([0, 8]).shown).toBe(true);
    expect(after([0, 9]).shown).toBe(false);
  });

  it('hides on a slow downward scroll once its total passes the threshold', () => {
    expect(after([0, 3, 6]).shown).toBe(true);
    expect(after([0, 3, 6, 9]).shown).toBe(false);
  });

  it('stays hidden while the list keeps moving down', () => {
    expect(after([0, 120, 130, 240]).shown).toBe(false);
  });

  it('shows at the top of the list', () => {
    expect(after([0, 120, 0]).shown).toBe(true);
  });

  it('shows at the end of the list', () => {
    expect(after([0, 120, SCROLL_RANGE]).shown).toBe(true);
  });

  it('never hides while a screen reader is on', () => {
    expect(after([0, 120], true).shown).toBe(true);
    expect(after([0, 120, 240, 360], true).shown).toBe(true);
    expect(after([0, 120, 100], true).shown).toBe(true);
  });
});
