/**
 * Scenario: the top slot holds one banner and several conditions compete for it.
 *
 * Expected behaviour: the offline pill floats and takes no slot, so offline
 * leaves the slot to whatever else claims it, except a failing sync, which has
 * nothing to report while the device is offline and gives the slot up.
 */
import { pickTopBanner, type TopBannerState } from '@/shared/app/topBanner';

function state(overrides: Partial<TopBannerState> = {}): TopBannerState {
  return {
    startupErrorShown: false,
    offlineBannerShown: false,
    isAuthenticated: true,
    isDemoMode: false,
    hideDemoBanner: false,
    syncFailed: false,
    syncPaused: false,
    engineInitFailed: false,
    remoteConnected: false,
    ...overrides,
  };
}

describe('pickTopBanner', () => {
  it('claims the slot for a startup error whether or not the device is offline', () => {
    expect(pickTopBanner(state({ startupErrorShown: true }))).toBe('startupError');
    expect(pickTopBanner(state({ startupErrorShown: true, offlineBannerShown: true }))).toBe(
      'startupError'
    );
  });

  it('claims the slot for nothing when offline is all there is, signed in or out', () => {
    expect(pickTopBanner(state({ offlineBannerShown: true }))).toBeNull();
    expect(pickTopBanner(state({ offlineBannerShown: true, isAuthenticated: false }))).toBeNull();
  });

  it('says nothing about a sync a signed-out athlete does not have', () => {
    expect(pickTopBanner(state({ isAuthenticated: false, syncFailed: true }))).toBeNull();
  });
});

describe('banners the pick used to leave out', () => {
  it('claims the slot for a failed engine open', () => {
    expect(pickTopBanner(state({ engineInitFailed: true }))).toBe('engineInit');
  });
});
