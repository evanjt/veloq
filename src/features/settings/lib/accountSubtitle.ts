import type { TFunction } from 'i18next';

import type { FfiProvider } from 'veloqrs';

import { SCHEME_LABEL_KEY } from '@/shared/app/source';

import { providerNeedsAttention, providerStateText } from './providerState';

interface AccountSubtitleInput {
  demo: boolean;
  /** Whether the app-wide demo banner is on screen, which already says Demo mode. */
  demoBannerShown: boolean;
  /** The library's connected providers, or undefined while the engine cannot answer. */
  providers: Pick<FfiProvider, 'kind' | 'labelKey' | 'state'>[] | undefined;
}

/**
 * The settings hub's account card subtitle: the first provider needing attention with its
 * state, else every connected provider by name. A demo session names itself only when the
 * banner is hidden, since the banner says Demo mode while it shows.
 */
export function accountSubtitle(
  { demo, demoBannerShown, providers = [] }: AccountSubtitleInput,
  t: TFunction
): string | null {
  const name = (provider: (typeof providers)[number]) => t(provider.labelKey as never);
  const owing = providers.find(providerNeedsAttention);
  if (owing) return `${name(owing)}: ${providerStateText(t, owing)}`;
  const parts: string[] = providers.map(name);
  if (demo && !demoBannerShown) parts.unshift(t(SCHEME_LABEL_KEY.demo));
  return parts.length > 0 ? parts.join(', ') : null;
}
