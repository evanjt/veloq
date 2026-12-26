// The languages the platform reports. This file is what the web page and Node scripts load, so it
// imports no native module. Metro takes `platformLocales.native.ts` in its place on the phone.

import type { PlatformLocale } from './index';

export function platformLocales(): PlatformLocale[] {
  return typeof navigator === 'undefined' ? [] : [{ languageTag: navigator.language }];
}
