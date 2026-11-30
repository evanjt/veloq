// The five pages the premium mock-ups draw, each laid out for a desktop at any width: a grid of
// panes that grows with the window, not a phone column stretched.

import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Kbd,
  Menu,
  Paper,
  RangeSlider,
  Stack,
  Table,
  Tabs,
  Text as Copy,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import type { ReactNode } from 'react';
import { BodyFigure } from '../../../web/connect/BodyFigure';

import { MUSCLE_NAMES, MUSCLES, ROWS, SPORT_COLOUR, series, type Row } from './data';
import {
  border,
  Lane,
  MapDrawing,
  Preview,
  RecordBadge,
  raised,
  Scope,
  Shell,
  SportBadge,
  surface,
} from './parts';

const row = (id: string): Row => ROWS.find((each) => each.id === id) as Row;
const EARLIER = ['31', '29', '28', '26', '25', '23', '22', '20', '18', '17', '15', '13'];
const ATTEMPTS: [string, string, string, string, boolean][] = Array.from(
  { length: 22 },
  (_, at) => {
    const seconds = 7694 + ((at * 37) % 11) * 61 + (at === 0 ? 0 : 60);
    const clock = `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    const behind = seconds - 7694;
    return [
      `${28 - at} ${at < 6 ? 'Nov' : 'Oct'}`,
      clock,
      `+${Math.floor(behind / 60)}:${String(behind % 60).padStart(2, '0')}`,
      `${212 - (at % 7) * 3} W`,
      at === 0,
    ];
  }
);
const small = 'var(--mantine-font-size-sm)';
const num = { fontVariantNumeric: 'tabular-nums' } as const;

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <Copy
      fz="var(--mantine-font-size-xs)"
      fw={700}
      c="dimmed"
      tt="uppercase"
      style={{ letterSpacing: '0.04em' }}
    >
      {children}
    </Copy>
  );
}

function Hint({ keys, label }: { keys: string; label: string }) {
  return (
    <Group gap="0.375rem" wrap="nowrap">
      <Kbd>{keys}</Kbd>
      <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
        {label}
      </Copy>
    </Group>
  );
}

function ListItem({ r, chosen }: { r: Row; chosen: boolean }) {
  return (
    <UnstyledButton
      aria-pressed={chosen}
      style={{
        display: 'grid',
        gridTemplateColumns: '0.25rem minmax(0, 1fr) auto',
        gap: '0.75rem',
        alignItems: 'center',
        padding: '0.5rem 0.75rem',
        borderRadius: 'var(--mantine-radius-md)',
        background: chosen ? 'var(--colour-info-bg)' : 'transparent',
        outline: chosen ? '0.125rem solid var(--colour-focus-ring)' : 'none',
        outlineOffset: '-0.125rem',
      }}
    >
      <Box
        style={{
          alignSelf: 'stretch',
          borderRadius: '0.125rem',
          background: SPORT_COLOUR[r.sport],
        }}
      />
      <Box style={{ minWidth: 0 }}>
        <Copy fw={600} fz={small} truncate>
          {r.name}
        </Copy>
        <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
          {r.date}
        </Copy>
      </Box>
      <Copy fz={small} style={num}>
        {r.distance || r.time}
      </Copy>
    </UnstyledButton>
  );
}

/** The map with an activity chosen: its preview opens beside the list at once. */
export function MapPage() {
  const chosen = row('a1');
  return (
    <Shell active="Map" title="Map" bare>
      <Box style={{ position: 'absolute', inset: 0 }}>
        <MapDrawing chosen="a1" hover="a3" />
      </Box>
      <Paper
        withBorder
        radius="lg"
        style={{
          position: 'absolute',
          top: '1rem',
          left: '1rem',
          bottom: '6rem',
          width: '23rem',
          display: 'flex',
          flexDirection: 'column',
          background: surface,
          boxShadow: raised,
          overflow: 'hidden',
        }}
      >
        <Stack gap="0.625rem" p="0.875rem">
          <Scope value="Activities" data={['Activities', 'Routes', 'Sections']} />
          <TextInput aria-label="Filter the list" placeholder="Filter by name, route or sport" />
          <Group gap="0.375rem">
            <Badge variant="filled" size="lg">
              Ride
            </Badge>
            <Badge variant="default" size="lg">
              Run
            </Badge>
            <Badge variant="default" size="lg">
              Strength
            </Badge>
            <Badge variant="default" size="lg">
              Swim
            </Badge>
          </Group>
        </Stack>
        <Stack
          gap={0}
          px="0.375rem"
          pb="0.5rem"
          style={{ overflow: 'hidden', borderTop: border }}
          pt="0.375rem"
        >
          {ROWS.filter((each) => each.sport !== 'strength').map((each) => (
            <ListItem key={each.id} r={each} chosen={each.id === chosen.id} />
          ))}
        </Stack>
      </Paper>
      <Box style={{ position: 'absolute', top: '1rem', left: '25rem', width: 'min(30rem, 32%)' }}>
        <Preview row={chosen} chosen="a1" />
      </Box>
      <Paper
        withBorder
        radius="lg"
        style={{
          position: 'absolute',
          left: '1rem',
          right: '1rem',
          bottom: '1rem',
          height: '4rem',
          background: surface,
          boxShadow: raised,
          display: 'grid',
          gridTemplateColumns: 'auto minmax(0, 1fr) auto',
          gap: '1.25rem',
          alignItems: 'center',
          padding: '0 1.25rem',
        }}
      >
        <Box>
          <Eyebrow>Dates</Eyebrow>
          <Copy fw={600} fz={small} style={num}>
            1 Sep 2026 to 30 Nov 2026
          </Copy>
        </Box>
        <Box>
          <RangeSlider
            thumbFromLabel="Start date"
            thumbToLabel="End date"
            defaultValue={[12, 100]}
            min={0}
            max={100}
            label={null}
          />
        </Box>
        <Group gap="1rem">
          <Copy fz={small} c="dimmed" style={num}>
            148 activities
          </Copy>
          <Hint keys="↑ ↓" label="move" />
          <Hint keys="↵" label="open" />
          <Hint keys="?" label="shortcuts" />
        </Group>
      </Paper>
      <Stack gap="0.375rem" style={{ position: 'absolute', top: '1rem', right: '1rem' }}>
        {['+', '−', '⌖'].map((label) => (
          <ActionIcon
            key={label}
            variant="default"
            size="xl"
            aria-label={`Map control ${label}`}
            style={{ background: surface, boxShadow: raised }}
          >
            {label}
          </ActionIcon>
        ))}
      </Stack>
    </Shell>
  );
}

function ActivityRows(props: { focus: string; ticked: string[] }) {
  return (
    <Table.Tbody>
      {[
        ...ROWS,
        ...ROWS.map((each, at) => ({
          ...each,
          id: `${each.id}-earlier`,
          date: `${EARLIER[at % EARLIER.length]} Oct`,
        })),
      ].map((each) => {
        const focus = each.id === props.focus;
        return (
          <Table.Tr
            key={each.id}
            bg={focus ? 'var(--colour-info-bg)' : undefined}
            style={
              focus
                ? { outline: '0.125rem solid var(--colour-focus-ring)', outlineOffset: '-0.125rem' }
                : undefined
            }
          >
            <Table.Td w="2.5rem">
              <Checkbox
                aria-label={`Select ${each.name}`}
                checked={props.ticked.includes(each.id)}
                readOnly
              />
            </Table.Td>
            <Table.Td>
              <Group gap="0.5rem" wrap="nowrap">
                <Copy fw={600} fz={small} truncate>
                  {each.name}
                </Copy>
                {each.records > 0 ? <RecordBadge /> : null}
              </Group>
            </Table.Td>
            <Table.Td c="dimmed">{each.date}</Table.Td>
            <Table.Td>
              <SportBadge sport={each.sport} />
            </Table.Td>
            <Table.Td ta="right" style={num}>
              {each.distance}
            </Table.Td>
            <Table.Td ta="right" style={num}>
              {each.time}
            </Table.Td>
            <Table.Td ta="right" style={num}>
              {each.climb}
            </Table.Td>
            <Table.Td ta="right" style={num}>
              {each.effort}
            </Table.Td>
            <Table.Td c="dimmed">{each.route ?? ''}</Table.Td>
          </Table.Tr>
        );
      })}
    </Table.Tbody>
  );
}

function Heads({ labels }: { labels: [string, 'left' | 'right'][] }) {
  return (
    <Table.Thead style={{ position: 'sticky', top: 0, background: surface, zIndex: 1 }}>
      <Table.Tr>
        {labels.map(([label, align]) => (
          <Table.Th
            key={label}
            ta={align}
            fz="var(--mantine-font-size-xs)"
            c="dimmed"
            tt="uppercase"
            style={{ letterSpacing: '0.04em' }}
          >
            {label}
          </Table.Th>
        ))}
      </Table.Tr>
    </Table.Thead>
  );
}

/** The activities table, its preview following the focused row, a bulk bar and a context menu. */
export function ActivitiesPage() {
  const focus = row('a3');
  return (
    <Shell active="Activities" title="Activities" bare>
      <Box
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(24rem, 30%)',
          height: '100%',
          minHeight: 0,
        }}
      >
        <Box
          style={{
            display: 'grid',
            gridTemplateRows: 'auto minmax(0, 1fr)',
            minHeight: 0,
            minWidth: 0,
            padding: '1rem 0 1rem 1rem',
          }}
        >
          <Group justify="space-between" mb="0.75rem" pr="1rem">
            <Group gap="0.5rem">
              <Scope value="All" data={['All', 'Ride', 'Run', 'Strength', 'Swim']} />
              <Button variant="default">Last 90 days</Button>
              <Button variant="default">Route</Button>
            </Group>
            <Group gap="0.75rem">
              <Group
                gap="0.625rem"
                style={{
                  background: 'var(--colour-info-bg)',
                  padding: '0.25rem 0.375rem 0.25rem 0.75rem',
                  borderRadius: 'var(--mantine-radius-md)',
                }}
              >
                <Copy fz={small} fw={600}>
                  2 selected
                </Copy>
                <Button size="xs" variant="default">
                  Export
                </Button>
                <Button size="xs" variant="default">
                  Exclude
                </Button>
                <Button size="xs" variant="subtle" color="gray">
                  Clear
                </Button>
              </Group>
              <Button variant="default">Columns</Button>
            </Group>
          </Group>
          <Paper
            withBorder
            radius="lg"
            style={{ background: surface, overflow: 'hidden', position: 'relative' }}
          >
            <Box style={{ overflow: 'hidden', height: '100%' }}>
              <Table highlightOnHover verticalSpacing="0.5rem" stickyHeader>
                <Heads
                  labels={[
                    ['', 'left'],
                    ['Name', 'left'],
                    ['Date', 'left'],
                    ['Sport', 'left'],
                    ['Distance', 'right'],
                    ['Time', 'right'],
                    ['Climb', 'right'],
                    ['Average', 'right'],
                    ['Route', 'left'],
                  ]}
                />
                <ActivityRows focus={focus.id} ticked={['a1', 'a3']} />
              </Table>
            </Box>
            <Box style={{ position: 'absolute', left: '22rem', top: '12.5rem' }}>
              <Menu
                opened
                withinPortal={false}
                trapFocus={false}
                withInitialFocusPlaceholder={false}
                position="bottom-start"
                shadow="md"
                width="14rem"
              >
                <Menu.Target>
                  <UnstyledButton aria-label="Row actions" w={1} h={1} />
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item rightSection={<Kbd>↵</Kbd>}>Open</Menu.Item>
                  <Menu.Item>Show on map</Menu.Item>
                  <Menu.Item>Compare with route</Menu.Item>
                  <Menu.Item>Export…</Menu.Item>
                  <Menu.Item rightSection={<Kbd>F2</Kbd>}>Rename</Menu.Item>
                  <Menu.Item c="var(--colour-error-text)">Exclude</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Box>
          </Paper>
        </Box>
        <Box p="1rem" style={{ minHeight: 0, display: 'grid' }}>
          <Preview row={focus} chosen="a3" docked />
        </Box>
      </Box>
    </Shell>
  );
}

function Stat(props: { label: string; value: string; note?: string; record?: boolean }) {
  return (
    <Paper withBorder radius="lg" p="0.875rem 1rem" style={{ background: surface }}>
      <Eyebrow>{props.label}</Eyebrow>
      <Group gap="0.5rem" align="baseline">
        <Copy fw={700} fz="var(--mantine-font-size-xl)" style={num}>
          {props.value}
        </Copy>
        {props.record ? <RecordBadge /> : null}
      </Group>
      {props.note ? (
        <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
          {props.note}
        </Copy>
      ) : null}
    </Paper>
  );
}

function Card(props: { title: string; children: ReactNode; action?: ReactNode; fill?: boolean }) {
  return (
    <Paper
      withBorder
      radius="lg"
      style={{
        background: surface,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        minWidth: 0,
      }}
    >
      <Group justify="space-between" px="1rem" py="0.625rem" style={{ borderBottom: border }}>
        <Copy fw={700} fz={small}>
          {props.title}
        </Copy>
        {props.action}
      </Group>
      <Box p="1rem" style={{ flex: props.fill ? 1 : undefined, minHeight: 0 }}>
        {props.children}
      </Box>
    </Paper>
  );
}

/** The activity as a dashboard: a sticky header, stats, map beside linked charts, and tables. */
export function ActivityPage() {
  const r = row('a1');
  const cross = 0.46;
  return (
    <Shell active="Activities" title="Activities">
      <Box
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          background: surface,
          borderBottom: border,
          padding: '0.75rem 1.25rem',
        }}
      >
        <Group justify="space-between">
          <Group gap="0.875rem">
            <Button variant="subtle" color="gray" size="xs">
              ← Activities
            </Button>
            <Copy component="h2" m={0} fw={700} fz="var(--mantine-font-size-xl)">
              {r.name}
            </Copy>
            <SportBadge sport="ride" />
            <Copy fz={small} c="dimmed">
              {r.date}, 07:42
            </Copy>
            <RecordBadge />
          </Group>
          <Group gap="0.5rem">
            <Button variant="default">Create section</Button>
            <Button variant="default">Export</Button>
            <Button variant="default">Rename</Button>
            <Button variant="subtle" c="var(--colour-error-text)">
              Exclude
            </Button>
          </Group>
        </Group>
      </Box>
      <Box p="1.25rem" style={{ display: 'grid', gap: '1rem' }}>
        <Box
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
            gap: '1rem',
          }}
        >
          <Stat label="Distance" value="62.4 km" />
          <Stat label="Moving time" value="2:08:14" />
          <Stat label="Climb" value="540 m" />
          <Stat label="Average power" value="212 W" note="NP 231 W" />
          <Stat label="Heart rate" value="148 bpm" note="max 176" />
          <Stat label="Best section" value="6:41" record note="Harbour climb" />
        </Box>
        <Box
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
            gap: '1rem',
            alignItems: 'stretch',
          }}
        >
          <Paper
            withBorder
            radius="lg"
            style={{ overflow: 'hidden', minHeight: '32rem', position: 'relative' }}
          >
            <MapDrawing chosen="a1" crop={[220, 190, 600, 340]} />
            <Badge
              size="lg"
              variant="default"
              style={{ position: 'absolute', left: `${14 + cross * 56}%`, top: '41%' }}
            >
              31.2 km
            </Badge>
          </Paper>
          <Card title="Streams" action={<Scope value="Time" data={['Time', 'Distance']} />}>
            <Stack gap="0.875rem">
              <Lane
                label="Power"
                unit="W"
                colour="var(--colour-stream-power)"
                low={90}
                high={380}
                seed={1}
                crosshair={cross}
                area
              />
              <Lane
                label="Heart rate"
                unit="bpm"
                colour="var(--colour-stream-heartrate)"
                low={110}
                high={176}
                seed={3}
                crosshair={cross}
              />
              <Lane
                label="Elevation"
                unit="m"
                colour="var(--colour-stream-context-line)"
                low={120}
                high={640}
                seed={2}
                crosshair={cross}
                area
              />
              <Lane
                label="Speed"
                unit="km/h"
                colour="var(--colour-stream-speed)"
                low={12}
                high={46}
                seed={5}
                crosshair={cross}
              />
            </Stack>
          </Card>
        </Box>
        <Box
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(30rem, 1fr))',
            gap: '1rem',
          }}
        >
          <Card title="Sections matched">
            <Table verticalSpacing="0.375rem">
              <Heads
                labels={[
                  ['Section', 'left'],
                  ['Time', 'right'],
                  ['Best', 'right'],
                  ['Rank', 'right'],
                ]}
              />
              <Table.Tbody>
                {[
                  ['Harbour climb', '6:41', '6:41', '1 of 9', true],
                  ['Mill descent', '3:12', '3:05', '3 of 9', false],
                  ['Causeway', '9:58', '9:49', '2 of 12', false],
                ].map(([n, t, b, k, rec]) => (
                  <Table.Tr key={String(n)}>
                    <Table.Td>
                      <Group gap="0.5rem">
                        <Copy fz={small} fw={600}>
                          {n}
                        </Copy>
                        {rec ? <RecordBadge /> : null}
                      </Group>
                    </Table.Td>
                    <Table.Td ta="right" style={num}>
                      {t}
                    </Table.Td>
                    <Table.Td ta="right" style={num}>
                      {b}
                    </Table.Td>
                    <Table.Td ta="right" c="dimmed">
                      {k}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
          <Card title="Laps">
            <Table verticalSpacing="0.375rem">
              <Heads
                labels={[
                  ['Lap', 'left'],
                  ['Distance', 'right'],
                  ['Time', 'right'],
                  ['Power', 'right'],
                  ['Heart rate', 'right'],
                ]}
              />
              <Table.Tbody>
                {[1, 2, 3, 4].map((lap) => (
                  <Table.Tr key={lap}>
                    <Table.Td>{lap}</Table.Td>
                    <Table.Td ta="right" style={num}>
                      {(15.6).toFixed(1)} km
                    </Table.Td>
                    <Table.Td ta="right" style={num}>
                      0:3{lap}:{10 + lap * 7}
                    </Table.Td>
                    <Table.Td ta="right" style={num}>
                      {200 + lap * 6} W
                    </Table.Td>
                    <Table.Td ta="right" style={num}>
                      {142 + lap * 3} bpm
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
        </Box>
      </Box>
    </Shell>
  );
}

/** The routes explorer: routes beside a map, with the attempts and their spread. */
export function RoutesPage() {
  const routes = [
    ['Lakeshore', 22, '1:58:40', 'ride'],
    ['Ridge road', 14, '1:32:05', 'ride'],
    ['River path', 31, '52:14', 'run'],
    ['Park circuit', 40, '41:30', 'run'],
    ['Causeway', 9, '1:12:22', 'ride'],
  ] as const;
  const spread = series(22, 7000, 7900, 4);
  return (
    <Shell active="Routes" title="Routes" bare>
      <Box
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(20rem, 22rem) minmax(0, 1fr)',
          height: '100%',
          minHeight: 0,
        }}
      >
        <Box
          style={{ borderRight: border, background: surface, padding: '1rem', overflow: 'hidden' }}
        >
          <Stack gap="0.75rem">
            <TextInput aria-label="Filter routes" placeholder="Filter routes" />
            <Scope value="By use" data={['By use', 'By name', 'Newest']} />
            <Stack gap={0}>
              {routes.map(([name, count, best, sport], at) => (
                <UnstyledButton
                  key={name}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '0.25rem minmax(0, 1fr) auto',
                    gap: '0.75rem',
                    alignItems: 'center',
                    padding: '0.625rem 0.75rem',
                    borderRadius: 'var(--mantine-radius-md)',
                    background: at === 0 ? 'var(--colour-info-bg)' : 'transparent',
                  }}
                >
                  <Box
                    style={{
                      alignSelf: 'stretch',
                      borderRadius: '0.125rem',
                      background: SPORT_COLOUR[sport],
                    }}
                  />
                  <Box>
                    <Copy fw={600} fz={small}>
                      {name}
                    </Copy>
                    <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
                      {count} attempts
                    </Copy>
                  </Box>
                  <Copy fz={small} style={num}>
                    {best}
                  </Copy>
                </UnstyledButton>
              ))}
            </Stack>
          </Stack>
        </Box>
        <Box
          p="1.25rem"
          style={{
            display: 'grid',
            gridTemplateRows: 'auto minmax(0, 1fr)',
            gap: '1rem',
            overflow: 'hidden',
          }}
        >
          <Group justify="space-between">
            <Group gap="0.875rem">
              <Copy component="h2" m={0} fw={700} fz="var(--mantine-font-size-xl)">
                Lakeshore
              </Copy>
              <SportBadge sport="ride" />
              <Copy fz={small} c="dimmed">
                62 km, 22 attempts, since March
              </Copy>
            </Group>
            <Group gap="0.5rem">
              <Button variant="default">Rename</Button>
              <Button variant="default">Export</Button>
            </Group>
          </Group>
          <Box
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
              gap: '1rem',
              minHeight: 0,
            }}
          >
            <Paper withBorder radius="lg" style={{ overflow: 'hidden', minHeight: 0 }}>
              <MapDrawing chosen="a1" crop={[220, 190, 600, 340]} />
            </Paper>
            <Box
              style={{
                display: 'grid',
                gridTemplateRows: 'auto minmax(0, 1fr)',
                gap: '1rem',
                minHeight: 0,
              }}
            >
              <Paper withBorder radius="lg" style={{ background: surface }}>
                <Tabs defaultValue="attempts" variant="default">
                  <Tabs.List px="1rem">
                    <Tabs.Tab value="attempts">Attempts</Tabs.Tab>
                    <Tabs.Tab value="spread">Spread</Tabs.Tab>
                    <Tabs.Tab value="delta">Delta to best</Tabs.Tab>
                  </Tabs.List>
                </Tabs>
                <Box p="1rem">
                  <svg
                    viewBox="0 0 1000 120"
                    preserveAspectRatio="none"
                    role="img"
                    aria-label="Attempt times"
                    style={{ width: '100%', height: '7rem', display: 'block' }}
                  >
                    {spread.map((v, at) => {
                      const height = ((v - 6800) / 1200) * 100;
                      return (
                        <rect
                          key={at}
                          x={at * 45 + 6}
                          y={118 - height}
                          width={32}
                          height={height}
                          rx={3}
                          fill={
                            at === 13
                              ? 'var(--colour-achievement-bg)'
                              : at === 21
                                ? 'var(--colour-action-primary)'
                                : 'var(--colour-chart-series)'
                          }
                          fillOpacity={at === 13 || at === 21 ? 1 : 0.6}
                        />
                      );
                    })}
                  </svg>
                  <Group justify="space-between" mt="0.375rem">
                    <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
                      Mar
                    </Copy>
                    <Copy fz="var(--mantine-font-size-xs)" c="dimmed">
                      Nov
                    </Copy>
                  </Group>
                </Box>
              </Paper>
              <Paper withBorder radius="lg" style={{ background: surface, overflow: 'hidden' }}>
                <Table verticalSpacing="0.4375rem" stickyHeader>
                  <Heads
                    labels={[
                      ['Date', 'left'],
                      ['Time', 'right'],
                      ['Behind best', 'right'],
                      ['Power', 'right'],
                      ['', 'left'],
                    ]}
                  />
                  <Table.Tbody>
                    {ATTEMPTS.map(([d, t, b, p, rec], at) => (
                      <Table.Tr key={String(d)} bg={at === 1 ? 'var(--colour-info-bg)' : undefined}>
                        <Table.Td fw={600}>{d}</Table.Td>
                        <Table.Td ta="right" style={num}>
                          {t}
                        </Table.Td>
                        <Table.Td ta="right" c="dimmed" style={num}>
                          {b}
                        </Table.Td>
                        <Table.Td ta="right" style={num}>
                          {p}
                        </Table.Td>
                        <Table.Td>{rec ? <RecordBadge /> : null}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Paper>
            </Box>
          </Box>
        </Box>
      </Box>
    </Shell>
  );
}

/** Insights for muscles: the phone's own body drawing, shaded by the same steps, beside the exercises. */
export function MusclesPage() {
  const exercises = [
    ['Back squat', 'Quadriceps', 14, '92.5 kg'],
    ['Romanian deadlift', 'Hamstrings', 12, '100 kg'],
    ['Bench press', 'Chest', 12, '72.5 kg'],
    ['Pull-up', 'Upper back', 10, '+10 kg'],
    ['Overhead press', 'Shoulders', 9, '47.5 kg'],
    ['Calf raise', 'Calves', 8, '60 kg'],
  ] as const;
  return (
    <Shell active="Insights" title="Insights">
      <Box p="1.25rem" style={{ display: 'grid', gap: '1rem' }}>
        <Group justify="space-between">
          <Scope value="Muscles" data={['Training', 'Sections', 'Muscles', 'Records']} />
          <Scope value="3 months" data={['4 weeks', '3 months', 'Year']} />
        </Group>
        <Box
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 7fr)',
            gap: '1rem',
            alignItems: 'start',
          }}
        >
          <Card title="Weighted sets by muscle">
            <Box style={{ maxWidth: '36rem', margin: '0 auto' }}>
              <BodyFigure
                volumes={MUSCLES}
                shadeCeilings={[2, 6, 12, 18, 24]}
                sex="M"
                names={(slug) => MUSCLE_NAMES[slug] ?? slug}
                chosen="quadriceps"
                onChoose={() => undefined}
              />
            </Box>
          </Card>
          <Stack gap="1rem">
            <Box
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
                gap: '1rem',
              }}
            >
              <Stat label="Quadriceps" value="22 sets" note="most trained" />
              <Stat label="Upper : lower" value="0.8" note="balanced" />
              <Stat label="Sessions" value="34" note="last 3 months" />
            </Box>
            <Card title="Quadriceps: exercises">
              <Table verticalSpacing="0.4375rem">
                <Heads
                  labels={[
                    ['Exercise', 'left'],
                    ['Muscle', 'left'],
                    ['Sets', 'right'],
                    ['Top weight', 'right'],
                  ]}
                />
                <Table.Tbody>
                  {exercises.map(([name, muscle, sets, top], at) => (
                    <Table.Tr key={name} bg={at === 0 ? 'var(--colour-info-bg)' : undefined}>
                      <Table.Td fw={600}>{name}</Table.Td>
                      <Table.Td c="dimmed">{muscle}</Table.Td>
                      <Table.Td ta="right" style={num}>
                        {sets}
                      </Table.Td>
                      <Table.Td ta="right" style={num}>
                        {top}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Card>
          </Stack>
        </Box>
      </Box>
    </Shell>
  );
}

export const PAGES: Record<string, () => ReactNode> = {
  map: MapPage,
  activities: ActivitiesPage,
  activity: ActivityPage,
  routes: RoutesPage,
  muscles: MusclesPage,
};
