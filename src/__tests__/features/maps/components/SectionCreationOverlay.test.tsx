import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  SectionCreationOverlay,
  type CreationState,
} from '@/features/maps/components/SectionCreationOverlay';
import { AccessibilityInfo, Platform } from 'react-native';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

function renderSelection(sectionPointCount: number) {
  return render(
    <SectionCreationOverlay
      state="complete"
      startIndex={0}
      sectionDistance={1000}
      sectionPointCount={sectionPointCount}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
      onReset={jest.fn()}
    />
  );
}

const announce = AccessibilityInfo.announceForAccessibility as jest.Mock;

const originalOS = Platform.OS;

function overlay(state: CreationState, endIndex: number | null = null) {
  return (
    <SectionCreationOverlay
      state={state}
      startIndex={state === 'selectingStart' ? null : 10}
      sectionDistance={endIndex === null ? null : 1000}
      sectionPointCount={endIndex === null ? null : 40}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
      onReset={jest.fn()}
    />
  );
}

function setOS(os: typeof Platform.OS) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

function tool(state: CreationState, over: Record<string, unknown> = {}) {
  const handlers = {
    onConfirm: jest.fn(),
    onCancel: jest.fn(),
    onReset: jest.fn(),
    onDismissError: jest.fn(),
  };
  const placed = state === 'complete' || state === 'creating' || state === 'error';
  const element = (
    <SectionCreationOverlay
      state={state}
      startIndex={state === 'selectingStart' ? null : 10}
      sectionDistance={placed ? 7600 : null}
      sectionPointCount={placed ? 80 : null}
      {...handlers}
      {...over}
    />
  );
  return { element, handlers };
}

vaultDescribe('SectionCreationOverlay', () => {
  describe('SectionCreationOverlay', () => {
    describe('large section selection', () => {
      it('warns about processing time at both large sizes without claiming save will fail', async () => {
        const view = await renderSelection(5000);
        expect(screen.getByText('routes.largeSectionPerformanceWarning')).toBeTruthy();

        await view.rerender(
          <SectionCreationOverlay
            state="complete"
            startIndex={0}
            sectionDistance={1000}
            sectionPointCount={8000}
            onConfirm={jest.fn()}
            onCancel={jest.fn()}
            onReset={jest.fn()}
          />
        );
        expect(screen.getByText('routes.largeSectionPerformanceWarning')).toBeTruthy();
        expect(screen.queryByText('Section may be too large to save')).toBeNull();
      });
    });

    /**
     * Scenario: a section fails to save and the overlay offers its technical details.
     *
     * Expected behaviour: the details toggle is the shared small Button, announced as expanded or
     * not, and its press shows the engine's message.
     */

    describe('section creation technical details', () => {
      it('opens the details from a Button that reports whether they are shown', async () => {
        await render(
          <SectionCreationOverlay
            state="error"
            startIndex={0}
            sectionDistance={1000}
            sectionPointCount={10}
            error={{ message: 'Could not save', technicalDetails: 'engine said no' }}
            onConfirm={jest.fn()}
            onCancel={jest.fn()}
            onReset={jest.fn()}
          />
        );
        const toggle = screen.getByTestId('section-creation-technical-toggle');
        expect(screen.getByTestId('section-creation-technical-toggle-label')).toHaveTextContent(
          'common.showDetails'
        );
        expect(toggle.props.accessibilityState).toEqual(
          expect.objectContaining({ expanded: false })
        );
        await fireEvent.press(toggle);
        expect(screen.getByText('engine said no')).toBeTruthy();
        expect(screen.getByTestId('section-creation-technical-toggle-label')).toHaveTextContent(
          'common.hideDetails'
        );
        expect(
          screen.getByTestId('section-creation-technical-toggle').props.accessibilityState
        ).toEqual(expect.objectContaining({ expanded: true }));
      });
    });
  });

  describe('sectionCreationStepAnnouncement', () => {
    /**
     * Scenario: a VoiceOver user places the start and end of a new section.
     * Expected behaviour: each step's prompt is spoken once as the step begins, and
     * TalkBack gets the same prompt through a polite live region.
     */

    beforeEach(() => {
      announce.mockClear();
    });

    afterEach(() => {
      setOS(originalOS);
    });

    describe('section creation step announcements', () => {
      it('announces each step once on iOS as the selection moves on', async () => {
        setOS('ios');
        const view = await render(overlay('selectingStart'));
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenLastCalledWith('maps.tapSelectStart');

        await view.rerender(overlay('selectingStart'));
        expect(announce).toHaveBeenCalledTimes(1);

        await view.rerender(overlay('selectingEnd'));
        expect(announce).toHaveBeenCalledTimes(2);
        expect(announce).toHaveBeenLastCalledWith('maps.tapSelectEnd');

        await view.rerender(overlay('complete', 50));
        expect(announce).toHaveBeenCalledTimes(3);
        expect(announce).toHaveBeenLastCalledWith('maps.sectionSelected, 1.0 km');
      });

      it('leaves the speaking to the live region on Android', async () => {
        setOS('android');
        const view = await render(overlay('selectingStart'));
        await view.rerender(overlay('selectingEnd'));
        expect(announce).not.toHaveBeenCalled();

        const prompt = screen.getByText('maps.tapSelectEnd');
        expect(prompt.props.accessibilityLiveRegion).toBe('polite');
      });
    });
  });
});

/**
 * Scenario: the athlete taps a start and an end on the activity map to make a section.
 * Expected behaviour: the tool runs in the shared map tool bar, headed "New section" with the
 * length once both ends are placed, and the compact bar it used to draw is gone.
 */

describe('section creation in the map tool bar', () => {
  it('heads the bar with the name and the live length, and saves from Save', async () => {
    const { element, handlers } = tool('complete');
    await render(element);
    expect(screen.getByTestId('map-tool-bar')).toBeTruthy();
    expect(screen.getByText('maps.newSection · 7.6 km')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'common.save' }));
    expect(handlers.onConfirm).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'common.cancel' }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  vaultIt('draws none of the old compact bar', async () => {
    await render(tool('complete').element);
    expect(screen.queryByRole('button', { name: 'routes.createSection' })).toBeNull();
    expect(screen.queryByRole('button', { expanded: false })).toBeNull();
  });

  it('prompts for the start with no length and no Save yet', async () => {
    const { element, handlers } = tool('selectingStart');
    await render(element);
    expect(screen.getByText('maps.newSection')).toBeTruthy();
    expect(screen.getByText('maps.tapSelectStart')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'common.save' });
    expect(save).toBeDisabled();
    await fireEvent.press(save);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'common.reset' })).toBeNull();
  });

  vaultIt('offers Reset once a point is placed', async () => {
    const { element, handlers } = tool('selectingEnd');
    await render(element);
    expect(screen.getByText('maps.tapSelectEnd')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'common.reset' }));
    expect(handlers.onReset).toHaveBeenCalledTimes(1);
  });

  it('holds both buttons while the section is being created', async () => {
    const { element, handlers } = tool('creating');
    await render(element);
    await fireEvent.press(screen.getByTestId('map-tool-save'));
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeDisabled();
  });

  it('names the failure in the hint and retries from the done button', async () => {
    const { element, handlers } = tool('error', {
      error: { message: 'Could not save', technicalDetails: 'engine said no' },
    });
    await render(element);
    expect(screen.getByText('Could not save')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'common.retry' }));
    expect(handlers.onDismissError).toHaveBeenCalledTimes(1);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
  });
});
