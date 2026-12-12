import { rovingNext } from '../../../web/connect/ui/roving';

describe('rovingNext', () => {
  it('moves one control along and stops at the ends', () => {
    expect(rovingNext(0, 4, 'ArrowRight')).toBe(1);
    expect(rovingNext(3, 4, 'ArrowRight')).toBe(3);
    expect(rovingNext(0, 4, 'ArrowLeft')).toBe(0);
    expect(rovingNext(2, 4, 'ArrowLeft')).toBe(1);
  });

  it('jumps to the first and last control', () => {
    expect(rovingNext(2, 4, 'Home')).toBe(0);
    expect(rovingNext(1, 4, 'End')).toBe(3);
  });

  it('leaves other keys and an empty group alone', () => {
    expect(rovingNext(1, 4, 'Tab')).toBeNull();
    expect(rovingNext(1, 4, 'Enter')).toBeNull();
    expect(rovingNext(0, 0, 'ArrowRight')).toBeNull();
  });
});
