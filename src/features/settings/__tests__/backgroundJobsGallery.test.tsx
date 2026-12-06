import { render } from '@testing-library/react-native';
import { findVariant } from '@/shared/gallery/registry';

jest.mock('veloqrs', () => require('../../../__tests__/__shared__/veloqrsStub').withOverrides({}));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () =>
  require('../../../__tests__/__shared__/i18nMock').keysWithValues()
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

// Scenario: the Background jobs list is reachable in every row state without a live engine.
// Expected behaviour: each variant draws the tone label of the state it is named for.
const STATES: Record<string, { job: string; label: string }> = {
  running: { job: 'streamBackfill', label: 'backgroundJobs.stateRunning' },
  waiting: { job: 'elevationBackfill', label: 'backgroundJobs.stateWaiting' },
  held: { job: 'streamBackfill', label: 'backgroundJobs.stateWaiting' },
  paused: { job: 'elevationBackfill', label: 'backgroundJobs.statePaused' },
  partial: { job: 'elevationBackfill', label: 'backgroundJobs.statePartial' },
  failed: { job: 'detection', label: 'backgroundJobs.stateFailed' },
  idle: { job: 'detection', label: 'backgroundJobs.headerIdle' },
};

describe('background jobs gallery entry', () => {
  it.each(Object.entries(STATES))('draws the %s state', (name, { job, label }) => {
    const found = findVariant('background-jobs-list', name);
    expect(found).toBeDefined();
    const tree = render(found!.entry.render(found!.variant.props));
    if (name === 'idle') {
      expect(tree.getByTestId('background-jobs-empty')).toBeTruthy();
    } else {
      expect(tree.getByTestId(`background-job-${job}`)).toBeTruthy();
      expect(tree.getAllByText(label).length).toBeGreaterThan(0);
    }
    tree.unmount();
  });
});
