import { getLocales } from 'expo-localization';

import type { PlatformLocale } from './index';

export const platformLocales = (): PlatformLocale[] => getLocales();
