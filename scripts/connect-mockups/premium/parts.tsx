// The pieces the premium mock-ups share: the shell, the map drawing, the activity preview and the
// chart lanes. Everything is a Mantine component under the Veloq theme, and every length is rem.

import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Kbd,
  Menu,
  Paper,
  SegmentedControl,
  Stack,
  Text as Copy,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import type { CSSProperties, ReactNode } from 'react';

import { LINES, SPORT_COLOUR, SPORT_NAME, series, type Row } from './data';

export const surface = 'var(--colour-surface)';
export const page = 'var(--colour-surface-page)';
export const border = '1px solid var(--colour-border)';
export const raised = '0 0.0625rem 0.125rem rgb(0 0 0 / 0.08), 0 0.5rem 1.5rem rgb(0 0 0 / 0.12)';

const NAV = ['Map', 'Activities', 'Routes', 'Fitness', 'Insights', 'Settings'] as const;
export type NavName = (typeof NAV)[number];

function Glyph({ name }: { name: string }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
  } as const;
  const paths: Record<string, ReactNode> = {
    Map: <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" />,
    Activities: <path d="M4 6h16M4 12h16M4 18h16" />,
    Routes: <path d="M5 19c0-6 14-2 14-8S7 8 7 5M5 19h.01M19 5h.01" />,
    Fitness: <path d="M3 13h4l3-8 4 14 3-6h4" />,
    Insights: <path d="M5 20V10M12 20V4M19 20v-7" />,
    Settings: (
      <path d="M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 .5-1.5-1L15 4H9l-.5 2.5-1.5 1L5 7l-2 4 2 1" />
    ),
  };
  return (
    <svg viewBox="0 0 24 24" width="1.25rem" height="1.25rem" aria-hidden="true" {...common}>
      {paths[name]}
    </svg>
  );
}

/** The app shell: a rail, a top bar with search, and the page. */
export function Shell(props: {
  active: NavName;
  title: string;
  children: ReactNode;
  bare?: boolean;
}) {
  return (
    <Box
      style={{
        display: 'grid',
        gridTemplateColumns: '4.75rem minmax(0, 1fr)',
        height: '100vh',
        background: page,
        color: 'var(--colour-text-primary)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <Stack
        component="nav"
        aria-label="Pages"
        gap="0.25rem"
        align="center"
        py="0.875rem"
        style={{ background: surface, borderRight: border }}
      >
        <Box
          style={{
            width: '2.5rem',
            height: '2.5rem',
            borderRadius: 'var(--mantine-radius-md)',
            background: 'var(--colour-action-primary)',
            color: 'var(--colour-neutral-0)',
            display: 'grid',
            placeItems: 'center',
            fontWeight: 700,
            marginBottom: '0.75rem',
          }}
        >
          V
        </Box>
        {NAV.map((name) => (
          <UnstyledButton
            key={name}
            aria-current={name === props.active ? 'page' : undefined}
            style={{
              width: '3.75rem',
              padding: '0.5rem 0',
              borderRadius: 'var(--mantine-radius-md)',
              display: 'grid',
              justifyItems: 'center',
              gap: '0.125rem',
              color:
                name === props.active
                  ? 'var(--colour-text-primary)'
                  : 'var(--colour-text-secondary)',
              background: name === props.active ? 'var(--colour-info-bg)' : 'transparent',
              fontSize: 'var(--mantine-font-size-xs)',
              fontWeight: name === props.active ? 700 : 600,
              marginTop: name === 'Settings' ? 'auto' : 0,
            }}
          >
            <Glyph name={name} />
            {name}
          </UnstyledButton>
        ))}
      </Stack>
      <Box
        style={{
          display: 'grid',
          gridTemplateRows: 'auto minmax(0, 1fr)',
          minWidth: 0,
          minHeight: 0,
        }}
      >
        <Group
          justify="space-between"
          px="1.25rem"
          h="3.5rem"
          style={{ background: surface, borderBottom: border }}
        >
          <Copy component="h1" fw={700} fz="var(--mantine-font-size-lg)" m={0}>
            {props.title}
          </Copy>
          <TextInput
            aria-label="Search"
            placeholder="Search activities, routes and sections"
            w="26rem"
            rightSection={<Kbd>/</Kbd>}
            rightSectionWidth="2.5rem"
          />
          <Group gap="0.75rem">
            <Badge variant="light" color="success" size="lg" leftSection="●">
              Phone connected
            </Badge>
            <ActionIcon variant="default" size="lg" aria-label="Account" radius="xl">
              E
            </ActionIcon>
          </Group>
        </Group>
        <Box
          style={{
            minHeight: 0,
            minWidth: 0,
            position: 'relative',
            overflow: props.bare ? 'hidden' : 'auto',
          }}
        >
          {props.children}
        </Box>
      </Box>
    </Box>
  );
}

/** The map: land, water, a park, roads and every line the library holds, the chosen one drawn over. */
export function MapDrawing(props: {
  chosen?: string;
  hover?: string;
  style?: CSSProperties;
  crop?: [number, number, number, number];
  bare?: boolean;
}) {
  const [x, y, w, h] = props.crop ?? [0, 0, 1000, 700];
  const chosen = LINES.find((line) => line.id === props.chosen);
  const start = chosen?.points[0] ?? [0, 0];
  return (
    <svg
      viewBox={`${x} ${y} ${w} ${h}`}
      preserveAspectRatio={props.bare ? 'xMidYMid slice' : 'xMidYMid meet'}
      role="img"
      aria-label="Map"
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        background: 'var(--colour-map-land)',
        ...props.style,
      }}
    >
      <path
        d="M-20 560 C 160 520 260 600 420 640 S 760 700 1020 640 L1020 720 L-20 720Z"
        fill="var(--colour-map-water)"
      />
      <path
        d="M640 40 C 760 20 900 80 960 190 C 900 260 760 250 660 200Z"
        fill="var(--colour-map-park)"
      />
      <path
        d="M60 80 C 140 40 230 60 260 130 C 220 190 120 200 70 150Z"
        fill="var(--colour-map-park)"
      />
      {[
        'M0 300 C 250 280 450 340 1000 250',
        'M200 0 C 260 200 300 400 420 700',
        'M620 0 C 600 220 680 420 820 700',
        'M0 120 C 300 160 600 100 1000 140',
        'M0 460 C 300 440 700 480 1000 430',
      ].map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="var(--colour-map-road)"
          strokeWidth={props.bare ? 2 : 5}
        />
      ))}
      {LINES.map((line) => (
        <polyline
          key={line.id}
          points={line.points.map((p) => p.join(',')).join(' ')}
          fill="none"
          stroke={line.id === props.hover ? 'var(--colour-map-route)' : SPORT_COLOUR[line.sport]}
          strokeOpacity={props.chosen ? 0.42 : 0.8}
          strokeWidth={line.id === props.hover ? 5 : 2.4}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {chosen ? (
        <g>
          <polyline
            points={chosen.points.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="var(--colour-map-route-casing)"
            strokeWidth={9}
            strokeLinejoin="round"
          />
          <polyline
            points={chosen.points.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="var(--colour-map-route)"
            strokeWidth={5}
            strokeLinejoin="round"
          />
          <circle
            cx={start[0]}
            cy={start[1]}
            r={9}
            fill="var(--colour-success-fill)"
            stroke="var(--colour-surface)"
            strokeWidth={3}
          />
        </g>
      ) : null}
    </svg>
  );
}

/** An area chart of one series, with an optional crosshair and the reading at it. */
export function Lane(props: {
  label: string;
  unit: string;
  colour: string;
  low: number;
  high: number;
  seed: number;
  height?: string;
  crosshair?: number;
  area?: boolean;
}) {
  const values = series(160, props.low, props.high, props.seed);
  const span = props.high - props.low;
  const points = values.map(
    (v, at) => `${(at / 159) * 1000},${100 - ((v - props.low) / span) * 92 - 4}`
  );
  const at = props.crosshair === undefined ? undefined : Math.round(props.crosshair * 159);
  const reading = at === undefined ? '' : Math.round(values[at] ?? 0).toString();
  return (
    <Box style={{ position: 'relative' }}>
      <Group justify="space-between" mb="0.125rem">
        <Copy
          fz="var(--mantine-font-size-xs)"
          fw={700}
          c="dimmed"
          tt="uppercase"
          style={{ letterSpacing: '0.04em' }}
        >
          {props.label}
        </Copy>
        {at === undefined ? null : (
          <Copy
            fz="var(--mantine-font-size-sm)"
            fw={700}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {reading} {props.unit}
          </Copy>
        )}
      </Group>
      <svg
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        style={{ display: 'block', width: '100%', height: props.height ?? '4.5rem' }}
        role="img"
        aria-label={props.label}
      >
        {[25, 50, 75].map((y) => (
          <line
            key={y}
            x1={0}
            x2={1000}
            y1={y}
            y2={y}
            stroke="var(--colour-chart-grid)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {props.area ? (
          <polygon
            points={`0,100 ${points.join(' ')} 1000,100`}
            fill={props.colour}
            fillOpacity={0.22}
          />
        ) : null}
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke={props.colour}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
        {props.crosshair === undefined ? null : (
          <line
            x1={props.crosshair * 1000}
            x2={props.crosshair * 1000}
            y1={0}
            y2={100}
            stroke="var(--colour-chart-crosshair)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </Box>
  );
}

export function SportBadge({ sport }: { sport: Row['sport'] }) {
  return (
    <Badge
      variant="light"
      size="md"
      leftSection={
        <Box
          style={{
            width: '0.5rem',
            height: '0.5rem',
            borderRadius: '50%',
            background: SPORT_COLOUR[sport],
          }}
        />
      }
      styles={{
        root: {
          textTransform: 'none',
          color: 'var(--colour-text-primary)',
          background: 'var(--colour-fill-neutral)',
        },
      }}
    >
      {SPORT_NAME[sport]}
    </Badge>
  );
}

export function RecordBadge() {
  return (
    <Badge
      size="sm"
      variant="filled"
      styles={{
        root: {
          background: 'var(--colour-achievement-bg)',
          color: 'var(--colour-achievement-on-bg)',
        },
      }}
    >
      Record
    </Badge>
  );
}

function Figure(props: { label: string; value: string }) {
  return (
    <Box>
      <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
        {props.label}
      </Copy>
      <Copy
        fw={700}
        fz="var(--mantine-font-size-lg)"
        style={{ fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}
      >
        {props.value}
      </Copy>
    </Box>
  );
}

/** The preview a selection opens at once: the figures, a small map and profile, what it matched, and the actions. */
export function Preview(props: { row: Row; chosen: string; docked?: boolean; menuOpen?: boolean }) {
  const { row } = props;
  return (
    <Paper
      component="aside"
      aria-label={`Preview of ${row.name}`}
      radius="lg"
      withBorder
      style={{
        background: surface,
        boxShadow: props.docked ? 'none' : raised,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: 0,
      }}
    >
      <Box p="1rem" pb="0.75rem">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Box>
            <Copy
              component="h2"
              m={0}
              fw={700}
              fz="var(--mantine-font-size-xl)"
              style={{ lineHeight: 1.25 }}
            >
              {row.name}
            </Copy>
            <Group gap="0.5rem" mt="0.25rem">
              <SportBadge sport={row.sport} />
              <Copy fz="var(--mantine-font-size-sm)" c="dimmed">
                {row.date}, 07:42
              </Copy>
              {row.records > 0 ? <RecordBadge /> : null}
            </Group>
          </Box>
          <Kbd>Esc</Kbd>
        </Group>
        <Box
          mt="0.875rem"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: '0.75rem',
          }}
        >
          <Figure label="Distance" value={row.distance || 'n/a'} />
          <Figure label="Moving time" value={row.time} />
          <Figure label="Climb" value={row.climb || 'n/a'} />
          <Figure label="Average" value={row.effort} />
        </Box>
      </Box>
      <Box style={{ flex: 1, minHeight: '11rem', borderTop: border, borderBottom: border }}>
        <MapDrawing chosen={props.chosen} crop={[250, 180, 560, 360]} bare />
      </Box>
      <Box px="1rem" py="0.75rem">
        <Lane
          label="Elevation"
          unit="m"
          colour="var(--colour-stream-context-line)"
          low={120}
          high={640}
          seed={2}
          area
          height="3.5rem"
        />
      </Box>
      <Stack gap="0.375rem" px="1rem" pb="0.75rem">
        <Copy
          fz="var(--mantine-font-size-xs)"
          fw={700}
          c="dimmed"
          tt="uppercase"
          style={{ letterSpacing: '0.04em' }}
        >
          Matched
        </Copy>
        <Group justify="space-between">
          <Copy fz="var(--mantine-font-size-sm)">{row.route ?? 'No route'}</Copy>
          <Copy fz="var(--mantine-font-size-sm)" c="dimmed">
            attempt 14 of 22
          </Copy>
        </Group>
        <Group justify="space-between">
          <Copy fz="var(--mantine-font-size-sm)">Harbour climb section</Copy>
          <Group gap="0.375rem">
            <Copy fz="var(--mantine-font-size-sm)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              6:41
            </Copy>
            <RecordBadge />
          </Group>
        </Group>
      </Stack>
      <Group gap="0.5rem" p="0.875rem 1rem" mt="auto" style={{ borderTop: border }} wrap="nowrap">
        <Button rightSection={<Kbd>↵</Kbd>}>Open</Button>
        <Menu opened={props.menuOpen} withinPortal={false} position="bottom-start" shadow="md">
          <Menu.Target>
            <Button variant="default">Export</Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item>Original FIT file</Menu.Item>
            <Menu.Item>GPX track</Menu.Item>
            <Menu.Item>Summary as CSV</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <Button variant="subtle" color="gray">
          Rename
        </Button>
        <Button variant="subtle" c="var(--colour-error-text)" ml="auto">
          Exclude
        </Button>
      </Group>
    </Paper>
  );
}

export function Scope(props: { value: string; data: string[] }) {
  return <SegmentedControl value={props.value} data={props.data} size="sm" />;
}
