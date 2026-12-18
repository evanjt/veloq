import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Gesture } from 'react-native-gesture-handler';
import type { SectionEncounter } from 'veloqrs';
import * as haptics from '@/shared/ui/haptics';
import { BodyPairWithLoupe } from '@/features/strength/components/BodyPairWithLoupe';
import { ChartTypeSelector } from '@/features/activity/components/ChartTypeSelector';
import { DataFieldGrid } from '@/features/recording/components/DataFieldGrid';
import { ActivitySectionsSection } from '@/features/activity/components/ActivitySectionsSection';
import type { ChartConfig } from '@/features/activity/lib/chartConfig';
import { viewBoxStroke } from '@/features/strength/lib/bodyScale';
import { bodyDiagram, stroke } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
      onPullRefresh: (handler: unknown) => handler,
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('react-native-body-highlighter', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-body-highlighter', [
    () => {
      const { View } = require('react-native');
      return {
        ...jest.requireActual('react-native-body-highlighter'),
        __esModule: true,
        default: () => <View />,
      };
    },
    () => {
      const { View } = require('react-native');
      return {
        ...jest.requireActual('react-native-body-highlighter'),
        __esModule: true,
        default: ({ scale }: { scale: number }) => (
          <View testID={scale === 0.8 * 2.5 ? 'loupe-body' : 'body'} />
        ),
      };
    },
    () => {
      const { View } = require('react-native');
      return {
        ...jest.requireActual('react-native-body-highlighter'),
        __esModule: true,
        default: (props: { data: readonly { slug?: string; styles?: unknown }[] }) => {
          received.push(props.data);
          bodyProps.push(props);
          return <View testID="body" />;
        },
      };
    },
    () => jest.requireActual('react-native-body-highlighter'),
  ])
);

jest.mock('@/features/activity/components/SectionInlinePlot', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/SectionInlinePlot',
    [
      () => ({
        SectionInlinePlot: (props: unknown) => mockSectionInlinePlot(props),
      }),
      () => jest.requireActual('@/features/activity/components/SectionInlinePlot'),
    ]
  )
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => ({ DataRangeFooter: () => null }),
    () => jest.requireActual('@/features/routes'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({ isEngineReady: () => true, getEngine: () => ({}) }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

const mockSectionInlinePlot = jest.fn((_props: unknown) => null);

type Handlers = { onStart: (e: { x: number; y: number; absoluteY: number }) => void };

function capture(kind: 'LongPress' | 'Pan'): unknown[] {
  const built: unknown[] = [];
  const real = Gesture[kind].bind(Gesture) as () => unknown;
  jest.spyOn(Gesture, kind).mockImplementation((() => {
    const gesture = real();
    built.push(gesture);
    return gesture;
  }) as never);
  return built;
}

const startOf = (built: unknown[]) =>
  (built[built.length - 1] as { handlers: Handlers }).handlers.onStart;

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
    jest.advanceTimersByTime(0);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function fired() {
  return {
    selection: (haptics.selection as jest.Mock).mock.calls.length,
    light: (haptics.light as jest.Mock).mock.calls.length,
    medium: (haptics.medium as jest.Mock).mock.calls.length,
    success: (haptics.success as jest.Mock).mock.calls.length,
  };
}

const ONE_LIGHT = { selection: 0, light: 1, medium: 0, success: 0 };

const NONE = { selection: 0, light: 0, medium: 0, success: 0 };

const SCALE = 0.8;

type LongPress = ReturnType<typeof Gesture.LongPress>;

type HandlersStrengthLoupeMount = {
  onStart: (e: { x: number; y: number }) => void;
  onEnd: () => void;
  onFinalize: () => void;
};

function captureGestures(): { press: LongPress[]; pan: LongPress[] } {
  const press: LongPress[] = [];
  const pan: LongPress[] = [];
  for (const [kind, built] of [
    ['LongPress', press],
    ['Pan', pan],
  ] as const) {
    const real = Gesture[kind].bind(Gesture) as () => LongPress;
    jest.spyOn(Gesture, kind).mockImplementation((() => {
      const gesture = real();
      built.push(gesture);
      return gesture;
    }) as never);
  }
  return { press, pan };
}

const newest = (built: LongPress[]) => built[built.length - 1];

const handlersOf = (gesture: LongPress) =>
  (gesture as unknown as { handlers: HandlersStrengthLoupeMount }).handlers;

async function settleStrengthLoupeMount(run: () => void): Promise<void> {
  await act(async () => {
    run();
    jest.advanceTimersByTime(0);
    await Promise.resolve();
  });
}

function diagram() {
  return (
    <BodyPairWithLoupe
      data={[]}
      gender="male"
      maxScale={SCALE}
      colors={['#111111']}
      onMuscleScrub={() => {}}
      tappableSlugs={new Set(['chest'])}
    />
  );
}

const mounted = (tree: Awaited<ReturnType<typeof render>>) => ({
  pair: tree.queryAllByTestId('body').length,
  loupe: tree.queryAllByTestId('loupe-body').length,
});

const received: (readonly { slug?: string; styles?: unknown }[])[] = [];

const bodyProps: Record<string, unknown>[] = [];

const DATA = [
  { slug: 'chest', intensity: 3 },
  { slug: 'biceps', intensity: 1 },
  { slug: 'abs', intensity: 2 },
] as const;

const pair = (selectedSlug: string | null) => (
  <BodyPairWithLoupe
    data={DATA as never}
    gender="male"
    maxScale={0.8}
    colors={['#111111']}
    selectedSlug={selectedSlug}
  />
);

afterAll(settleVariants);

describe('holdHaptics', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('react-native-body-highlighter', 0);
    useVariant('@/features/activity/components/SectionInlinePlot', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: a hold that the app recognises opens something under the finger: the
   * strength loupe, the field picker on a ride tile, the section scrub. Each is a long-press activation.
   *
   * Expected behaviour: each recognised hold fires exactly one light impact and no
   * other class, and a plain tap fires none.
   */

  /** The gestures of one kind the component builds, newest last. */

  /** A worklet reaches JS through `runOnJS`, which schedules rather than calls. */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('the strength loupe fires one light impact when its hold is recognised', async () => {
    const presses = capture('LongPress');
    await render(
      <BodyPairWithLoupe
        data={[]}
        gender="male"
        maxScale={0.8}
        colors={['#111111']}
        onMuscleScrub={() => {}}
        tappableSlugs={new Set(['chest'])}
      />
    );

    await settle(() => startOf(presses)({ x: 10, y: 10, absoluteY: 10 }));

    expect(fired()).toEqual(ONE_LIGHT);
  });

  describe('the chart type chips', () => {
    const available = [
      { id: 'heartrate', label: 'HR', icon: 'heart', stream: 'heartrate' },
    ] as unknown as ChartConfig[];

    async function chips() {
      const onToggle = jest.fn();
      const tree = await render(
        <ChartTypeSelector available={available} selected={['heartrate']} onToggle={onToggle} />
      );
      const chip = tree.getByTestId('chart-type-heartrate');
      return { chip, onToggle };
    }

    it('fire nothing on a hold, which opens nothing', async () => {
      const { chip, onToggle } = await chips();

      await fireEvent(chip, 'pressIn');
      await fireEvent(chip, 'longPress');

      expect(onToggle).not.toHaveBeenCalled();
      expect(fired()).toEqual(NONE);
    });

    it('fire nothing of their own on a tap', async () => {
      const { chip, onToggle } = await chips();

      await fireEvent.press(chip);

      expect(onToggle).toHaveBeenCalledWith('heartrate');
      expect(fired()).toEqual(NONE);
    });
  });

  it('a ride tile fires one light impact when its hold opens the field picker', async () => {
    const onLongPressField = jest.fn();
    const tree = await render(
      <DataFieldGrid
        fields={['speed', 'distance']}
        metrics={{
          speed: 5,
          avgSpeed: 5,
          distance: 1000,
          heartrate: 0,
          power: 0,
          cadence: 0,
          elevation: 450,
          elevationGain: 20,
          calories: 10,
          lapDistance: 1000,
          lapTime: 200,
          elapsedTime: 200,
          movingTime: 200,
        }}
        isMetric
        onLongPressField={onLongPressField}
      />
    );

    await fireEvent(tree.getByTestId('data-field-speed'), 'longPress');

    expect(onLongPressField).toHaveBeenCalledWith(0, 'speed');
    expect(fired()).toEqual(ONE_LIGHT);
  });

  it('the sections scrub fires one light impact when it lands on a row', async () => {
    const onHighlight = jest.fn();
    await render(
      <ActivitySectionsSection
        activityId="a1"
        sportType="Ride"
        encounters={[
          {
            sectionId: 'loop-1',
            sectionType: 'auto',
            sectionName: 'Quarry loop',
            direction: 'same',
            distanceMeters: 1200,
            startIndex: 0,
            lapTime: 140,
            lapPace: 2.3,
            isPr: false,
            isComplete: true,
            visitCount: 8,
            historyTimes: [],
            historyPaceMetricTexts: [],
            historyPaceImperialTexts: [],
            historyActivityIds: [],
            historyDates: [],
          } as unknown as SectionEncounter,
        ]}
        isDark={false}
        isMetric
        cacheDays={30}
        highlightedSectionId={null}
        onHighlightedSectionIdChange={onHighlight}
        removeSection={jest.fn()}
      />
    );
    // The hold starts on a row's plot, which hands its page Y to the list.
    const row = mockSectionInlinePlot.mock.calls[0]?.[0] as {
      onRowHeight: (index: number, height: number) => void;
      scrubHandlers: { start: (pageY: number) => void };
    };
    await act(() => row.onRowHeight(0, 100));

    await settle(() => row.scrubHandlers.start(50));

    expect(onHighlight).toHaveBeenCalledWith('loop-1');
    expect(fired()).toEqual(ONE_LIGHT);
  });
});

describe('strengthLoupeMount', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('react-native-body-highlighter', 1);
    useVariant('@/features/activity/components/SectionInlinePlot', 1);
    useVariant('@/features/routes', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: the strength body pair mounts four body diagrams where two are
   * drawn. The loupe pair is hidden by animating a container's opacity to zero,
   * so both copies stay mounted for the life of the tab, laid out and composited,
   * each drawn two and a half times larger than the pair on screen and clipped to
   * a 90 px circle nobody is looking through.
   *
   * Expected behaviour: the loupe pair is mounted while a scrub is live and not
   * before, and the fade out still runs before it goes.
   */

  // Tagged by the scale it is drawn at, which is what tells the loupe's copies
  // from the pair on screen.

  /**
   * The gestures the diagram builds, newest last. The long press starts a scrub
   * and the pan ends it, which is how the component composes them.
   */

  /**
   * A worklet reaches JS through `runOnJS`, which schedules rather than calls.
   * Under fake timers that schedule has to be run as well as awaited.
   */

  /** The bodies standing in the tree right now, by which pair they belong to. */

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('the centre column', () => {
    it('sits outside the tap gesture so its button takes its own press', async () => {
      const { View } = require('react-native');
      const tree = await render(
        <BodyPairWithLoupe
          data={[]}
          gender="male"
          maxScale={SCALE}
          colors={['#111111']}
          onMuscleTap={() => {}}
          tappableSlugs={new Set(['chest'])}
          centerContent={<View testID="centre-button" />}
        />
      );

      let node = tree.getByTestId('centre-button').parent;
      const insideDetector: boolean[] = [];
      while (node) {
        insideDetector.push((node.props as { gesture?: unknown }).gesture !== undefined);
        node = node.parent;
      }

      expect(insideDetector).not.toContain(true);
    });
  });

  describe('the strength loupe', () => {
    it('mounts no body of its own until a scrub starts', async () => {
      const tree = await render(diagram());

      expect(mounted(tree)).toEqual({ pair: 2, loupe: 0 });
    });

    it('mounts its pair for the scrub', async () => {
      const { press } = captureGestures();
      const tree = await render(diagram());

      await settleStrengthLoupeMount(() => handlersOf(newest(press)).onStart({ x: 10, y: 10 }));

      expect(mounted(tree)).toEqual({ pair: 2, loupe: 2 });
    });

    it('keeps them for the fade and drops them after it', async () => {
      const { press, pan } = captureGestures();
      const tree = await render(diagram());
      await settleStrengthLoupeMount(() => handlersOf(newest(press)).onStart({ x: 10, y: 10 }));

      await settleStrengthLoupeMount(() => handlersOf(newest(pan)).onEnd());
      expect(mounted(tree).loupe).toBe(2);

      await act(() => {
        jest.advanceTimersByTime(400);
      });

      expect(mounted(tree).loupe).toBe(0);
    });
  });
});

describe('strengthSelectedSlug', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('react-native-body-highlighter', 2);
    useVariant('@/features/activity/components/SectionInlinePlot', 1);
    useVariant('@/features/routes', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: a scrub across the body pair moves the selected muscle on every step.
   * Expected behaviour: the pair draws the selection stroke itself from `selectedSlug`, so
   * its caller's `data` never changes for a selection, and a step re-hands each Body only
   * the parts whose stroke changed.
   */

  beforeEach(() => {
    received.length = 0;
    bodyProps.length = 0;
  });

  describe('the body pair selection', () => {
    it('strokes only the selected part', async () => {
      await render(pair('chest'));

      const last = received[received.length - 1]!;
      expect(last.find((p) => p.slug === 'chest')?.styles).toMatchObject({
        stroke: expect.any(String),
      });
      expect(last.find((p) => p.slug === 'biceps')?.styles).toEqual({ stroke: 'none' });
    });

    it('leaves the caller data untouched', async () => {
      await render(pair('chest'));

      expect((DATA[0] as { styles?: unknown }).styles).toBeUndefined();
    });

    it('keeps an unselected part referentially stable across a scrub step', async () => {
      const tree = await render(pair('chest'));
      const before = received[received.length - 1]!.find((p) => p.slug === 'abs');

      await tree.rerender(pair('biceps'));

      const after = received[received.length - 1]!;
      expect(after.find((p) => p.slug === 'chest')?.styles).toEqual({ stroke: 'none' });
      expect(after.find((p) => p.slug === 'biceps')?.styles).toMatchObject({
        stroke: bodyDiagram.light.selectedStroke,
      });
      expect(after.find((p) => p.slug === 'abs')).toBe(before);
    });

    it('draws nothing selected for a null selection', async () => {
      await render(pair(null));

      expect(
        received[received.length - 1]!.every(
          (p) =>
            (p.styles as { stroke?: string } | undefined)?.stroke !==
            bodyDiagram.light.selectedStroke
        )
      ).toBe(true);
    });

    it('leaves a trained muscle unoutlined, so only untrained ones carry the track outline', async () => {
      await render(pair(null));

      for (const part of received[received.length - 1]!.filter((p) =>
        DATA.some((d) => d.slug === p.slug)
      )) {
        expect(part.styles).toEqual({ stroke: 'none' });
      }
    });

    it('outlines the selected part in the primary text colour at the two-point stroke', async () => {
      await render(pair('chest'));

      expect(received[received.length - 1]!.find((p) => p.slug === 'chest')?.styles).toEqual({
        stroke: bodyDiagram.light.selectedStroke,
        strokeWidth: viewBoxStroke(stroke.two, 0.8),
      });
    });

    it('draws untrained muscles in the neutral fill with the track outline', async () => {
      await render(pair(null));

      for (const props of bodyProps) {
        expect(props).toMatchObject({
          defaultFill: bodyDiagram.light.untrained,
          defaultStroke: bodyDiagram.light.untrainedStroke,
          border: bodyDiagram.light.untrainedStroke,
        });
      }
    });
  });
});

describe('the untrained fill on the real library', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('react-native-body-highlighter', 3);
    useVariant('@/features/activity/components/SectionInlinePlot', 1);
    useVariant('@/features/routes', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: the library paints a part the data does not name in the colour its drawing
   * carries, whatever default fill it is handed.
   *
   * Expected behaviour: every shape of an untrained part draws the neutral fill, so the
   * primary step reads apart from it.
   */
  it.each(['male', 'female'] as const)(
    'fills every %s shape but the trained one',
    async (gender) => {
      const tree = await render(
        <BodyPairWithLoupe
          data={[{ slug: 'chest', intensity: 1 }]}
          gender={gender}
          maxScale={0.8}
          colors={['#111111']}
        />
      );

      const paths = tree.UNSAFE_root.findAll(
        (node) => typeof node.props.d === 'string' && node.props.id !== undefined
      );
      const untrained = paths.filter((node) => node.props.id !== 'chest');
      expect(untrained.length).toBeGreaterThan(0);
      for (const node of untrained) {
        expect(node.props.fill).toBe(bodyDiagram.light.untrained);
      }
      for (const node of paths.filter((n) => n.props.id === 'chest')) {
        expect(node.props.fill).toBe('#111111');
      }
    }
  );
});
