import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  SectionCreationOverlay,
  type CreationState,
} from '@/features/maps/components/SectionCreationOverlay';
import { AccessibilityInfo, Platform } from 'react-native';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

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
      expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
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
