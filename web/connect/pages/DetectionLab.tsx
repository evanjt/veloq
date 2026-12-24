// The detection lab: section and grouping settings tried on the phone's preview, on a large map,
// before any of them is kept. The controls sit in a column beside the map. Releasing a slider, or
// committing its number, runs the preview with the values under trial; nothing is written until
// Keep, which asks first because it re-analyses the library. Discard writes nothing, and leaving
// with values that differ from the saved ones asks first.
//
// Sections: the map opens on the area's live catalogue, and a run draws the engine's proposal
// over it with a table of what it adds, removes and re-cuts. Grouping: each change asks one
// grouping run and paints the routes the phone holds by what it would do to them.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys, TFunction } from 'i18next';

import { DETECTION_PARAM_RANGES } from '@/features/routes/lib/detectionParams';
import { getPhaseDisplayKey } from '@/features/routes/lib/detectionProgress';
import { scopeGroupingDiff } from '@/features/routes/lib/groupingAreaScope';
import { GROUPING_PARAM_RANGES, paintPreview } from '@/features/routes/lib/groupingParams';

import {
  INITIAL_RUN,
  differs,
  keepPreviewed,
  keepWrites,
  labArea,
  labMode,
  labStep,
  sectionsDrawn,
  trialOf,
  withTrialValue,
  withoutTrial,
  type LabEffect,
  type LabEvent,
  type LabMode,
  type LabNotice,
  type PreviewHold,
  type PreviewSection,
  type Previewed,
  type RunState,
  type Trial,
} from '../detectionLab';
import {
  DETECTION_FIELDS,
  parseDetectionValue,
  type DetectionField,
  type DetectionSettings,
} from '../detectionSettings';
import { km, localDateTime } from '../format';
import { MapPane } from '../map/MapPane';
import { MapLayersPanel, useMapStyle } from '../map/MapControls';
import { groupingLabSpec, routesBox, sectionsBox, sectionsLabSpec } from '../map/labLayers';
import type { QueryClient } from '../query';
import { pageOpening, queryFor, type Screen } from '../routesList';
import { go, leavesPage, replaceRoute, withQuery, type Route } from '../router';
import { ReadNotice } from '../shell/StatePanes';
import {
  Alert,
  Button,
  Chip,
  ConfirmDialog,
  PageHeader,
  SegmentedControl,
  Skeleton,
  Slider,
  SplitPane,
  TextField,
  WriteReason,
} from '../ui';
import { useLeaveGuard } from '../useLeaveGuard';
import { useQueries, useRead, useWrite } from '../useRead';
import { useSavedWrite } from '../useSavedWrite';
import type { Methods } from '../schema';
import type { PageProps } from './types';

/** What a method that takes nothing is asked. */
const NO_ASK = { unused: null };

/** How many riding areas the picker ranks. */
const AREA_LIMIT = 8;
/** Between two asks of a running preview's progress. */
const POLL_MS = 400;
/** The routes the grouping mode reads in one ask, and the most asks it makes. */
const ROUTE_PAGE = 100;
const ROUTE_PAGES = 20;

type Area = { binKey: string; lat: number; lng: number; name: string | null; visitTotal: number };

const SECTION_FIELDS = DETECTION_FIELDS.filter((field) => field.group === 'sectionConfig');
const GROUPING_FIELDS = DETECTION_FIELDS.filter((field) => field.group === 'strictness');

/** The span a slider covers for each field: the range the engine was run over. */
function sliderRange(key: DetectionField['key']): { min: number; max: number; step: number } {
  switch (key) {
    case 'minMatchPct':
      return GROUPING_PARAM_RANGES.minMatchPercentage;
    case 'endpointThreshold':
      return GROUPING_PARAM_RANGES.endpointThreshold;
    default:
      return DETECTION_PARAM_RANGES[key];
  }
}

export function DetectionLabPage(props: PageProps) {
  return <DetectionLab route={props.route} />;
}

export function DetectionLab({ route }: { route: Route }) {
  const { t } = useTranslation();
  const settings = useRead('detection.settings', {} as never);
  const saved = settings.data;
  if (settings.error && !saved) {
    return (
      <ReadNotice
        error={settings.error}
        subject={t('connectPage.read.subject.detection')}
        onRetry={settings.retry}
      />
    );
  }
  if (!saved) {
    return (
      <div id="detection-lab-loading">
        <Skeleton lines={8} label={t('connectPage.read.loading')} />
      </div>
    );
  }
  return <Lab route={route} saved={saved} />;
}

function Lab({ route, saved }: { route: Route; saved: DetectionSettings }) {
  const { t } = useTranslation();
  const mode = labMode(route);
  const trial = trialOf(route, saved);
  const changed = differs(saved, trial);
  useLeaveGuard(route, changed, t('connectPage.detectionLab.leave'), leavesPage);
  const areas = useRead('detection.previewAreas', { limit: AREA_LIMIT });
  const ranked: Area[] = areas.data?.areas ?? [];
  const asked = labArea(route);
  const area = ranked.find((each) => each.binKey === asked) ?? ranked[0] ?? null;
  const { save, refusal, blocked } = useSavedWrite(['detection.settings']);
  const [confirming, setConfirming] = useState(false);
  const [kept, setKept] = useState(0);

  const header = (
    <PageHeader
      primary={
        <SegmentedControl
          id="detection-lab-mode"
          label={t('connectPage.detectionLab.mode')}
          hideLabel
          value={mode}
          options={[
            { value: 'sections', label: t('connectPage.routes.sections') },
            { value: 'grouping', label: t('connectPage.detectionLab.modeGrouping') },
          ]}
          onChange={(next: LabMode) =>
            go(withQuery(route, { mode: next === 'grouping' ? 'grouping' : null }))
          }
        />
      }
    />
  );

  const areasLoading = areas.loading && areas.data === undefined;
  const picker = (
    <AreaPicker
      areas={ranked}
      chosen={area?.binKey ?? null}
      loading={areasLoading}
      onChoose={(binKey) => go(withQuery(route, { area: binKey }))}
    />
  );

  const writes = keepWrites(saved, trial);
  const grouping = writes.every((write) => write.method === 'detection.setStrictness');
  const actions = (previewed: Previewed) => (
    <div className="lab-actions">
      <WriteReason reason={blocked ? t(blocked) : undefined} />
      {refusal ? <Alert tone="error">{refusal}</Alert> : null}
      <div className="lab-buttons">
        <Button
          id="detection-lab-discard"
          disabled={!changed}
          onClick={() => {
            replaceRoute(withoutTrial(route));
            setKept((count) => count + 1);
          }}
        >
          {t('settings.previewDiscard')}
        </Button>
        <Button
          id="detection-lab-keep"
          variant="primary"
          disabled={!changed || !keepPreviewed(writes, previewed) || blocked !== null}
          onClick={() => setConfirming(true)}
        >
          {t('settings.previewKeep')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t(grouping ? 'settings.groupingKeepTitle' : 'settings.previewKeepTitle')}
        description={t(grouping ? 'settings.groupingKeepWarning' : 'settings.previewKeepWarning')}
        confirmLabel={t('settings.previewKeep')}
        cancelLabel={t('common.cancel')}
        variant="primary"
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          void (async () => {
            for (const write of writes) {
              if (!(await save(write))) return;
            }
            replaceRoute(withoutTrial(route));
            setKept((count) => count + 1);
          })();
        }}
      />
    </div>
  );

  const fields = (
    <TrialFields
      fields={mode === 'grouping' ? GROUPING_FIELDS : SECTION_FIELDS}
      route={route}
      saved={saved}
      trial={trial}
      reset={kept}
      onCommit={(next) => replaceRoute(next)}
    />
  );

  return (
    <section id="detection-lab" data-testid="detection-lab">
      <div className="lab-top">
        <p className="lab-subtitle">{t('connectPage.detectionLab.subtitle')}</p>
        {header}
      </div>
      {mode === 'grouping' ? (
        <GroupingLab
          area={area}
          areas={ranked}
          trial={trial}
          controls={(notice, previewed) => (
            <Controls
              picker={picker}
              fields={fields}
              notice={notice}
              actions={actions(previewed)}
            />
          )}
        />
      ) : (
        <SectionsLab
          area={area}
          trial={trial}
          saved={saved}
          reset={kept}
          areaUnknown={areas.data !== undefined && area === null}
          controls={(notice, previewed) => (
            <Controls
              picker={picker}
              fields={fields}
              notice={notice}
              actions={actions(previewed)}
            />
          )}
        />
      )}
    </section>
  );
}

function Controls(props: {
  picker: React.ReactNode;
  fields: React.ReactNode;
  notice: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <div id="detection-lab-controls" className="pane lab-controls">
      {props.picker}
      {props.fields}
      <div id="detection-lab-notice" aria-live="polite">
        {props.notice}
      </div>
      {props.actions}
    </div>
  );
}

function AreaPicker(props: {
  areas: readonly Area[];
  chosen: string | null;
  loading: boolean;
  onChoose: (binKey: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="lab-group" aria-labelledby="detection-lab-area-title">
      <h2 id="detection-lab-area-title" className="lab-heading">
        {t('connectPage.detectionLab.area')}
      </h2>
      {props.loading ? (
        <Skeleton lines={3} label={t('connectPage.read.loading')} />
      ) : (
        <ul id="detection-lab-areas" className="lab-areas">
          {props.areas.map((area, index) => (
            <li key={area.binKey}>
              <Chip
                className="lab-area"
                selected={area.binKey === props.chosen}
                onToggle={() => props.onChoose(area.binKey)}
              >
                <span className="lab-area-index">{index + 1}</span>
                <span className="lab-area-name">
                  {area.name ??
                    t('settings.previewAreaFallback', { letter: String.fromCharCode(65 + index) })}
                </span>
                <span className="lab-area-visits">
                  {t('settings.previewAreaVisits', { count: area.visitTotal })}
                </span>
              </Chip>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TrialFields(props: {
  fields: readonly DetectionField[];
  route: Route;
  saved: DetectionSettings;
  trial: Trial;
  /** Changes when the values were kept or discarded, so a typed draft is dropped. */
  reset: number;
  onCommit: (next: Route) => void;
}) {
  const { t } = useTranslation();
  const value = (field: DetectionField) =>
    field.read({
      ...props.saved,
      sectionConfig: props.trial.sectionConfig,
      strictness: props.trial.strictness,
    });
  return (
    <section className="lab-group">
      <ul
        id="detection-lab-values"
        className="lab-values"
        aria-label={t('connectPage.detectionLab.values')}
      >
        {props.fields.map((field) => (
          <TrialField
            key={`${field.key}:${props.reset}`}
            field={field}
            value={value(field)}
            onCommit={(next) =>
              props.onCommit(withTrialValue(props.route, props.saved, field.key, next))
            }
          />
        ))}
      </ul>
    </section>
  );
}

function TrialField(props: {
  field: DetectionField;
  value: number;
  onCommit: (value: number) => void;
}) {
  const { t } = useTranslation();
  const { field, value } = props;
  const range = sliderRange(field.key);
  const [moving, setMoving] = useState<number | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<ParseKeys | null>(null);
  const shown = moving ?? value;
  const label = t(field.label);
  const commit = (next: number) => {
    setMoving(null);
    setDraft(null);
    setError(null);
    if (next !== value) props.onCommit(next);
  };
  const commitText = () => {
    if (draft === null) return;
    const parsed = parseDetectionValue(field, draft);
    if (parsed.ok) commit(parsed.value);
    else setError(parsed.error);
  };
  return (
    <li className="lab-value" data-field={field.key}>
      <TextField
        id={`detection-lab-${field.key}`}
        label={label}
        inputMode="decimal"
        width="figure"
        inline
        value={draft ?? String(shown)}
        onChange={setDraft}
        onBlur={commitText}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitText();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setDraft(null);
            setError(null);
          }
        }}
      />
      <Slider
        id={`detection-lab-${field.key}-slider`}
        label={label}
        min={Math.min(range.min, shown)}
        max={Math.max(range.max, shown)}
        step={range.step}
        slim
        value={shown}
        onChange={setMoving}
        onChangeEnd={commit}
      />
      {error ? <Alert tone="error">{t(error)}</Alert> : null}
    </li>
  );
}

/** The words for what holds detection, the same ones the phone's sections page uses. */
function holdText(hold: NonNullable<PreviewHold>, t: TFunction): string {
  if (hold === 'elevationPaused') return t('sections.detectionHeldElevationPaused');
  if (hold === 'elevationRunning') return t('sections.detectionPausedElevation');
  if (hold === 'cutover') return t('sections.detectionPaused');
  return t('sections.detectionHeldElevationWaiting', { count: hold.elevationWaiting.remaining });
}

/** The words for what the lab says beside the map. */
function noticeText(notice: LabNotice, t: TFunction): string {
  if (notice.kind === 'runFailed') return t('settings.previewFailed');
  switch (notice.outcome) {
    case 'busy':
      return t('connectPage.detectionLab.busy');
    case 'held':
      if (notice.hold !== null) return holdText(notice.hold, t);
      return notice.retryAtMs === null
        ? t('connectPage.detectionLab.held')
        : t('connectPage.detectionLab.heldUntil', { time: localDateTime(notice.retryAtMs) });
    case 'notOwed':
      return t('settings.previewRefusedNothingCovers');
    case 'notReady':
      return t('sections.rescanRefusedNotReady');
    case 'notConfigured':
      return t('sections.rescanRefusedOff');
    default:
      return t('settings.previewRefusedFailed');
  }
}

/** How the run sends a write: the page's write path, which knows whether the phone is in front. */
type SendWrite = (method: string, params: object) => Promise<{ result: unknown }>;

/**
 * The section run: one slot on the phone, driven by the lab's step. It sends what each step asks
 * and feeds each answer back as the next event. Stopping it drops every answer still owed, and a
 * run left in flight is cancelled, since it holds the phone's one slot until it ends.
 */
class SectionRun {
  private state: RunState = INITIAL_RUN;
  private live = false;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private send: SendWrite = () => Promise.reject(new Error('the run has no write path yet'));

  constructor(
    private readonly queries: QueryClient,
    private readonly onState: (state: RunState) => void
  ) {}

  /** The page's write path, which the page hands over again whenever it changes. */
  sendWith(send: SendWrite) {
    this.send = send;
  }

  start() {
    this.live = true;
  }

  stop() {
    this.live = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    if (this.state.inFlight)
      void this.send('detection.previewCancel', NO_ASK).catch(() => undefined);
  }

  readonly dispatch = (event: LabEvent) => {
    if (!this.live) return;
    const step = labStep(this.state, event);
    this.state = step.state;
    this.onState(step.state);
    for (const effect of step.effects) this.perform(effect, event.type === 'progress');
  };

  private perform(effect: LabEffect, later: boolean) {
    switch (effect.ask) {
      case 'cancel':
        void this.send('detection.previewCancel', NO_ASK).catch(() => undefined);
        return;
      case 'start': {
        const { generation } = effect;
        this.send('detection.previewStart', effect.params).then(
          ({ result }) => {
            const started = result as Methods['detection.previewStart']['result'];
            this.dispatch({
              type: 'started',
              generation,
              outcome: started.outcome,
              retryAtMs: started.retryAtMs,
              hold: started.hold,
            });
          },
          () => this.dispatch({ type: 'lost', generation })
        );
        return;
      }
      case 'progress': {
        const { generation } = effect;
        const ask = () =>
          this.queries.ask('detection.previewProgress', NO_ASK).then(
            (progress) => this.dispatch({ type: 'progress', generation, progress }),
            () => this.dispatch({ type: 'lost', generation })
          );
        // The first ask goes at once; a run still going is asked again after a pause.
        if (!later) {
          void ask();
          return;
        }
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          void ask();
        }, POLL_MS);
        this.timers.add(timer);
        return;
      }
      case 'take': {
        const { generation } = effect;
        this.queries.ask('detection.previewTake', NO_ASK).then(
          (taken) => this.dispatch({ type: 'taken', generation, payload: taken.payload }),
          () => this.dispatch({ type: 'lost', generation })
        );
        return;
      }
    }
  }
}

function useSectionRun() {
  const queries = useQueries();
  const { run } = useWrite();
  const [state, setState] = useState<RunState>(INITIAL_RUN);
  const [runner] = useState(() => new SectionRun(queries, setState));
  useEffect(() => {
    runner.sendWith((method, params) =>
      run(method as 'detection.previewStart', params as Methods['detection.previewStart']['params'])
    );
  }, [runner, run]);
  useEffect(() => {
    runner.start();
    return () => runner.stop();
  }, [runner]);
  return { state, dispatch: runner.dispatch };
}

function SectionsLab(props: {
  area: Area | null;
  trial: Trial;
  saved: DetectionSettings;
  reset: number;
  areaUnknown: boolean;
  controls: (notice: React.ReactNode, previewed: Previewed) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const { area, trial, saved } = props;
  const queries = useQueries();
  const { state, dispatch } = useSectionRun();
  const current = useRead(
    'detection.previewCurrent',
    area ? { lat: area.lat, lng: area.lng } : null
  );
  const [lit, setLit] = useState<string | null>(null);
  const style = useMapStyle();
  const areaKey = area?.binKey ?? null;
  const config = trial.sectionConfig;
  const configKey = JSON.stringify(config);
  const savedKey = JSON.stringify(saved.sectionConfig);

  // A new area, or values kept or discarded, start again from the live catalogue; values under
  // trial that differ from the saved ones are run at once, so a reload shows what it held.
  useEffect(() => {
    if (!area) return;
    dispatch({ type: 'area' });
    if (configKey !== savedKey) dispatch({ type: 'release', lat: area.lat, lng: area.lng, config });
    // The area and the reset count are the triggers; the config is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaKey, props.reset, dispatch]);

  const sections = current.data?.sections;
  useEffect(() => {
    if (sections !== undefined) dispatch({ type: 'current', sections });
  }, [sections, state.generation, dispatch]);

  // A committed value runs the preview; the commit moved the address, so the config is new. Values
  // back at the saved ones, by a slider or by Keep or Discard, are what the live catalogue already
  // shows, so the map returns to it and nothing runs.
  const last = useRef(configKey);
  useEffect(() => {
    if (last.current === configKey) return;
    last.current = configKey;
    if (!area) return;
    if (configKey === savedKey) dispatch({ type: 'area' });
    else dispatch({ type: 'release', lat: area.lat, lng: area.lng, config });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const preview = state.drawn?.kind === 'preview' ? state.drawn.payload : null;
  const live = useMemo(() => sections ?? [], [sections]);
  const spec = useMemo(
    () => sectionsLabSpec(style.base, { current: live, preview, lit }),
    [style.base, live, preview, lit]
  );
  const box = sectionsBox(preview ? [...live, ...preview.sections] : live);
  const boxKey = box ? box.flat().join(',') : '';
  const camera = useMemo(
    () =>
      box
        ? { bounds: [box[0][0], box[0][1], box[1][0], box[1][1]] as maplibregl.Bounds }
        : area
          ? { center: [area.lng, area.lat] as maplibregl.LngLat, zoom: 11 }
          : {},
    // The box is rebuilt on every render; its content is what moves the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boxKey, areaKey]
  );

  const held = state.notice?.kind === 'refused' && state.notice.outcome === 'held';
  const hold =
    state.notice && held ? (
      <div id="detection-lab-hold" aria-live="polite">
        <Alert tone="warning">
          <span data-notice="held">{noticeText(state.notice, t)}</span>
        </Alert>
      </div>
    ) : null;
  const notice = (
    <>
      {state.notice && !held ? (
        <Alert tone={state.notice.kind === 'runFailed' ? 'error' : 'warning'}>
          <span data-notice={state.notice.kind === 'refused' ? state.notice.outcome : 'runFailed'}>
            {noticeText(state.notice, t)}
          </span>
        </Alert>
      ) : null}
      {current.error && !current.data ? (
        <Alert tone="error">{t('settings.previewCurrentFailed')}</Alert>
      ) : null}
      {props.areaUnknown ? (
        <Alert tone="warning">{t('settings.previewRefusedNothingCovers')}</Alert>
      ) : null}
    </>
  );

  return (
    <div className="lab-body">
      {hold}
      <SplitPane
        label={t('connectPage.detectionLab.title')}
        storageKey="connect.detectionLab.controlsWidth"
        defaultRem={22}
        minRem={18}
        maxRem={30}
        fill
        stackBelow={1100}
        first={props.controls(notice, { sections: sectionsDrawn(state, trial), grouping: false })}
        second={
          <div className="lab-map-and-changes">
            <div
              id="detection-lab-map"
              className="pane map-host"
              data-state={state.inFlight ? 'running' : preview ? 'complete' : 'current'}
            >
              {state.inFlight ? <RunProgressLine progress={state.progress} /> : null}
              <MapPane
                label={t('connectPage.activity.map')}
                base={style.base}
                terrain={style.terrain}
                spec={spec}
                camera={camera}
                queries={queries}
                onMove={(found) => {
                  const next = found?.id ?? null;
                  if (next !== lit) setLit(next);
                }}
              >
                <MapLayersPanel
                  base={style.base}
                  onBase={style.setBase}
                  terrain={style.terrain}
                  onTerrain={style.setTerrain}
                />
              </MapPane>
            </div>
            <Changes preview={preview} lit={lit} onLit={setLit} />
          </div>
        }
      />
    </div>
  );
}

function RunProgressLine({ progress }: { progress: RunState['progress'] }) {
  const { t } = useTranslation();
  const phase = progress ? getPhaseDisplayKey(progress.phase) : null;
  const words = phase ? t(phase) : t('connectPage.detectionLab.running');
  return (
    <div id="detection-lab-progress" className="lab-progress lab-card" role="status">
      <span>{words}</span>
      {progress && progress.total > 0 ? (
        <span className="lab-progress-counts">
          {t('connectPage.detectionLab.runCounts', {
            completed: progress.completed,
            total: progress.total,
          })}
        </span>
      ) : null}
      <progress
        max={100}
        aria-label={words}
        {...(progress ? { value: Math.round(progress.percent) } : {})}
      />
    </div>
  );
}

const STATUS_WORDS: Readonly<Record<string, ParseKeys>> = {
  unchanged: 'settings.previewStatusUnchanged',
  changed: 'settings.previewStatusChanged',
  new: 'settings.previewStatusNew',
  gone: 'settings.previewStatusGone',
};

/** The words for the engine's status of a previewed section; a status the page has no words for is shown as given. */
function statusWords(status: string, t: TFunction): string {
  const key = STATUS_WORDS[status];
  return key === undefined ? status : t(key);
}

/** What the preview adds, removes and re-cuts, in the engine's order; a row lights its line. */
function Changes(props: {
  preview: Extract<RunState['drawn'], { kind: 'preview' }>['payload'] | null;
  lit: string | null;
  onLit: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  if (!props.preview) return null;
  const { counts, sections, pool, elapsedMs } = props.preview;
  const rows = sections.filter((section) => section.status !== 'unchanged');
  // A new section has no name yet, so it is numbered among the new ones, as the phone numbers it.
  const numbers = new Map(
    sections
      .filter((section) => section.status === 'new')
      .map((section, index) => [section.id, index + 1] as const)
  );
  const nameOf = (section: PreviewSection) => {
    if (section.name) return section.name;
    const number = numbers.get(section.id);
    return number === undefined
      ? t('connectPage.routes.unnamedSection')
      : t('settings.previewNewSectionName', { number });
  };
  return (
    <section
      id="detection-lab-changes"
      className="pane lab-changes"
      aria-labelledby="detection-lab-changes-title"
    >
      <h2 id="detection-lab-changes-title" className="lab-heading">
        {t('connectPage.detectionLab.changes')}
      </h2>
      <p id="detection-lab-counts" className="lab-counts">
        {[
          t('settings.previewUnchanged', { count: counts.unchanged }),
          t('settings.previewChanged', { count: counts.changed }),
          t('settings.previewNew', { count: counts.new }),
          t('settings.previewGone', { count: counts.gone }),
        ].join(' · ')}
      </p>
      <p className="note">
        {t('settings.previewPoolCost', {
          count: pool.activities,
          duration: `${(elapsedMs / 1000).toFixed(1)} s`,
        })}
      </p>
      {rows.length === 0 ? (
        <p className="note">{t('connectPage.detectionLab.noChanges')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('connectPage.detectionLab.colSection')}</th>
              <th scope="col">{t('connectPage.detectionLab.colChange')}</th>
              <th scope="col">{t('connectPage.columns.distance')}</th>
              <th scope="col">{t('connectPage.routes.traversals')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((section) => (
              <tr
                key={section.id}
                data-row={section.id}
                data-status={section.status}
                aria-selected={props.lit === section.id}
                onPointerEnter={() => props.onLit(section.id)}
                onPointerLeave={() => props.onLit(null)}
              >
                <td>{nameOf(section)}</td>
                <td>{statusWords(section.status, t)}</td>
                <td>{km(section.distanceM)}</td>
                <td>{section.visits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A route as the grouping paint and the area scope read it. */
type HeldRoute = {
  groupId: string;
  representativeId: string;
  bounds?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
};

/** Every route the phone holds, read a page at a time, for the grouping paint. */
function useAllRoutes(): HeldRoute[] | null {
  const queries = useQueries();
  const [routes, setRoutes] = useState<HeldRoute[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const held: HeldRoute[] = [];
      for (let at = 0; at < ROUTE_PAGES; at += 1) {
        const ask = {
          ...queryFor(pageOpening(), at),
          groupLimit: ROUTE_PAGE,
          groupOffset: at * ROUTE_PAGE,
        };
        let page: Screen;
        try {
          page = (await queries.fetch('routes.screen', ask as never)) as Screen;
        } catch {
          break;
        }
        for (const group of page.groups) {
          held.push({
            groupId: group.groupId,
            representativeId: group.representativeId,
            ...(group.bounds ? { bounds: group.bounds } : {}),
          });
        }
        if (!page.hasMoreGroups || page.groups.length === 0) break;
      }
      if (live) setRoutes(held);
    })();
    return () => {
      live = false;
    };
  }, [queries]);
  return routes;
}

const NO_DIFF = {
  routes: [],
  previewGroupCount: 0,
  droppedCount: 0,
  mergedCount: 0,
  splitCount: 0,
};

function GroupingLab(props: {
  area: Area | null;
  areas: readonly Area[];
  trial: Trial;
  controls: (notice: React.ReactNode, previewed: Previewed) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const style = useMapStyle();
  const queries = useQueries();
  const grouping = useRead('detection.groupingPreview', { strictness: props.trial.strictness });
  const routes = useAllRoutes();
  const [lit, setLit] = useState<string | null>(null);
  const answer = grouping.data;
  const painted = useMemo(
    () =>
      answer && answer.outcome === 'grouped' && routes
        ? paintPreview(routes, answer.groups, answer.spreads)
        : null,
    [answer, routes]
  );
  const areaKey = props.area?.binKey ?? null;
  // The grouping runs over the whole library; the area decides which routes are drawn, framed
  // and counted, as on the phone.
  const scoped = useMemo(
    () => scopeGroupingDiff(routes ?? [], painted ?? NO_DIFF, props.areas, areaKey),
    [routes, painted, props.areas, areaKey]
  );
  const shown = useMemo(() => [...scoped.inAreaRouteIds], [scoped]);
  const merging = useMemo(
    () =>
      painted?.routes
        .filter((route) => route.mergesWithAnother && scoped.inAreaRouteIds.has(route.groupId))
        .map((route) => route.groupId) ?? [],
    [painted, scoped]
  );
  const dropped = useMemo(
    () =>
      painted?.routes
        .filter((route) => route.previewKey === null && scoped.inAreaRouteIds.has(route.groupId))
        .map((route) => route.groupId) ?? [],
    [painted, scoped]
  );
  const spec = useMemo(
    () => groupingLabSpec(style.base, { shown, merging, dropped, lit }),
    [style.base, shown, merging, dropped, lit]
  );
  const box = routesBox(routes ?? [], scoped.inAreaRouteIds);
  const boxKey = box ? box.join(',') : '';
  const camera = useMemo(
    () =>
      box
        ? { bounds: box as maplibregl.Bounds }
        : props.area
          ? { center: [props.area.lng, props.area.lat] as maplibregl.LngLat, zoom: 11 }
          : {},
    // The box is rebuilt on every render; its content is what moves the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boxKey, areaKey]
  );
  const { inArea } = scoped;
  const unchanged =
    inArea.mergedCount === 0 && inArea.droppedCount === 0 && inArea.splitCount === 0;
  const running =
    grouping.loading || grouping.refreshing || (answer !== undefined && routes === null);
  const notice = (
    <>
      {grouping.error || answer?.outcome === 'refused' || answer?.outcome === 'cancelled' ? (
        <Alert tone="error">{t('settings.groupingFailed')}</Alert>
      ) : null}
      {painted ? (
        <ul id="detection-lab-grouping-counts" className="lab-counts">
          <li>
            {t('connectPage.detectionLab.groupingNowThen', {
              now: routes?.length ?? 0,
              then: painted.previewGroupCount,
            })}
          </li>
          {unchanged ? <li>{t('settings.groupingAreaUnchanged')}</li> : null}
          {inArea.mergedCount > 0 ? (
            <li data-legend="merging">
              {t('settings.groupingMerged', { count: inArea.mergedCount })}
            </li>
          ) : null}
          {inArea.droppedCount > 0 ? (
            <li data-legend="dropped">
              {t('settings.groupingDropped', { count: inArea.droppedCount })}
            </li>
          ) : null}
          {inArea.splitCount > 0 ? (
            <li>{t('settings.groupingSplit', { count: inArea.splitCount })}</li>
          ) : null}
        </ul>
      ) : null}
      {painted && routes?.length === 0 ? (
        <p className="note">{t('settings.groupingNothingToGroup')}</p>
      ) : null}
    </>
  );
  return (
    <SplitPane
      label={t('connectPage.detectionLab.title')}
      storageKey="connect.detectionLab.controlsWidth"
      defaultRem={22}
      minRem={18}
      maxRem={30}
      fill
      stackBelow={1100}
      first={props.controls(notice, {
        sections: false,
        grouping: painted !== null && !grouping.loading && !grouping.refreshing && !grouping.error,
      })}
      second={
        <div className="lab-map-and-changes">
          <div
            id="detection-lab-map"
            className="pane map-host"
            data-state={running ? 'running' : painted ? 'complete' : 'current'}
          >
            {running ? (
              <p id="detection-lab-progress" className="lab-progress lab-card" role="status">
                {t('settings.groupingRunning')}
              </p>
            ) : null}
            <ul id="detection-lab-legend" className="lab-legend">
              <li data-legend="ridden">{t('connectPage.detectionLab.legendRidden')}</li>
              <li data-legend="merging">{t('connectPage.detectionLab.legendMerged')}</li>
              <li data-legend="dropped">{t('connectPage.detectionLab.legendDropped')}</li>
            </ul>
            <MapPane
              label={t('connectPage.activity.map')}
              base={style.base}
              terrain={style.terrain}
              spec={spec}
              camera={camera}
              queries={queries}
              onMove={(found) => {
                const next = found?.id ?? null;
                if (next !== lit) setLit(next);
              }}
            >
              <MapLayersPanel
                base={style.base}
                onBase={style.setBase}
                terrain={style.terrain}
                onTerrain={style.setTerrain}
              />
            </MapPane>
          </div>
        </div>
      }
    />
  );
}
