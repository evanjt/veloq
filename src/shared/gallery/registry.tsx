import React from 'react';
import { View } from 'react-native';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import { useTheme } from '@/shared/app';
import {
  Badge,
  BADGE_TONES,
  Button,
  ActivityCardSkeleton,
  DataTable,
  DisclosureChevron,
  ExpandMark,
  ExpandableText,
  GoldShine,
  GoldTrophy,
  InfoButton,
  WorkoutStepBar,
  Icon,
  NameText,
  RowDivider,
  SignalStatus,
  ButtonRow,
  ChartSkeleton,
  MetaLine,
  RetryButton,
  RowGroup,
  SkeletonGroup,
  SkeletonLine,
  StaticCompassArrow,
  TextSeparator,
  ToggleButton,
  ToggleButtonRow,
  Card,
  CardHeader,
  ChangeChip,
  ChartCard,
  Dot,
  Divider,
  EmptyState,
  ErrorState,
  IconButton,
  InlineNotice,
  NavRow,
  PeriodPicker,
  ProgressBar,
  Row,
  SearchBar,
  SectionTitle,
  SegmentedSwitch,
  SelectButton,
  Shimmer,
  SheetHeader,
  DatePicker,
  Spinner,
  StatTile,
  StatusLine,
  StepArrow,
  Stepper,
  Switch,
  SwitchRow,
  TextField,
  TextLink,
  Txt,
  BlockListEditor,
  BodyNotDownloaded,
  ChartReadout,
  ChromeIcon,
  CircleOptionRow,
  CollapsibleSection,
  DeviceAttribution,
  ExternalLinkRow,
  FitText,
  FloatingPill,
  FloatingPillStack,
  HeroDateLine,
  HeroNameRow,
  HeroPeek,
  HeroStatsRow,
  InlineLink,
  LanguageList,
  MapSheetToggleHandle,
  OpenSettingsButton,
  PermissionNotice,
  ProgressRow,
  SheetActions,
  StepperControl,
  TipButtons,
  TrackPreview,
} from '@/shared/ui';
import { colors, darkColors, iconSize, layout, typography } from '@/theme';
import type { ButtonSize, ButtonVariant } from '@/shared/ui';
import type { GalleryEntry, GalleryVariant } from './types';

export type { GalleryEntry };

function entry<P>(e: GalleryEntry<P>): GalleryEntry {
  return e as unknown as GalleryEntry;
}

const noop = () => undefined;

const BUTTON_VARIANTS: readonly ButtonVariant[] = ['primary', 'secondary', 'ghost', 'destructive'];
const BUTTON_SIZES: readonly ButtonSize[] = ['sm', 'md'];

type ButtonFixture = React.ComponentProps<typeof Button>;

const buttonVariants: GalleryVariant<ButtonFixture>[] = BUTTON_VARIANTS.flatMap((variant) =>
  BUTTON_SIZES.flatMap((size) => [
    { name: `${variant}-${size}`, props: { label: 'Save', onPress: noop, variant, size } },
    {
      name: `${variant}-${size}-disabled`,
      props: { label: 'Save', onPress: noop, variant, size, disabled: true },
    },
  ])
);

type StatTileFixture = React.ComponentProps<typeof StatTile>;
type EmptyStateFixture = React.ComponentProps<typeof EmptyState>;

type BadgeFixture = Omit<React.ComponentProps<typeof Badge>, 'isDark'>;
type ChangeChipFixture = Omit<React.ComponentProps<typeof ChangeChip>, 'isDark'>;

function BadgeFixtureView(props: BadgeFixture) {
  const { isDark } = useTheme();
  return <Badge {...props} isDark={isDark} />;
}

function ChangeChipFixtureView(props: ChangeChipFixture) {
  const { isDark } = useTheme();
  return <ChangeChip {...props} isDark={isDark} />;
}

function ThemedTrackPreview({
  points,
}: {
  points: React.ComponentProps<typeof TrackPreview>['points'];
}) {
  const { isDark } = useTheme();
  return <TrackPreview points={points} isDark={isDark} width={96} height={72} />;
}

function ThemedChromeIcon({ name }: { name: React.ComponentProps<typeof ChromeIcon>['name'] }) {
  const { isDark } = useTheme();
  return (
    <ChromeIcon
      name={name}
      size={iconSize.lg}
      color={isDark ? darkColors.textPrimary : colors.textPrimary}
    />
  );
}

function ToggleHandleFixture({ initial, label }: { initial: boolean; label: string }) {
  const [expanded, setExpanded] = React.useState(initial);
  return <MapSheetToggleHandle expanded={expanded} onChange={setExpanded} label={label} />;
}

function CollapsibleFixture({
  initial,
  ...rest
}: { initial: boolean } & Omit<
  React.ComponentProps<typeof CollapsibleSection>,
  'expanded' | 'onToggle' | 'children'
>) {
  const [expanded, setExpanded] = React.useState(initial);
  return (
    <CollapsibleSection {...rest} expanded={expanded} onToggle={setExpanded}>
      <Txt>The content of the section.</Txt>
    </CollapsibleSection>
  );
}

type CircleChoice = 'light' | 'dark' | 'system';

function CircleOptionFixture({ initial }: { initial: CircleChoice }) {
  const [value, setValue] = React.useState<CircleChoice>(initial);
  const swatch = (fill: string) =>
    function Swatch(size: number) {
      return (
        <View
          style={{
            width: size,
            height: size,
            borderRadius: layout.borderRadiusFull,
            backgroundColor: fill,
          }}
        />
      );
    };
  return (
    <CircleOptionRow
      value={value}
      onValueChange={setValue}
      maxSize={64}
      options={[
        { value: 'light', label: 'Light', render: swatch(colors.surface) },
        { value: 'dark', label: 'Dark', render: swatch(darkColors.surface) },
        { value: 'system', label: 'System', render: swatch(colors.textSecondary) },
      ]}
    />
  );
}

type BlockFixtureItem = React.ComponentProps<typeof BlockListEditor>['items'][number];

function BlockListFixture({
  initial,
  reorder,
}: {
  initial: readonly BlockFixtureItem[];
  reorder?: boolean;
}) {
  const [items, setItems] = React.useState(initial);
  return (
    <BlockListEditor
      items={items}
      reorder={reorder}
      onChange={(next) =>
        setItems(
          next.map((choice) => ({
            ...(initial.find((item) => item.id === choice.id) as BlockFixtureItem),
            shown: choice.shown,
          }))
        )
      }
    />
  );
}

const BLOCKS: readonly BlockFixtureItem[] = [
  { id: 'summary', label: 'Summary', shown: true, anchor: true },
  { id: 'zones', label: 'Zones', shown: true, anchor: false },
  { id: 'laps', label: 'Laps', shown: false, anchor: false },
];

const TRACK_POINTS = [
  { x: 0, y: 0.8 },
  { x: 0.25, y: 0.3 },
  { x: 0.5, y: 0.6 },
  { x: 0.75, y: 0.1 },
  { x: 1, y: 0.5 },
];

const HERO_STATS = [
  { text: '42.2 km', label: 'Distance: 42.2 km' },
  { text: '1:32:10', label: 'Moving time: 1:32:10' },
  { text: '640 m', label: 'Climbing: 640 m' },
];

const LONG_LABEL =
  'A label long enough that it has to wrap onto a second and a third line on a narrow phone';

type RowFixture = { label: string; value?: string; disabled?: boolean };
type NavRowFixture = React.ComponentProps<typeof NavRow>;
type SwitchRowFixture = Omit<React.ComponentProps<typeof SwitchRow>, 'onValueChange'>;
type CardFixture = { variant: React.ComponentProps<typeof Card>['variant']; highlighted?: boolean };
type CardHeaderFixture = React.ComponentProps<typeof CardHeader>;
type ChartCardFixture = React.ComponentProps<typeof ChartCard>;
type NoticeFixture = Pick<
  React.ComponentProps<typeof InlineNotice>,
  'tone' | 'title' | 'detail'
> & {
  dismissible?: boolean;
};
type ErrorStateFixture = Pick<React.ComponentProps<typeof ErrorState>, 'variant' | 'error'>;
type SegmentedFixture = {
  value: 'week' | 'month' | 'year';
  withCounts?: boolean;
  withDisabled?: boolean;
};
type StepperFixture = { value: number; min: number; max: number };
type TextFieldFixture = Partial<React.ComponentProps<typeof TextField>>;
type ShimmerFixture = React.ComponentProps<typeof Shimmer>;
type ButtonRowFixture = { actions: React.ComponentProps<typeof ButtonRow>['actions'] };
type SheetHeaderFixture = Omit<React.ComponentProps<typeof SheetHeader>, 'onClose' | 'onCancel'> & {
  closable?: boolean;
  cancellable?: boolean;
};
type SwitchFixture = { value: boolean; disabled?: boolean };
type TextFixture = React.ComponentProps<typeof Txt>;
type SelectFixture = { value: 'metric' | 'imperial' | null; disabled?: boolean };
type PeriodFixture = { value: 'week' | 'month' };
type ProgressFixture = { done: number; total: number; label?: string };
type StatusLineFixture = React.ComponentProps<typeof StatusLine>;
type TextLinkFixture = Omit<React.ComponentProps<typeof TextLink>, 'onPress'>;
type IconButtonFixture = { variant?: ButtonVariant; disabled?: boolean; selected?: boolean };
type StepArrowFixture = { direction: 'previous' | 'next' };
type SearchFixture = { value: string };
type SectionTitleFixture = React.ComponentProps<typeof SectionTitle>;
type SpinnerFixture = React.ComponentProps<typeof Spinner>;
type InfoButtonFixture = { title: string; message: string };
type GoldTrophyFixture = { size: number; shine?: boolean | undefined };
type GoldShineFixture = { mark: 'trophy' | 'record' };
type WorkoutStepBarFixture = React.ComponentProps<typeof WorkoutStepBar>;
type DotFixture = React.ComponentProps<typeof Dot> & { secondary?: boolean };
type HeroNameRowProps = React.ComponentProps<typeof HeroNameRow>;
type HeroNameRowFixture = Omit<HeroNameRowProps, 'icon'> & {
  icon?: { name: Extract<NonNullable<HeroNameRowProps['icon']>, { name: unknown }>['name'] };
};

function secondaryInk(isDark: boolean): string {
  return isDark ? darkColors.textSecondary : colors.textSecondary;
}

function DotFixtureView({ secondary, ...props }: DotFixture) {
  const { isDark } = useTheme();
  return <Dot {...props} color={secondary ? secondaryInk(isDark) : props.color} />;
}

function HeroNameRowFixtureView({ icon, ...props }: HeroNameRowFixture) {
  const { isDark } = useTheme();
  return (
    <HeroNameRow
      {...props}
      {...(icon ? { icon: { name: icon.name, color: secondaryInk(isDark) } } : {})}
      onSurface
    />
  );
}

const SEGMENT_OPTIONS = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const;

const SELECT_OPTIONS = [
  { value: 'metric', label: 'Metric' },
  { value: 'imperial', label: 'Imperial' },
] as const;

const PERIOD_OPTIONS = [
  { id: 'week', labelKey: 'common.retry' },
  { id: 'month', labelKey: 'common.retry' },
] as const;

const NOTICE_TONES = ['error', 'warning', 'info', 'neutral'] as const;

/** The one list of what the gallery shows. */
const sharedEntries: GalleryEntry[] = [
  entry<ButtonFixture>({
    id: 'button',
    title: 'Button',
    source: 'src/shared/ui/Button.tsx',
    render: (props) => <Button {...props} />,
    variants: buttonVariants,
  }),
  entry<StatTileFixture>({
    id: 'stat-tile',
    title: 'StatTile',
    source: 'src/shared/ui/StatTile.tsx',
    render: (props) => <StatTile {...props} />,
    variants: [
      { name: 'stacked-md', props: { label: 'Distance', value: '42.2', unit: 'km' } },
      {
        name: 'inline-sm',
        props: { label: 'Time', value: '1:02:10', size: 'sm', layout: 'inline' },
      },
      { name: 'row', props: { label: 'Average power', value: '215', unit: 'W', layout: 'row' } },
      { name: 'hero', props: { label: 'Elevation', value: '1,240', unit: 'm', size: 'hero' } },
    ],
  }),
  entry<EmptyStateFixture>({
    id: 'empty-state',
    title: 'EmptyState',
    source: 'src/shared/ui/EmptyState.tsx',
    render: (props) => <EmptyState {...props} />,
    variants: [
      {
        name: 'screen',
        props: {
          icon: 'bike',
          title: 'No rides yet',
          description: 'Rides appear here after the first sync.',
        },
      },
      {
        name: 'screen-action',
        props: {
          icon: 'bike',
          title: 'No rides yet',
          actionLabel: 'Sync now',
          onAction: noop,
        },
      },
      { name: 'compact', props: { variant: 'compact', icon: 'bike', title: 'No rides yet' } },
      { name: 'inline', props: { variant: 'inline', title: 'Nothing to show' } },
      { name: 'chart', props: { variant: 'chart', title: 'No data in this range' } },
    ],
  }),
  entry<ButtonRowFixture>({
    id: 'button-row',
    title: 'ButtonRow',
    source: 'src/shared/ui/ButtonRow.tsx',
    render: ({ actions }) => <ButtonRow actions={actions} />,
    variants: [
      {
        name: 'pair',
        props: {
          actions: [
            { label: 'Cancel', onPress: noop, variant: 'secondary' },
            { label: 'Save', onPress: noop },
          ],
        },
      },
      {
        name: 'long-labels-stack',
        props: {
          actions: [
            { label: 'Review the suggested sections', onPress: noop, variant: 'secondary' },
            { label: 'Keep every detected section', onPress: noop },
          ],
        },
      },
    ],
  }),
  entry<RowFixture>({
    id: 'row',
    title: 'Row',
    source: 'src/shared/ui/Row.tsx',
    render: ({ label, value, disabled }) => (
      <Row
        behaviour="navigate"
        accessibilityLabel={label}
        onPress={noop}
        value={value}
        disabled={disabled}
      >
        <Txt>{label}</Txt>
      </Row>
    ),
    variants: [
      { name: 'short', props: { label: 'Units' } },
      { name: 'value', props: { label: 'Units', value: 'Metric' } },
      { name: 'long-wrapping', props: { label: LONG_LABEL, value: 'On' } },
      { name: 'disabled', props: { label: 'Units', value: 'Metric', disabled: true } },
    ],
  }),
  entry<NavRowFixture>({
    id: 'nav-row',
    title: 'NavRow',
    source: 'src/shared/ui/NavRow.tsx',
    render: (props) => <NavRow {...props} />,
    variants: [
      { name: 'short', props: { icon: 'cog', title: 'Settings', onPress: noop } },
      {
        name: 'subtitle',
        props: {
          icon: 'cog',
          title: 'Settings',
          subtitle: 'Units, theme and language',
          onPress: noop,
        },
      },
      {
        name: 'long-wrapping',
        props: { icon: 'cog', title: LONG_LABEL, subtitle: LONG_LABEL, onPress: noop },
      },
      {
        name: 'warning',
        props: { icon: 'alert', title: 'Storage is full', tone: 'warning', onPress: noop },
      },
      {
        name: 'disabled',
        props: { icon: 'cog', title: 'Settings', disabled: true, onPress: noop },
      },
    ],
  }),
  entry<SwitchRowFixture>({
    id: 'switch-row',
    title: 'SwitchRow',
    source: 'src/shared/ui/SwitchRow.tsx',
    render: (props) => <SwitchRow {...props} onValueChange={noop} />,
    variants: [
      { name: 'on', props: { title: 'Sync on mobile data', value: true } },
      {
        name: 'off-description',
        props: { title: 'Sync on mobile data', description: 'Uses your data plan.', value: false },
      },
      { name: 'long-wrapping', props: { title: LONG_LABEL, description: LONG_LABEL, value: true } },
      { name: 'disabled', props: { title: 'Sync on mobile data', value: true, disabled: true } },
    ],
  }),
  entry<SwitchFixture>({
    id: 'switch',
    title: 'Switch',
    source: 'src/shared/ui/Switch.tsx',
    render: ({ value, disabled }) => (
      <Switch value={value} onValueChange={noop} disabled={disabled} accessibilityLabel="Option" />
    ),
    variants: [
      { name: 'on', props: { value: true } },
      { name: 'off', props: { value: false } },
      { name: 'disabled', props: { value: true, disabled: true } },
    ],
  }),
  entry<CardFixture>({
    id: 'card',
    title: 'Card',
    source: 'src/shared/ui/Card.tsx',
    render: ({ variant, highlighted }) => (
      <Card variant={variant} {...(highlighted ? { highlighted } : {})} title="Weekly load">
        <Txt>420 training load across 5 rides.</Txt>
      </Card>
    ),
    variants: [
      { name: 'flat', props: { variant: 'flat' } },
      { name: 'raised', props: { variant: 'raised' } },
      { name: 'tinted', props: { variant: 'tinted' } },
      { name: 'floating', props: { variant: 'floating' } },
      { name: 'highlighted', props: { variant: 'raised', highlighted: true } },
    ],
  }),
  entry<CardHeaderFixture>({
    id: 'card-header',
    title: 'CardHeader',
    source: 'src/shared/ui/CardHeader.tsx',
    render: (props) => <CardHeader {...props} />,
    variants: [
      { name: 'title', props: { title: 'Fitness' } },
      { name: 'subtitle', props: { title: 'Fitness', subtitle: 'Last 42 days' } },
      { name: 'value-up', props: { title: 'Fitness', value: '58', trend: { direction: 'up' } } },
      {
        name: 'value-down',
        props: { title: 'Fitness', value: '51', trend: { direction: 'down' } },
      },
      {
        name: 'value-flat',
        props: { title: 'Fitness', value: '55', trend: { direction: 'flat' } },
      },
      { name: 'long-title', props: { title: LONG_LABEL, value: '58' } },
    ],
  }),
  entry<ChartCardFixture>({
    id: 'chart-card',
    title: 'ChartCard',
    source: 'src/shared/ui/ChartCard.tsx',
    render: (props) => (
      <ChartCard {...props}>
        <Shimmer height={120} animated={false} />
      </ChartCard>
    ),
    variants: [
      {
        name: 'flat',
        props: { blockId: 'gallery-flat', title: 'Fitness', subtitle: 'Last 42 days' },
      },
      { name: 'tinted', props: { blockId: 'gallery-tinted', title: 'Fitness', variant: 'tinted' } },
      {
        name: 'headline',
        props: {
          blockId: 'gallery-headline',
          title: 'Fitness',
          headline: { label: 'Fitness', value: '58' },
        },
      },
      {
        name: 'value-up',
        props: {
          blockId: 'gallery-value-up',
          title: 'Fitness',
          value: '58',
          trend: { direction: 'up' },
        },
      },
    ],
  }),
  entry<NoticeFixture>({
    id: 'inline-notice',
    title: 'InlineNotice',
    source: 'src/shared/ui/InlineNotice.tsx',
    render: ({ tone, title, detail, dismissible }) => (
      <InlineNotice
        tone={tone}
        icon="information"
        title={title}
        {...(detail ? { detail } : {})}
        {...(dismissible ? { onDismiss: noop } : {})}
        announce={false}
      />
    ),
    variants: [
      ...NOTICE_TONES.map((tone) => ({
        name: tone,
        props: { tone, title: 'Sync paused', detail: 'It resumes on Wi-Fi.' },
      })),
      {
        name: 'dismissible',
        props: { tone: 'info', title: 'New sections found', dismissible: true },
      },
      { name: 'long-wrapping', props: { tone: 'warning', title: LONG_LABEL, detail: LONG_LABEL } },
    ],
  }),
  entry<ErrorStateFixture>({
    id: 'error-state',
    title: 'ErrorState',
    source: 'src/shared/ui/ErrorState.tsx',
    render: ({ variant, error }) => (
      <ErrorState {...(variant ? { variant } : {})} error={error} onRetry={noop} />
    ),
    variants: [
      { name: 'screen', props: { error: new Error('failed') } },
      { name: 'inline', props: { variant: 'inline', error: new Error('failed') } },
    ],
  }),
  entry<SegmentedFixture>({
    id: 'segmented-switch',
    title: 'SegmentedSwitch',
    source: 'src/shared/ui/SegmentedSwitch.tsx',
    render: ({ value, withCounts, withDisabled }) => (
      <SegmentedSwitch
        testID="gallery-segmented"
        value={value}
        onChange={noop}
        options={SEGMENT_OPTIONS.map((o, i) => ({
          ...o,
          ...(withCounts ? { count: (i + 1) * 4 } : {}),
          ...(withDisabled && i === SEGMENT_OPTIONS.length - 1 ? { disabled: true } : {}),
        }))}
      />
    ),
    variants: [
      { name: 'first', props: { value: 'week' } },
      { name: 'last', props: { value: 'year' } },
      { name: 'counts', props: { value: 'month', withCounts: true } },
      { name: 'disabled', props: { value: 'week', withDisabled: true } },
    ],
  }),
  entry<PeriodFixture>({
    id: 'period-picker',
    title: 'PeriodPicker',
    source: 'src/shared/ui/PeriodPicker.tsx',
    render: ({ value }) => (
      <PeriodPicker
        testID="gallery-period"
        value={value}
        onChange={noop}
        options={PERIOD_OPTIONS}
      />
    ),
    variants: [
      { name: 'first', props: { value: 'week' } },
      { name: 'second', props: { value: 'month' } },
    ],
  }),
  entry<SelectFixture>({
    id: 'select-button',
    title: 'SelectButton',
    source: 'src/shared/ui/SelectButton.tsx',
    render: ({ value, disabled }) => (
      <SelectButton
        value={value}
        options={SELECT_OPTIONS}
        onChange={noop}
        accessibilityLabel="Units"
        unmatchedLabel="Mixed"
        {...(disabled ? { disabled } : {})}
      />
    ),
    variants: [
      { name: 'selected', props: { value: 'metric' } },
      { name: 'unmatched', props: { value: null } },
      { name: 'disabled', props: { value: 'metric', disabled: true } },
    ],
  }),
  entry<{ stepped: boolean }>({
    id: 'date-picker',
    title: 'DatePicker',
    source: 'src/shared/ui/DatePicker.tsx',
    render: ({ stepped }) => (
      <DatePicker
        chosen="2026-12-25"
        first="2026-12-10"
        last="2027-06-30"
        stepped={stepped}
        onPick={noop}
      />
    ),
    variants: [
      { name: 'grid', props: { stepped: false } },
      { name: 'stepped', props: { stepped: true } },
    ],
  }),
  entry<StepperFixture>({
    id: 'stepper',
    title: 'Stepper',
    source: 'src/shared/ui/Stepper.tsx',
    render: ({ value, min, max }) => (
      <Stepper
        accessibilityLabel="Reps"
        decrementLabel="Fewer reps"
        incrementLabel="More reps"
        value={value}
        min={min}
        max={max}
        scale={{ perStored: 1, step: 1 }}
        format={String}
        onChange={noop}
      />
    ),
    variants: [
      { name: 'middle', props: { value: 8, min: 1, max: 20 } },
      { name: 'at-min', props: { value: 1, min: 1, max: 20 } },
      { name: 'at-max', props: { value: 20, min: 1, max: 20 } },
    ],
  }),
  entry<TextFieldFixture>({
    id: 'text-field',
    title: 'TextField',
    source: 'src/shared/ui/TextField.tsx',
    render: (props) => <TextField label="Name" value="" onChangeText={noop} {...props} />,
    variants: [
      { name: 'empty', props: {} },
      { name: 'filled', props: { value: 'Morning loop' } },
      {
        name: 'unit-hint',
        props: { label: 'Weight', value: '72', unit: 'kg', hint: 'Used for power per kilogram.' },
      },
      { name: 'error', props: { value: 'abc', error: 'Enter a number.' } },
      { name: 'required', props: { required: true } },
    ],
  }),
  entry<SearchFixture>({
    id: 'search-bar',
    title: 'SearchBar',
    source: 'src/shared/ui/SearchBar.tsx',
    render: ({ value }) => (
      <SearchBar value={value} onChangeText={noop} placeholder="Search rides" />
    ),
    variants: [
      { name: 'empty', props: { value: '' } },
      { name: 'filled', props: { value: 'Sunday' } },
    ],
  }),
  entry<BadgeFixture>({
    id: 'badge',
    title: 'Badge',
    source: 'src/shared/ui/Badge.tsx',
    render: (props) => <BadgeFixtureView {...props} />,
    variants: [
      ...BADGE_TONES.map((tone) => ({ name: tone, props: { tone, text: 3 } })),
      { name: 'small', props: { tone: 'record', text: 'PR', size: 'sm' } },
      { name: 'icon', props: { tone: 'positive', text: '+4%', icon: 'arrow-up' } },
    ],
  }),
  entry<ChangeChipFixture>({
    id: 'change-chip',
    title: 'ChangeChip',
    source: 'src/shared/ui/ChangeChip.tsx',
    render: (props) => <ChangeChipFixtureView {...props} />,
    variants: [
      {
        name: 'up-improved',
        props: { text: '+4 W', trend: { direction: 'up', verdict: 'improved' } },
      },
      {
        name: 'down-declined',
        props: { text: '-3 W', trend: { direction: 'down', verdict: 'declined' } },
      },
      { name: 'flat', props: { text: '0 W', trend: { direction: 'flat', verdict: 'flat' } } },
      { name: 'moved', props: { text: '+2 m', trend: { direction: 'up', verdict: 'moved' } } },
      { name: 'unjudged', props: { text: '12 km' } },
    ],
  }),
  entry<ShimmerFixture>({
    id: 'shimmer',
    title: 'Shimmer',
    source: 'src/shared/ui/Shimmer.tsx',
    render: (props) => <Shimmer {...props} />,
    variants: [
      { name: 'line', props: { height: 16, animated: false } },
      { name: 'block', props: { height: 120, animated: false } },
      { name: 'narrow', props: { width: 96, height: 16, animated: false } },
    ],
  }),
  entry<SheetHeaderFixture>({
    id: 'sheet-header',
    title: 'SheetHeader',
    source: 'src/shared/ui/SheetHeader.tsx',
    render: ({ closable, cancellable, ...rest }) => (
      <SheetHeader
        {...rest}
        {...(closable ? { onClose: noop } : {})}
        {...(cancellable ? { onCancel: noop } : {})}
      />
    ),
    variants: [
      { name: 'title-close', props: { title: 'Filters', closable: true } },
      { name: 'subtitle', props: { title: 'Filters', subtitle: '3 active', closable: true } },
      {
        name: 'cancel-confirm',
        props: {
          title: 'Rename ride',
          cancellable: true,
          confirm: { label: 'Save', onPress: noop },
        },
      },
      {
        name: 'confirm-disabled',
        props: {
          title: 'Rename ride',
          cancellable: true,
          confirm: { label: 'Save', onPress: noop, disabled: true },
        },
      },
      { name: 'long-title', props: { title: LONG_LABEL, closable: true } },
    ],
  }),
  entry<TextFixture>({
    id: 'txt',
    title: 'Txt',
    source: 'src/shared/ui/Txt.tsx',
    render: (props) => <Txt {...props} />,
    variants: [
      { name: 'body', props: { children: 'Body text' } },
      { name: 'secondary', props: { tone: 'secondary', children: 'Secondary text' } },
      { name: 'tertiary', props: { tone: 'tertiary', children: 'Tertiary text' } },
      { name: 'accent', props: { tone: 'accent', children: 'Accent text' } },
      { name: 'danger', props: { tone: 'danger', children: 'Danger text' } },
      { name: 'caption', props: { role: 'caption', children: 'Caption text' } },
    ],
  }),
  entry<SectionTitleFixture>({
    id: 'section-title',
    title: 'SectionTitle',
    source: 'src/shared/ui/SectionTitle.tsx',
    render: (props) => <SectionTitle {...props} />,
    variants: [
      { name: 'screen', props: { level: 'screen', children: 'Activities' } },
      { name: 'section', props: { level: 'section', children: 'This week' } },
      { name: 'group', props: { level: 'group', children: 'Display' } },
    ],
  }),
  entry<StatusLineFixture>({
    id: 'status-line',
    title: 'StatusLine',
    source: 'src/shared/ui/StatusLine.tsx',
    render: (props) => <StatusLine {...props} />,
    variants: (['neutral', 'success', 'warning', 'error'] as const).map((tone) => ({
      name: tone,
      props: { tone, message: 'Synced 12 activities' } as StatusLineFixture,
    })),
  }),
  entry<ProgressFixture>({
    id: 'progress-bar',
    title: 'ProgressBar',
    source: 'src/shared/ui/ProgressRow.tsx',
    render: (props) => <ProgressBar {...props} />,
    variants: [
      { name: 'start', props: { done: 0, total: 40, label: 'Downloading' } },
      { name: 'half', props: { done: 20, total: 40, label: 'Downloading' } },
      { name: 'complete', props: { done: 40, total: 40, label: 'Downloading' } },
    ],
  }),
  entry<InfoButtonFixture>({
    id: 'info-button',
    title: 'InfoButton',
    source: 'src/shared/ui/InfoButton.tsx',
    render: ({ title, message }) => (
      <InfoButton testID="gallery-info-button" title={title} message={message} />
    ),
    variants: [
      {
        name: 'default',
        props: { title: 'Training load', message: 'A weighted sum of recent effort.' },
      },
    ],
  }),
  entry<GoldShineFixture>({
    id: 'gold-shine',
    title: 'GoldShine',
    source: 'src/shared/ui/GoldShine.tsx',
    render: ({ mark }) => (
      <GoldShine>
        <Icon name={mark === 'trophy' ? 'trophy' : 'star'} size={iconSize.lg} />
      </GoldShine>
    ),
    variants: [
      { name: 'trophy', props: { mark: 'trophy' } },
      { name: 'star', props: { mark: 'record' } },
    ],
  }),
  entry<GoldTrophyFixture>({
    id: 'gold-trophy',
    title: 'GoldTrophy',
    source: 'src/shared/ui/GoldTrophy.tsx',
    render: ({ size, shine }) => <GoldTrophy size={size} shine={shine} />,
    variants: [
      { name: 'medium', props: { size: iconSize.md } },
      { name: 'small', props: { size: iconSize.sm } },
      { name: 'still', props: { size: iconSize.md, shine: false } },
    ],
  }),
  entry<WorkoutStepBarFixture>({
    id: 'workout-step-bar',
    title: 'WorkoutStepBar',
    source: 'src/shared/ui/WorkoutStepBar.tsx',
    render: (props) => <WorkoutStepBar {...props} />,
    variants: [
      {
        name: 'intervals',
        props: {
          blocks: [
            { seconds: 600, zone: 2, rest: false },
            { seconds: 240, zone: 5, rest: false },
            { seconds: 120, rest: true },
            { seconds: 240, zone: 5, rest: false },
            { seconds: 600, zone: 1, rest: false },
          ],
        },
      },
      {
        name: 'current-step',
        props: {
          current: 1,
          blocks: [
            { seconds: 600, zone: 2, rest: false },
            { seconds: 240, zone: 5, rest: false },
            { seconds: 600, zone: 1, rest: false },
          ],
        },
      },
    ],
  }),
  entry<SpinnerFixture>({
    id: 'spinner',
    title: 'Spinner',
    source: 'src/shared/ui/Spinner.tsx',
    render: (props) => <Spinner {...props} />,
    variants: [
      { name: 'small', props: { size: 'small', label: 'Loading' } },
      { name: 'large', props: { size: 'large', label: 'Loading' } },
    ],
  }),
  entry<TextLinkFixture>({
    id: 'text-link',
    title: 'TextLink',
    source: 'src/shared/ui/TextLink.tsx',
    render: (props) => <TextLink {...props} onPress={noop} />,
    variants: [
      { name: 'body-small', props: { label: 'Learn more', size: 'bodySmall' } },
      { name: 'bold', props: { label: 'Learn more', size: 'bodySmallBold' } },
      { name: 'caption', props: { label: 'Learn more', size: 'caption' } },
      {
        name: 'icon-trailing',
        props: { label: 'Open settings', icon: 'open-in-new', iconPosition: 'trailing' },
      },
    ],
  }),
  entry<IconButtonFixture>({
    id: 'icon-button',
    title: 'IconButton',
    source: 'src/shared/ui/IconButton.tsx',
    render: ({ variant, disabled, selected }) => (
      <IconButton
        accessibilityLabel="Share"
        onPress={noop}
        {...(variant ? { variant } : {})}
        disabled={disabled ?? false}
        {...(selected ? { selected } : {})}
      >
        <IconButton.Glyph name="share-variant" />
      </IconButton>
    ),
    variants: [
      { name: 'ghost', props: {} },
      { name: 'selected', props: { selected: true } },
      { name: 'disabled', props: { disabled: true } },
    ],
  }),
  entry<StepArrowFixture>({
    id: 'step-arrow',
    title: 'StepArrow',
    source: 'src/shared/ui/StepArrow.tsx',
    render: ({ direction }) => (
      <StepArrow
        direction={direction}
        accessibilityLabel={direction === 'next' ? 'Next week' : 'Previous week'}
        onPress={noop}
      />
    ),
    variants: [
      { name: 'previous', props: { direction: 'previous' } },
      { name: 'next', props: { direction: 'next' } },
    ],
  }),
  entry<DotFixture>({
    id: 'dot',
    title: 'Dot',
    source: 'src/shared/ui/Dot.tsx',
    render: (props) => <DotFixtureView {...props} />,
    variants: [
      { name: 'sm', props: { color: undefined, secondary: true, size: 'sm' } },
      { name: 'unset', props: { color: undefined } },
    ],
  }),
  entry<{ inset: 'icon' | 'edge' | 'none' }>({
    id: 'divider',
    title: 'Divider',
    source: 'src/shared/ui/Divider.tsx',
    render: ({ inset }) => (
      <View style={{ width: '100%' }}>
        <Divider inset={inset} />
      </View>
    ),
    variants: [
      { name: 'none', props: { inset: 'none' } },
      { name: 'icon', props: { inset: 'icon' } },
      { name: 'edge', props: { inset: 'edge' } },
    ],
  }),
  entry<React.ComponentProps<typeof ToggleButton>>({
    id: 'toggle-button',
    title: 'ToggleButton',
    source: 'src/shared/ui/Button.tsx',
    render: (props) => <ToggleButton {...props} />,
    variants: [
      { name: 'unselected', props: { label: 'Ride', onPress: noop } },
      { name: 'selected', props: { label: 'Ride', onPress: noop, selected: true } },
      { name: 'disabled', props: { label: 'Ride', onPress: noop, disabled: true } },
    ],
  }),
  entry<{ value: 'ride' | 'run' | 'swim' }>({
    id: 'toggle-button-row',
    title: 'ToggleButtonRow',
    source: 'src/shared/ui/Button.tsx',
    render: ({ value }) => (
      <ToggleButtonRow
        value={value}
        onValueChange={noop}
        options={[
          { value: 'ride', label: 'Ride' },
          { value: 'run', label: 'Run' },
          { value: 'swim', label: 'Swim' },
        ]}
      />
    ),
    variants: [
      { name: 'first', props: { value: 'ride' } },
      { name: 'last', props: { value: 'swim' } },
    ],
  }),
  entry<{ family: string }>({
    id: 'sport-icon-row',
    title: 'SportIconRow',
    source: 'src/shared/ui/SportIconRow.tsx',
    render: ({ family }) => (
      <SportIconRow
        named
        cells={[
          { family: 'Ride', label: 'filters.cycling' },
          { family: 'Run', label: 'filters.running' },
          { family: 'Water', label: 'filters.swimming' },
        ]}
        selected={new Set([family])}
        onToggle={noop}
      />
    ),
    variants: [
      { name: 'ride', props: { family: 'Ride' } },
      { name: 'run', props: { family: 'Run' } },
      { name: 'water', props: { family: 'Water' } },
    ],
  }),
  entry<{ onPress: () => void }>({
    id: 'retry-button',
    title: 'RetryButton',
    source: 'src/shared/ui/ErrorState.tsx',
    render: ({ onPress }) => <RetryButton onPress={onPress} />,
    variants: [{ name: 'default', props: { onPress: noop } }],
  }),
  entry<{ rows: number }>({
    id: 'row-group',
    title: 'RowGroup',
    source: 'src/shared/ui/RowGroup.tsx',
    render: ({ rows }) => (
      <View style={{ width: '100%' }}>
        <RowGroup>
          {Array.from({ length: rows }, (_, i) => (
            <Row key={i}>
              <Txt>{`Row ${i + 1}`}</Txt>
            </Row>
          ))}
        </RowGroup>
      </View>
    ),
    variants: [
      { name: 'two', props: { rows: 2 } },
      { name: 'four', props: { rows: 4 } },
    ],
  }),
  entry<React.ComponentProps<typeof MetaLine>>({
    id: 'meta-line',
    title: 'MetaLine',
    source: 'src/shared/ui/Txt.tsx',
    render: (props) => <MetaLine {...props} />,
    variants: [
      { name: 'short', props: { children: '12 Mar, 07:40' } },
      { name: 'long-wrapping', props: { children: LONG_LABEL } },
    ],
  }),
  entry<React.ComponentProps<typeof TextSeparator>>({
    id: 'text-separator',
    title: 'TextSeparator',
    source: 'src/shared/ui/TextSeparator.tsx',
    render: (props) => <TextSeparator {...props} />,
    variants: [{ name: 'dot', props: { mark: 'dot' } }],
  }),
  entry<React.ComponentProps<typeof StaticCompassArrow>>({
    id: 'static-compass-arrow',
    title: 'StaticCompassArrow',
    source: 'src/shared/ui/CompassArrow.tsx',
    render: (props) => <StaticCompassArrow {...props} />,
    variants: [
      { name: 'north', props: { bearing: 0 } },
      { name: 'east', props: { bearing: 90 } },
      { name: 'large', props: { bearing: 225, size: 48 } },
    ],
  }),
  entry<{ width: number }>({
    id: 'skeleton-line',
    title: 'SkeletonLine',
    source: 'src/shared/ui/Shimmer.tsx',
    render: ({ width }) => (
      <SkeletonGroup>
        <SkeletonLine text={typography.body} width={width} animated={false} />
      </SkeletonGroup>
    ),
    variants: [
      { name: 'wide', props: { width: 240 } },
      { name: 'narrow', props: { width: 96 } },
    ],
  }),
  entry<Record<string, never>>({
    id: 'skeleton-group',
    title: 'SkeletonGroup',
    source: 'src/shared/ui/Shimmer.tsx',
    render: () => (
      <SkeletonGroup>
        <SkeletonLine text={typography.body} animated={false} />
        <SkeletonLine text={typography.caption} width={120} animated={false} />
      </SkeletonGroup>
    ),
    variants: [{ name: 'two-lines', props: {} }],
  }),
  entry<Record<string, never>>({
    id: 'activity-card-skeleton',
    title: 'ActivityCardSkeleton',
    source: 'src/shared/ui/Shimmer.tsx',
    render: () => <ActivityCardSkeleton />,
    variants: [{ name: 'default', props: {} }],
  }),
  entry<React.ComponentProps<typeof ChartSkeleton>>({
    id: 'chart-skeleton',
    title: 'ChartSkeleton',
    source: 'src/shared/ui/Shimmer.tsx',
    render: (props) => <ChartSkeleton {...props} />,
    variants: [
      { name: 'with-header', props: { animated: false } },
      { name: 'plot-only', props: { animated: false, header: false } },
    ],
  }),
  entry<React.ComponentProps<typeof Icon>>({
    id: 'icon',
    title: 'Icon',
    source: 'src/shared/ui/Icon.tsx',
    render: (props) => <Icon {...props} />,
    variants: [
      { name: 'md', props: { name: 'bike', size: 24 } },
      { name: 'labelled', props: { name: 'bike', size: 24, accessibilityLabel: 'Ride' } },
    ],
  }),
  entry<Record<string, never>>({
    id: 'expand-mark',
    title: 'ExpandMark',
    source: 'src/shared/ui/ExpandMark.tsx',
    render: () => (
      <View style={{ width: 96, height: 64 }}>
        <ExpandMark />
      </View>
    ),
    variants: [{ name: 'corner', props: {} }],
  }),
  entry<{ expanded: boolean }>({
    id: 'disclosure-chevron',
    title: 'DisclosureChevron',
    source: 'src/shared/ui/DisclosureChevron.tsx',
    render: ({ expanded }) => (
      <DisclosureChevron expanded={expanded} size={iconSize.lg} color={colors.textSecondary} />
    ),
    variants: [
      { name: 'collapsed', props: { expanded: false } },
      { name: 'expanded', props: { expanded: true } },
    ],
  }),
  entry<React.ComponentProps<typeof RowDivider>>({
    id: 'row-divider',
    title: 'RowDivider',
    source: 'src/shared/ui/RowGroup.tsx',
    render: (props) => (
      <View style={{ width: '100%' }}>
        <RowDivider {...props} />
      </View>
    ),
    variants: [
      { name: 'icon', props: { inset: 'icon' } },
      { name: 'none', props: { inset: 'none' } },
    ],
  }),
  entry<React.ComponentProps<typeof DataTable>>({
    id: 'data-table',
    title: 'DataTable',
    source: 'src/shared/ui/DataTable.tsx',
    render: (props) => (
      <View style={{ width: '100%' }}>
        <DataTable {...props} />
      </View>
    ),
    variants: [
      {
        name: 'three-columns',
        props: {
          columns: ['Lap', 'Time', 'Power'],
          rows: [
            { key: '1', cells: ['1', '10:02', '210 W'] },
            { key: '2', cells: ['2', '09:48', '224 W'] },
          ],
        },
      },
      {
        name: 'long-header',
        props: {
          columns: ['Heading that wraps', 'Time'],
          rows: [{ key: '1', cells: ['Warm-up', '10:02'] }],
        },
      },
    ],
  }),
  entry<React.ComponentProps<typeof SignalStatus>>({
    id: 'signal-status',
    title: 'SignalStatus',
    source: 'src/shared/ui/SignalStatus.tsx',
    render: (props) => <SignalStatus {...props} />,
    variants: [
      { name: 'micro-good', props: { level: 'ok', icon: 'check-circle', label: 'GPS ready' } },
      {
        name: 'chip-warning',
        props: { level: 'warn', icon: 'alert', label: 'Weak GPS', variant: 'chip' },
      },
      {
        name: 'line-error',
        props: { level: 'bad', icon: 'alert-circle', label: 'No GPS', variant: 'line' },
      },
    ],
  }),
  entry<React.ComponentProps<typeof ExpandableText>>({
    id: 'expandable-text',
    title: 'ExpandableText',
    source: 'src/shared/ui/ExpandableText.tsx',
    render: (props) => <ExpandableText {...props} />,
    variants: [
      { name: 'short', props: { text: 'A short note.' } },
      {
        name: 'long',
        props: { text: `${LONG_LABEL}. ${LONG_LABEL}. ${LONG_LABEL}. ${LONG_LABEL}.` },
      },
    ],
  }),
  entry<React.ComponentProps<typeof NameText>>({
    id: 'name-text',
    title: 'NameText',
    source: 'src/shared/ui/NameText.tsx',
    render: (props) => <NameText {...props} />,
    variants: [
      { name: 'short', props: { children: 'Morning loop' } },
      { name: 'long-truncated', props: { children: `${LONG_LABEL} ${LONG_LABEL}` } },
      { name: 'empty', props: { children: null } },
    ],
  }),
  entry<React.ComponentProps<typeof FloatingPill>>({
    id: 'floating-pill',
    title: 'FloatingPill',
    source: 'src/shared/ui/FloatingPill.tsx',
    render: (props) => <FloatingPill {...props} />,
    variants: [
      {
        name: 'status',
        props: { icon: 'sync', title: 'Syncing', detail: '12 of 40', testID: 'pill' },
      },
      {
        name: 'status-long',
        props: {
          icon: 'sync',
          title: LONG_LABEL,
          detail: '12 of 40',
          numericDetail: true,
          testID: 'pill',
        },
      },
      {
        name: 'action',
        props: { icon: 'map', title: 'Back to the route', onPress: noop, testID: 'pill' },
      },
      {
        name: 'notice',
        props: {
          icon: 'alert',
          title: 'Track not downloaded',
          action: { label: 'Retry', onPress: noop, testID: 'pill-retry' },
          onDismiss: noop,
          testID: 'pill',
        },
      },
      {
        name: 'anchored',
        props: {
          icon: 'cloud-off-outline',
          title: 'Offline',
          detail: 'Sync resumes when you are back online',
          anchored: {
            from: { x: 124, y: -4, width: 40, height: 40 },
            to: { width: 120, height: 32 },
            out: true,
          },
          testID: 'pill',
        },
      },
    ],
  }),
  entry<Record<string, never>>({
    id: 'floating-pill-stack',
    title: 'FloatingPillStack',
    source: 'src/shared/ui/FloatingPillStack.tsx',
    note: 'Draws the one notice that is out beside the jobs mark that published its box, or with no mark in front from the header row, and nothing when there is nothing to report.',
    render: () => (
      <View style={{ height: 24 }}>
        <FloatingPillStack />
      </View>
    ),
    variants: [{ name: 'idle', props: {} }],
  }),
  entry<{ initial: boolean; label: string }>({
    id: 'map-sheet-toggle-handle',
    title: 'MapSheetToggleHandle',
    source: 'src/shared/ui/MapSheetHandle.tsx',
    render: (props) => <ToggleHandleFixture {...props} />,
    variants: [
      { name: 'collapsed', props: { initial: false, label: 'Sheet size' } },
      { name: 'expanded', props: { initial: true, label: 'Sheet size' } },
    ],
  }),
  entry<{ points: React.ComponentProps<typeof TrackPreview>['points'] }>({
    id: 'track-preview',
    title: 'TrackPreview',
    source: 'src/shared/ui/TrackPreview.tsx',
    render: (props) => <ThemedTrackPreview {...props} />,
    variants: [
      { name: 'track', props: { points: TRACK_POINTS } },
      { name: 'single-point', props: { points: [{ x: 0.5, y: 0.5 }] } },
      { name: 'empty', props: { points: [] } },
    ],
  }),
  entry<Omit<React.ComponentProps<typeof BodyNotDownloaded>, 'onRetry' | 'testID'>>({
    id: 'body-not-downloaded',
    title: 'BodyNotDownloaded',
    source: 'src/shared/ui/BodyNotDownloaded.tsx',
    render: (props) => <BodyNotDownloaded {...props} onRetry={noop} testID="body" />,
    variants: [
      { name: 'waiting', props: { message: 'The track is not downloaded.', status: 'waiting' } },
      { name: 'timed-out', props: { message: 'The track is not downloaded.', status: 'timedOut' } },
      { name: 'offline', props: { message: 'The track is not downloaded.', status: 'offline' } },
      {
        name: 'not-configured',
        props: { message: 'The track is not downloaded.', status: 'notConfigured' },
      },
    ],
  }),
  entry<Pick<React.ComponentProps<typeof PermissionNotice>, 'outcome' | 'reason' | 'icon'>>({
    id: 'permission-notice',
    title: 'PermissionNotice',
    source: 'src/shared/ui/PermissionNotice.tsx',
    render: (props) => <PermissionNotice {...props} onAllow={noop} testID="permission" />,
    variants: [
      {
        name: 'askable',
        props: {
          outcome: 'askable',
          reason: 'Location shows your position on the map.',
          icon: 'map-marker',
        },
      },
      {
        name: 'blocked',
        props: {
          outcome: 'blocked',
          reason: 'Location is off for this app.',
          icon: 'map-marker-off',
        },
      },
    ],
  }),
  entry<Record<string, never>>({
    id: 'open-settings-button',
    title: 'OpenSettingsButton',
    source: 'src/shared/ui/PermissionNotice.tsx',
    render: () => <OpenSettingsButton testID="open-settings" />,
    variants: [{ name: 'default', props: {} }],
  }),
  entry<React.ComponentProps<typeof DeviceAttribution>>({
    id: 'device-attribution',
    title: 'DeviceAttribution',
    source: 'src/shared/ui/GarminAttribution.tsx',
    render: (props) => <DeviceAttribution {...props} />,
    variants: [
      { name: 'garmin', props: { deviceName: 'Garmin Edge 840' } },
      { name: 'other', props: { deviceName: 'Wahoo ELEMNT Bolt' } },
      { name: 'unnamed', props: { deviceName: null } },
    ],
  }),
  entry<React.ComponentProps<typeof LanguageList>>({
    id: 'language-list',
    title: 'LanguageList',
    source: 'src/shared/ui/LanguageList.tsx',
    render: (props) => <LanguageList {...props} />,
    variants: [
      { name: 'system', props: { language: 'system', onSelect: noop } },
      { name: 'german', props: { language: 'de', onSelect: noop } },
      { name: 'unset', props: { language: null, onSelect: noop } },
    ],
  }),
  entry<Omit<React.ComponentProps<typeof TipButtons>, 'onTip'>>({
    id: 'tip-buttons',
    title: 'TipButtons',
    source: 'src/shared/ui/TipButtons.tsx',
    render: (props) => <TipButtons {...props} onTip={noop} />,
    variants: [
      {
        name: 'three-tips',
        props: {
          isPurchasing: false,
          products: [
            { id: 'tip_large', displayPrice: '$9.99' },
            { id: 'tip_small', displayPrice: '$1.99' },
            { id: 'tip_medium', displayPrice: '$4.99' },
          ],
        },
      },
      {
        name: 'purchasing-small',
        props: {
          isPurchasing: true,
          small: true,
          products: [
            { id: 'tip_small', displayPrice: '$1.99' },
            { id: 'tip_medium', displayPrice: '$4.99' },
          ],
        },
      },
    ],
  }),
  entry<React.ComponentProps<typeof HeroDateLine>>({
    id: 'hero-date-line',
    title: 'HeroDateLine',
    source: 'src/shared/ui/DetailHero.tsx',
    render: (props) => <HeroDateLine {...props} />,
    variants: [
      { name: 'short', props: { children: 'Fri 5 Dec, 7:12 am' } },
      { name: 'long-fit', props: { children: `${LONG_LABEL} ${LONG_LABEL}` } },
      { name: 'long-unfit', props: { children: `${LONG_LABEL} ${LONG_LABEL}`, fit: false } },
    ],
  }),
  entry<HeroNameRowFixture>({
    id: 'hero-name-row',
    title: 'HeroNameRow',
    source: 'src/shared/ui/DetailHero.tsx',
    render: (props) => <HeroNameRowFixtureView {...props} />,
    variants: [
      { name: 'plain', props: { name: 'Morning loop' } },
      {
        name: 'icon',
        props: { name: 'Morning loop', icon: { name: 'bike' } },
      },
      {
        name: 'editable',
        props: {
          name: 'Morning loop',
          icon: { name: 'bike' },
          editable: { testIDPrefix: 'hero', onStartEdit: noop },
        },
      },
      { name: 'long', props: { name: `${LONG_LABEL} ${LONG_LABEL}` } },
    ],
  }),
  entry<{ text: string }>({
    id: 'hero-peek',
    title: 'HeroPeek',
    source: 'src/shared/ui/DetailHero.tsx',
    render: ({ text }) => (
      <HeroPeek>
        <Txt>{text}</Txt>
      </HeroPeek>
    ),
    variants: [
      { name: 'short', props: { text: 'Morning loop' } },
      { name: 'long', props: { text: LONG_LABEL } },
    ],
  }),
  entry<React.ComponentProps<typeof HeroStatsRow>>({
    id: 'hero-stats-row',
    title: 'HeroStatsRow',
    source: 'src/shared/ui/DetailHero.tsx',
    render: (props) => <HeroStatsRow {...props} onSurface />,
    variants: [
      { name: 'three-stats', props: { stats: HERO_STATS } },
      { name: 'skips-missing', props: { stats: [HERO_STATS[0], null, undefined, HERO_STATS[2]] } },
      { name: 'empty', props: { stats: [] } },
    ],
  }),
  entry<React.ComponentProps<typeof ChartReadout>>({
    id: 'chart-readout',
    title: 'ChartReadout',
    source: 'src/shared/ui/ChartReadout.tsx',
    render: (props) => <ChartReadout {...props} />,
    variants: [
      {
        name: 'end',
        props: {
          items: [
            { key: 'power', label: 'Power', value: '224', unit: 'W' },
            { key: 'hr', label: 'Heart rate', value: '148', unit: 'bpm' },
          ],
        },
      },
      {
        name: 'spread-toggles',
        props: {
          align: 'spread',
          items: [
            {
              key: 'power',
              label: 'Power',
              value: '224',
              unit: 'W',
              onPress: noop,
              checked: true,
              switchName: 'Power',
            },
            {
              key: 'hr',
              label: 'Heart rate',
              value: '148',
              unit: 'bpm',
              onPress: noop,
              checked: false,
              switchName: 'Heart rate',
            },
          ],
        },
      },
      { name: 'empty', props: { items: [] } },
    ],
  }),
  entry<{ initial: readonly BlockFixtureItem[]; reorder?: boolean }>({
    id: 'block-list-editor',
    title: 'BlockListEditor',
    source: 'src/shared/ui/BlockListEditor.tsx',
    render: (props) => <BlockListFixture {...props} />,
    variants: [
      { name: 'reorderable', props: { initial: BLOCKS } },
      { name: 'toggles-only', props: { initial: BLOCKS, reorder: false } },
    ],
  }),
  entry<{ initial: CircleChoice }>({
    id: 'circle-option-row',
    title: 'CircleOptionRow',
    source: 'src/shared/ui/CircleOption.tsx',
    render: (props) => <CircleOptionFixture {...props} />,
    variants: [
      { name: 'first-selected', props: { initial: 'light' } },
      { name: 'last-selected', props: { initial: 'system' } },
    ],
  }),
  entry<React.ComponentProps<typeof CollapsibleFixture>>({
    id: 'collapsible-section',
    title: 'CollapsibleSection',
    source: 'src/shared/ui/CollapsibleSection.tsx',
    render: (props) => <CollapsibleFixture {...props} />,
    variants: [
      { name: 'collapsed', props: { initial: false, title: 'Zones' } },
      { name: 'expanded', props: { initial: true, title: 'Zones', subtitle: 'Time in each zone' } },
      {
        name: 'icon-value',
        props: { initial: false, title: 'Heart rate', icon: 'heart-pulse', value: '148 bpm' },
      },
    ],
  }),
  entry<{ name: React.ComponentProps<typeof ChromeIcon>['name'] }>({
    id: 'chrome-icon',
    title: 'ChromeIcon',
    source: 'src/shared/ui/ChromeIcon.tsx',
    render: (props) => <ThemedChromeIcon {...props} />,
    variants: [
      { name: 'share', props: { name: 'share' } },
      { name: 'delete', props: { name: 'delete' } },
    ],
  }),
  entry<React.ComponentProps<typeof ExternalLinkRow>>({
    id: 'external-link-row',
    title: 'ExternalLinkRow',
    source: 'src/shared/ui/ExternalLinkRow.tsx',
    render: (props) => <ExternalLinkRow {...props} />,
    variants: [
      { name: 'label', props: { url: 'https://example.org', label: 'Privacy policy' } },
      {
        name: 'icon',
        props: { url: 'https://example.org', label: 'Privacy policy', icon: 'shield-account' },
      },
      { name: 'long', props: { url: 'https://example.org', label: LONG_LABEL } },
    ],
  }),
  entry<{ text: string; width: number }>({
    id: 'fit-text',
    title: 'FitText',
    source: 'src/shared/ui/FitText.tsx',
    render: ({ text, width }) => (
      <View style={{ width }}>
        <FitText>{text}</FitText>
      </View>
    ),
    variants: [
      { name: 'fits', props: { text: '1:32:10', width: 200 } },
      { name: 'shrinks', props: { text: '1:32:10 moving', width: 70 } },
      { name: 'ellipsis', props: { text: LONG_LABEL, width: 70 } },
    ],
  }),
  entry<{ words: string }>({
    id: 'inline-link',
    title: 'InlineLink',
    source: 'src/shared/ui/TextLink.tsx',
    render: ({ words }) => (
      <Txt>
        <Txt>Read the </Txt>
        <InlineLink accessibilityLabel={words} onPress={noop}>
          {words}
        </InlineLink>
        <Txt> before you continue.</Txt>
      </Txt>
    ),
    variants: [
      { name: 'short', props: { words: 'terms' } },
      { name: 'wrapping', props: { words: LONG_LABEL } },
    ],
  }),
  entry<React.ComponentProps<typeof ProgressRow>>({
    id: 'progress-row',
    title: 'ProgressRow',
    source: 'src/shared/ui/ProgressRow.tsx',
    render: (props) => <ProgressRow {...props} />,
    variants: [
      {
        name: 'partial',
        props: { label: 'Downloading tracks', done: 120, total: 480, counts: '120 of 480' },
      },
      {
        name: 'with-action',
        props: {
          label: 'Downloading tracks',
          done: 120,
          total: 480,
          counts: '120 of 480',
          action: <Button label="Cancel" onPress={noop} variant="ghost" size="sm" />,
        },
      },
      {
        name: 'indeterminate',
        props: { label: 'Preparing', done: 0, total: 0, indeterminate: true, counts: '3 found' },
      },
      { name: 'total-unknown', props: { label: 'Preparing', done: 0, total: 0 } },
      {
        name: 'complete',
        props: { label: 'Downloading tracks', done: 480, total: 480, counts: '480 of 480' },
      },
    ],
  }),
  entry<React.ComponentProps<typeof SheetActions>>({
    id: 'sheet-actions',
    title: 'SheetActions',
    source: 'src/shared/ui/SheetHeader.tsx',
    render: (props) => <SheetActions {...props} />,
    variants: [
      {
        name: 'cancel-and-confirm',
        props: { onCancel: noop, confirm: { label: 'Save', onPress: noop } },
      },
      {
        name: 'confirm-disabled',
        props: { onCancel: noop, confirm: { label: 'Save', onPress: noop, disabled: true } },
      },
      { name: 'cancel-only', props: { onCancel: noop } },
    ],
  }),
  entry<React.ComponentProps<typeof StepperControl>>({
    id: 'stepper-control',
    title: 'StepperControl',
    source: 'src/shared/ui/Stepper.tsx',
    render: (props) => <StepperControl {...props} />,
    variants: [
      {
        name: 'mid-range',
        props: {
          accessibilityLabel: 'Target power',
          decrementLabel: 'Lower',
          incrementLabel: 'Raise',
          reading: '220 W',
          onStep: noop,
          onReadingPress: noop,
        },
      },
      {
        name: 'at-minimum',
        props: {
          accessibilityLabel: 'Target power',
          decrementLabel: 'Lower',
          incrementLabel: 'Raise',
          reading: '100 W',
          onStep: noop,
          atMin: true,
        },
      },
      {
        name: 'compact-at-maximum',
        props: {
          accessibilityLabel: 'Target power',
          decrementLabel: 'Lower',
          incrementLabel: 'Raise',
          reading: '400 W',
          onStep: noop,
          atMax: true,
          compact: true,
        },
      },
    ],
  }),
];

/** Every entry the gallery draws: the shared components', then those registered above them. */
export const GALLERY_ENTRIES: readonly GalleryEntry[] = sharedEntries;

/** Adds entries owned by code above `src/shared`. An id already present is kept as it is. */
export function registerGalleryEntries(entries: readonly GalleryEntry[]): void {
  for (const added of entries) {
    if (!sharedEntries.some((e) => e.id === added.id)) sharedEntries.push(added);
  }
}

export function findVariant(
  entryId: string,
  variantName: string
): { entry: GalleryEntry; variant: GalleryVariant<never> } | undefined {
  const found = GALLERY_ENTRIES.find((e) => e.id === entryId);
  const variant = found?.variants.find((v) => v.name === variantName);
  return found && variant ? { entry: found, variant } : undefined;
}

/** The gallery is a development tool: a production build never reaches it. */
export function galleryEnabled(isDev: boolean): boolean {
  return isDev;
}
