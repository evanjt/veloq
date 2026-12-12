import React, { Profiler, useEffect } from 'react';
import { Text, Platform, View } from 'react-native';
import { fireEvent, render, act } from '@testing-library/react-native';
import { CollapsibleSection } from '@/shared/ui/CollapsibleSection';
import * as haptics from '@/shared/ui/haptics';
import { HeroNameRow } from '@/shared/ui/DetailHero';
import { useSectionCreation } from '@/features/maps/hooks/useSectionCreation';
import type { LatLng } from '@/shared/geo/polyline';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/shared/ui/pressFeedback', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/pressFeedback', [
    () => ({
      ...jest.requireActual('@/shared/ui/pressFeedback'),
      pressRipple: { borderless: false },
    }),
    () => jest.requireActual('@/shared/ui/pressFeedback'),
  ])
);

function renderSection(onToggle: (expanded: boolean) => void) {
  return render(
    <CollapsibleSection title="Gear" expanded={false} onToggle={onToggle} testID="gear-header">
      <Text>content</Text>
    </CollapsibleSection>
  );
}

const originalOS = Platform.OS;

type Node = { props: Record<string, unknown> };

function findAll(root: { findAll: (p: (n: Node) => boolean) => Node[] }, role: string) {
  return root.findAll(
    (n) => n.props.accessibilityRole === role && typeof n.props.accessibilityLabel === 'string'
  );
}

function expectSplit(root: { findAll: (p: (n: Node) => boolean) => Node[] }, label: string) {
  const buttons = findAll(root, 'button').filter((n) => typeof n.props.onPress === 'function');
  expect(buttons.length).toBeGreaterThan(0);
  expect(buttons[0]!.props.accessibilityLabel).toContain(label);

  const headings = findAll(root, 'header');
  expect(headings.length).toBeGreaterThan(0);
  for (const heading of headings) {
    expect(heading.props.onPress).toBeUndefined();
    expect(heading.props.importantForAccessibility).toBe('no');
    expect(heading.props.accessibilityLabel).toContain(label);
  }
  expect(findAll(root, 'header').some((n) => typeof n.props.onPress === 'function')).toBe(false);
}

const mockSectionCommits = jest.fn();

afterAll(settleVariants);

describe('collapsibleSectionPress', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/shared/ui/pressFeedback', 0);
  });

  /**
   * Scenario: a collapsible header shrank on touch-down and fired a haptic
   * before a scroll could take the touch, and drew no ripple on Android.
   *
   * Expected behaviour: touch-down fires nothing, a press fires one selection
   * tick and toggles, and the header passes the shared Android ripple.
   */

  // The ripple Android selects, so the header is checked against the value it
  // gets on that platform.

  // `CollapsibleSection` reaches the app barrel for `useTheme`, and the barrel
  // pulls the IAP binding in behind it.

  afterEach(() => jest.clearAllMocks());

  vaultIt('fires no haptic when a touch lands on the header', async () => {
    const { getByTestId } = await renderSection(jest.fn());

    await fireEvent(getByTestId('gear-header'), 'pressIn');
    await fireEvent(getByTestId('gear-header'), 'pressOut');

    expect(haptics.selection).not.toHaveBeenCalled();
    expect(haptics.light).not.toHaveBeenCalled();
    expect(haptics.medium).not.toHaveBeenCalled();
  });

  it('fires one selection tick and toggles on a press', async () => {
    const onToggle = jest.fn();
    const { getByTestId } = await renderSection(onToggle);

    await fireEvent.press(getByTestId('gear-header'));

    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(haptics.light).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  vaultIt('draws the shared ripple on Android', async () => {
    const { UNSAFE_root } = await renderSection(jest.fn());

    const header = UNSAFE_root.find(
      (node) => node.props.testID === 'gear-header' && 'android_ripple' in node.props
    );
    expect(header.props.android_ripple).toEqual({ borderless: false });
  });
});

vaultDescribe('CollapsibleSection', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/shared/ui/pressFeedback', 1);
  });

  describe('controlHeading', () => {
    /**
     * Scenario: a title that is also a control carried the header role on the
     * pressable itself. Android keeps one role per node, so the header role
     * displaced the button role and the control was announced as a heading with
     * nothing saying it could be activated.
     *
     * Expected behaviour: on Android the pressable is a button with its label and
     * state, and the heading is a separate node that is not pressable and not a
     * second focus stop. On iOS the header trait stays on the control.
     */

    afterEach(() => {
      Platform.OS = originalOS;
    });

    describe('a title that is also a control', () => {
      it('CollapsibleSection is a button with its state and a separate heading on Android', async () => {
        Platform.OS = 'android';
        const { UNSAFE_root } = await render(
          <CollapsibleSection
            title="Gear"
            expanded={false}
            onToggle={jest.fn()}
            testID="gear-header"
          >
            <Text>content</Text>
          </CollapsibleSection>
        );

        expectSplit(UNSAFE_root, 'Gear');
        const button = findAll(UNSAFE_root, 'button').find(
          (n) => typeof n.props.onPress === 'function'
        )!;
        expect(button.props.accessibilityState).toEqual({ expanded: false });
      });

      it('CollapsibleSection keeps the header role on the control on iOS', async () => {
        Platform.OS = 'ios';
        const { UNSAFE_root } = await render(
          <CollapsibleSection title="Gear" expanded onToggle={jest.fn()}>
            <Text>content</Text>
          </CollapsibleSection>
        );

        const pressable = findAll(UNSAFE_root, 'header').find(
          (n) => typeof n.props.onPress === 'function'
        );
        expect(pressable).toBeDefined();
      });

      it('the rename title is a button with a separate heading on Android', async () => {
        Platform.OS = 'android';
        const { UNSAFE_root } = await render(
          <HeroNameRow
            name="Route 1"
            editable={{ testIDPrefix: 'route', onStartEdit: jest.fn() }}
          />
        );

        expectSplit(UNSAFE_root, 'Route 1');
      });
    });
  });

  describe('renderTimeStateAdoption', () => {
    /**
     * Scenario: state that only mirrors a prop was written in an effect, so the
     * screen committed one frame from the old value before settling.
     *
     * Expected behaviour: the value is taken while rendering, so the first commit
     * after the prop changes already carries it. Each test records what was
     * committed rather than only what the tree settles on, because the settled
     * value was never the bug.
     */

    // `CollapsibleSection` reaches the app barrel for `useTheme`, and the barrel
    // pulls the IAP binding in behind it.

    // A render React discards before committing reaches no `Profiler`, which is
    // the whole difference being measured here: the effect form committed twice,
    // once without the children.

    describe('a collapsible section opening for the first time', () => {
      it('mounts its children on the commit that expands it', async () => {
        function Host({ expanded }: { expanded: boolean }) {
          return (
            <Profiler id="section" onRender={mockSectionCommits}>
              <CollapsibleSection title="Records" expanded={expanded} onToggle={jest.fn()}>
                <Text testID="child">content</Text>
              </CollapsibleSection>
            </Profiler>
          );
        }

        const tree = await render(<Host expanded={false} />);
        expect(tree.queryByTestId('child')).toBeNull();

        mockSectionCommits.mockClear();
        await tree.rerender(<Host expanded />);

        expect(tree.getByTestId('child')).toBeTruthy();
        expect(mockSectionCommits).toHaveBeenCalledTimes(1);
      });

      it('keeps the children mounted once it has been collapsed again', async () => {
        function Host({ expanded }: { expanded: boolean }) {
          return (
            <CollapsibleSection title="Records" expanded={expanded} onToggle={jest.fn()}>
              <Text testID="child">content</Text>
            </CollapsibleSection>
          );
        }

        const tree = await render(<Host expanded />);
        await tree.rerender(<Host expanded={false} />);
        expect(tree.getByTestId('child')).toBeTruthy();
      });
    });

    describe('entering section creation mode', () => {
      const coords: LatLng[] = [
        { latitude: -33.86, longitude: 151.2 },
        { latitude: -33.87, longitude: 151.21 },
        { latitude: -33.88, longitude: 151.22 },
      ];

      function creationProbe() {
        const commits: (number | null)[] = [];
        let tap: ((lng: number, lat: number) => boolean) | undefined;
        function Probe({ creationMode }: { creationMode: boolean }) {
          const creation = useSectionCreation({
            creationMode,
            externalCreationState: undefined,
            validCoordinates: coords,
          });
          tap = creation.handleCreationTap;
          useEffect(() => {
            commits.push(creation.startIndex);
          });
          return <View />;
        }
        return {
          commits,
          Probe,
          tapAt: (i: number) => tap?.(coords[i].longitude, coords[i].latitude),
        };
      }

      it('never commits a frame holding the previous run picks', async () => {
        const { commits, Probe, tapAt } = creationProbe();
        const tree = await render(<Probe creationMode />);

        await act(() => {
          tapAt(1);
        });
        expect(commits[commits.length - 1]).toBe(1);

        await tree.rerender(<Probe creationMode={false} />);
        commits.length = 0;
        await tree.rerender(<Probe creationMode />);

        expect(commits.length).toBeGreaterThan(0);
        expect(commits).not.toContain(1);
      });
    });
  });
});
