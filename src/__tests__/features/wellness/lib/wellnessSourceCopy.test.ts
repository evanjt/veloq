import { FfiSourceKind, type FfiWellnessSource } from 'veloqrs';
import type { TFunction } from 'i18next';
import {
  hrvLabel,
  hrvShortLabel,
  wellnessSourceKind,
  wellnessSourceLine,
} from '@/features/wellness/lib/wellnessSourceCopy';

const t = ((key: string) => key) as unknown as TFunction;

const apple: FfiWellnessSource = {
  available: true,
  kind: FfiSourceKind.AppleHealth,
  selfReport: false,
};

describe('Apple Health wellness copy', () => {
  it('names Apple Health as the source', () => {
    expect(wellnessSourceKind(apple)).toBe('appleHealth');
    expect(wellnessSourceLine('appleHealth', t)).toBe('wellness.sourceAppleHealth');
  });

  it('labels its HRV as SDNN', () => {
    expect(hrvLabel('appleHealth', t)).toBe('wellness.hrvSdnn');
    expect(hrvShortLabel('appleHealth', t)).toBe('wellness.hrvSdnnShort');
  });
});
