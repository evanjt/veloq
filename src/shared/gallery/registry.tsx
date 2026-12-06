import React from 'react';
import { View } from 'react-native';
import { useTheme } from '@/shared/app';
import {
  Badge,
  BADGE_TONES,
  Button,
  ActivityCardSkeleton,
  DataTable,
  DisclosureChevron,
  ExpandableText,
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
  Spinner,
  StatTile,
  StatusLine,
  Stepper,
  Switch,
  SwitchRow,
  TextField,
  TextLink,
  Txt,
} from '@/shared/ui';
import { typography } from '@/theme';
import type { ButtonSize, ButtonVariant } from '@/shared/ui';
import { FEATURE_GALLERY_ENTRIES } from './featureEntries';
import type { GalleryEntry, GalleryVariant } from './types';

export type { GalleryEntry, GalleryVariant };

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
type SegmentedFixture = { value: 'week' | 'month' | 'year'; withCounts?: boolean };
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
type SearchFixture = { value: string };
type SectionTitleFixture = React.ComponentProps<typeof SectionTitle>;
type SpinnerFixture = React.ComponentProps<typeof Spinner>;
type DotFixture = React.ComponentProps<typeof Dot>;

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
export const GALLERY_ENTRIES: readonly GalleryEntry[] = [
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
      { name: 'outline', props: { variant: 'outline' } },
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
      { name: 'raised', props: { blockId: 'gallery-raised', title: 'Fitness', variant: 'raised' } },
      {
        name: 'headline',
        props: {
          blockId: 'gallery-headline',
          title: 'Fitness',
          headline: { label: 'Fitness', value: '58' },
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
    render: ({ value, withCounts }) => (
      <SegmentedSwitch
        testID="gallery-segmented"
        value={value}
        onChange={noop}
        options={SEGMENT_OPTIONS.map((o, i) => (withCounts ? { ...o, count: (i + 1) * 4 } : o))}
      />
    ),
    variants: [
      { name: 'first', props: { value: 'week' } },
      { name: 'last', props: { value: 'year' } },
      { name: 'counts', props: { value: 'month', withCounts: true } },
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
  entry<DotFixture>({
    id: 'dot',
    title: 'Dot',
    source: 'src/shared/ui/Dot.tsx',
    render: (props) => <Dot {...props} />,
    variants: [
      { name: 'sm', props: { color: '#888888', size: 'sm' } },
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
  entry<{ expanded: boolean }>({
    id: 'disclosure-chevron',
    title: 'DisclosureChevron',
    source: 'src/shared/ui/DisclosureChevron.tsx',
    render: ({ expanded }) => <DisclosureChevron expanded={expanded} size={24} color="#888888" />,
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
  ...FEATURE_GALLERY_ENTRIES,
];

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
