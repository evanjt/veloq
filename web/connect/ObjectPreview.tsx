// One preview for an activity, a route and a section: the name, date, sport and key figures, a
// small track and elevation profile, the sections and route an activity matched, and the actions
// on it. The activities page, the map's selection panel and the section list all show this, so a
// thing pointed at reads the same wherever it is pointed at. `compact` is the light card a hover
// shows: the name and a few figures, with no actions.

import { createContext, useContext, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Sparkline } from './charts/Sparkline';
import { activityFormatListed, exportActivityFile } from './activityFiles';
import { courseListed, exportCourse } from './courses';
import { useSingleExport } from './useSingleExport';
import { elapsed, km } from './format';
import { isoDay } from './map/view';
import { useSportName } from './names';
import { Trend } from './pages/SectionParts';
import { THUMB, trackShape } from './preview';
import { standingAsk, type PreviewKind } from './previewReads';
import { go } from './router';
import type {
  FfiLinkActivityPreview,
  FfiLinkRouteStanding,
  FfiLinkSectionAttempt,
  FfiLinkSectionBest,
  FfiLinkSectionStanding,
} from './schema';
import { Reading } from './shell/StatePanes';
import { Alert, Badge, Button, TextField } from './ui';
import { useQueries, useRead, type Read } from './useRead';
import { useSavedWrite } from './useSavedWrite';

export type { PreviewKind } from './previewReads';

const PROFILE_HEIGHT = 56;

/** True inside a card that pins its own Open link, so the preview does not repeat it. */
export const OpenPinned = createContext(false);

type PreviewProps = {
  kind: PreviewKind;
  id: string;
  /** The light card: the name and the leading figures, nothing to act on. */
  compact?: boolean;
};

export function Preview({ kind, id, compact = false }: PreviewProps) {
  return kind === 'activity' ? (
    <ActivityPreview id={id} compact={compact} />
  ) : (
    <StandingPreview kind={kind} id={id} compact={compact} />
  );
}

/** The frame: Enter on the preview, outside its own controls, opens the page. */
function Frame({ kind, id, compact, children }: PreviewProps & { children: React.ReactNode }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (compact || event.key !== 'Enter') return;
    const tag = (event.target as { tagName?: string } | null)?.tagName;
    if (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT') return;
    event.preventDefault();
    go({ screen: kind, id, query: [] });
  };
  return (
    <section
      className="preview"
      data-kind={kind}
      data-compact={compact || undefined}
      tabIndex={compact ? undefined : 0}
      onKeyDown={onKeyDown}
    >
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (value === null) return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

const whole = (value: number | null | undefined, unit: string) =>
  value == null ? null : `${Math.round(value)} ${unit}`;

const PREVIEW_SUBJECT = 'connectPage.read.subject.preview' as const;

function ActivityPreview({ id, compact }: { id: string; compact: boolean }) {
  const read = useRead('activity.preview', { id });
  return (
    <Frame kind="activity" id={id} compact={compact}>
      <Reading read={read} subject={PREVIEW_SUBJECT}>
        {(data) => <ActivityBody data={data} compact={compact} />}
      </Reading>
    </Frame>
  );
}

function ActivityBody({ data, compact }: { data: FfiLinkActivityPreview; compact: boolean }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const shape = data.track === '' ? null : trackShape(data.track);
  return (
    <>
      <h3 className="panel-title">{data.name}</h3>
      <p className="meta">
        {isoDay(data.date)} · {sportName(data.sportType)}
      </p>
      <dl className="facts">
        <Fact label={t('connectPage.facts.distance')} value={km(data.distanceMeters)} />
        <Fact
          label={t('connectPage.facts.movingTime')}
          value={elapsed(data.movingTimeSecs * 1000)}
        />
        <Fact label={t('connectPage.facts.climbing')} value={whole(data.elevationGainM, 'm')} />
        {compact ? null : (
          <>
            <Fact label={t('connectPage.facts.averageHr')} value={whole(data.avgHr, 'bpm')} />
            <Fact label={t('connectPage.facts.averagePower')} value={whole(data.avgPower, 'W')} />
            <Fact
              label={t('connectPage.facts.trainingLoad')}
              value={data.trainingLoad == null ? null : String(Math.round(data.trainingLoad))}
            />
          </>
        )}
      </dl>
      {shape ? (
        <svg
          className="preview-track"
          viewBox={`0 0 ${THUMB} ${THUMB}`}
          role="img"
          aria-label={t('connectPage.preview.track')}
        >
          <path d={shape.path} className="thumb-line" />
          <circle cx={shape.start[0]} cy={shape.start[1]} r="2.5" className="thumb-start" />
          <circle cx={shape.end[0]} cy={shape.end[1]} r="2.5" className="thumb-end" />
        </svg>
      ) : null}
      {data.profile.length >= 2 ? (
        <Sparkline
          className="preview-profile"
          lines={[{ values: data.profile, className: 'preview-profile-line' }]}
          range="fit"
          height={PROFILE_HEIGHT}
          label={t('connectPage.preview.profile')}
        />
      ) : null}
      {compact ? null : (
        <>
          <MatchedRoute route={data.route} />
          <MatchedSections sections={data.sections} />
          <ActivityActions data={data} />
        </>
      )}
    </>
  );
}

function MatchedRoute({ route }: { route: FfiLinkActivityPreview['route'] }) {
  const { t } = useTranslation();
  if (!route) return null;
  return (
    <p className="preview-route">
      <a href={`#/route/${encodeURIComponent(route.id)}`}>
        {route.name ?? t('connectPage.preview.unnamed')}
      </a>{' '}
      <span className="meta">
        {t('connectPage.preview.rank', { rank: route.rank, attempts: route.attempts })}
      </span>
    </p>
  );
}

function MatchedSections({ sections }: { sections: FfiLinkActivityPreview['sections'] }) {
  const { t } = useTranslation();
  if (sections.length === 0) return null;
  return (
    <ul className="preview-sections" aria-label={t('connectPage.preview.sections')}>
      {sections.map((section) => (
        <li key={`${section.id}:${section.direction}`}>
          <a href={`#/section/${encodeURIComponent(section.id)}`}>{section.name}</a>{' '}
          <span className="meta">
            {elapsed(section.lapTimeSecs * 1000)}
            {section.direction === 'reverse' ? ` · ${t('connectPage.preview.reverse')}` : ''}
          </span>
          {section.isRecord ? <Badge tone="record">{t('connectPage.preview.record')}</Badge> : null}
        </li>
      ))}
    </ul>
  );
}

function ActivityActions({ data }: { data: FfiLinkActivityPreview }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const { save, refusal } = useSavedWrite(['activity.preview', 'route.standing']);
  const { busy, run } = useSingleExport();
  const gpx = activityFormatListed(queries, 'gpx');
  const fit = activityFormatListed(queries, 'fit');
  const route = data.route;
  const pinned = useContext(OpenPinned);
  return (
    <>
      <p className="actions">
        {pinned ? null : (
          <a className="open-activity" href={`#/activity/${encodeURIComponent(data.id)}`}>
            {t('connectPage.library.open')}
          </a>
        )}
        {gpx ? (
          <Button
            size="sm"
            busy={busy === 'gpx'}
            onClick={() => void run('gpx', () => exportActivityFile(queries, 'gpx', data.id))}
          >
            {t('connectPage.routes.exportGpx')}
          </Button>
        ) : null}
        {fit ? (
          <Button
            size="sm"
            busy={busy === 'fit'}
            onClick={() => void run('fit', () => exportActivityFile(queries, 'fit', data.id))}
          >
            {t('connectPage.routes.exportFit')}
          </Button>
        ) : null}
        {route ? (
          <Button
            size="sm"
            onClick={() =>
              void save(
                { method: 'route.excludeActivity', params: { id: route.id, activityId: data.id } },
                {
                  previous: {
                    method: 'route.includeActivity',
                    params: { id: route.id, activityId: data.id },
                  },
                }
              )
            }
          >
            {t('connectPage.preview.exclude')}
          </Button>
        ) : null}
      </p>
      {refusal ? <Alert tone="error">{refusal}</Alert> : null}
    </>
  );
}

function StandingPreview({
  kind,
  id,
  compact,
}: {
  kind: 'route' | 'section';
  id: string;
  compact: boolean;
}) {
  const route = useRead('route.standing', kind === 'route' ? standingAsk(id) : null);
  const section = useRead('section.standing', kind === 'section' ? standingAsk(id) : null);
  const read = (kind === 'route' ? route : section) as Read<
    FfiLinkRouteStanding | FfiLinkSectionStanding
  >;
  return (
    <Frame kind={kind} id={id} compact={compact}>
      <Reading read={read} subject={PREVIEW_SUBJECT}>
        {(data) => <StandingBody kind={kind} data={data} compact={compact} />}
      </Reading>
    </Frame>
  );
}

function StandingBody({
  kind,
  data,
  compact,
}: {
  kind: 'route' | 'section';
  data: FfiLinkRouteStanding | FfiLinkSectionStanding;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const count = 'attempts' in data ? data.attempts : data.traversalCount;
  const climb = 'elevationGainM' in data ? data.elevationGainM : null;
  const newest = data.recent[0];
  const direction = data.trend.forward ?? data.trend.reverse;
  const start = direction?.trendStartSecs ?? null;
  const end = direction?.trendEndSecs ?? null;
  const change = start !== null && end !== null && start > 0 ? (start - end) / start : null;
  return (
    <>
      <h3 className="panel-title">{data.name ?? t('connectPage.preview.unnamed')}</h3>
      {data.sportType ? <p className="meta">{sportName(data.sportType)}</p> : null}
      <dl className="facts">
        <Fact label={t('connectPage.facts.distance')} value={km(data.distanceMeters)} />
        <Fact label={t('connectPage.facts.climbing')} value={whole(climb, 'm')} />
        <Fact label={t('connectPage.preview.activities')} value={String(count)} />
        <BestTime label={t('connectPage.preview.bestTime')} best={data.best.forward} />
        <BestTime label={t('connectPage.preview.bestTimeReverse')} best={data.best.reverse} />
        {start !== null && end !== null ? (
          <>
            <dt>{t('connectPage.preview.trend')}</dt>
            <dd>
              {`${elapsed(start * 1000)} → ${elapsed(end * 1000)} `}
              <Trend value={change} />
            </dd>
          </>
        ) : null}
        {compact || !newest ? null : (
          <>
            <dt>{t('connectPage.preview.lastAttempt')}</dt>
            <dd>
              <a href={`#/activity/${encodeURIComponent(newest.activityId)}`}>
                {`${isoDay(newest.date)} · ${elapsed(newest.timeSecs * 1000)}`}
              </a>
            </dd>
          </>
        )}
      </dl>
      {compact ? null : <AttemptsChart recent={data.recent} />}
      {compact ? null : <StandingActions kind={kind} data={data} />}
    </>
  );
}

/** The times of the recent attempts, oldest first, as one line; fewer than two make no line. */
function AttemptsChart({ recent }: { recent: readonly FfiLinkSectionAttempt[] }) {
  const { t } = useTranslation();
  if (recent.length < 2) return null;
  return (
    <Sparkline
      className="preview-profile"
      lines={[
        {
          values: recent.map((attempt) => attempt.timeSecs).reverse(),
          className: 'preview-profile-line',
        },
      ]}
      range="fit"
      height={PROFILE_HEIGHT}
      label={t('connectPage.preview.attemptsChart')}
    />
  );
}

function BestTime({ label, best }: { label: string; best: FfiLinkSectionBest | null }) {
  if (!best) return null;
  return <Fact label={label} value={`${elapsed(best.timeSecs * 1000)} · ${isoDay(best.date)}`} />;
}

function StandingActions({
  kind,
  data,
}: {
  kind: 'route' | 'section';
  data: FfiLinkRouteStanding | FfiLinkSectionStanding;
}) {
  const { t } = useTranslation();
  const queries = useQueries();
  const { save, refusal } = useSavedWrite([`${kind}.standing`]);
  const { busy, run } = useSingleExport();
  const [name, setName] = useState<string | null>(null);
  const pinned = useContext(OpenPinned);
  const gpx = courseListed(queries, kind, 'gpx');
  const fit = courseListed(queries, kind, 'fit');
  const rename = async () => {
    if (name === null || name.trim() === '') return;
    const taken = await save(
      { method: `${kind}.rename`, params: { id: data.id, name: name.trim() } },
      { previous: { method: `${kind}.rename`, params: { id: data.id, name: data.name ?? '' } } }
    );
    if (taken) setName(null);
  };
  return (
    <>
      <p className="actions">
        {pinned ? null : (
          <a className="open-activity" href={`#/${kind}/${encodeURIComponent(data.id)}`}>
            {kind === 'route'
              ? t('connectPage.preview.openRoute')
              : t('connectPage.preview.openSection')}
          </a>
        )}
        {gpx ? (
          <Button
            size="sm"
            busy={busy === 'gpx'}
            onClick={() =>
              void run('gpx', () => exportCourse(queries, kind, 'gpx', data.id, data.sportType))
            }
          >
            {t('connectPage.routes.exportGpx')}
          </Button>
        ) : null}
        {fit ? (
          <Button
            size="sm"
            busy={busy === 'fit'}
            onClick={() =>
              void run('fit', () => exportCourse(queries, kind, 'fit', data.id, data.sportType))
            }
          >
            {t('connectPage.routes.exportFit')}
          </Button>
        ) : null}
        {name === null ? (
          <Button size="sm" onClick={() => setName(data.name ?? '')}>
            {t('connectPage.preview.rename')}
          </Button>
        ) : null}
      </p>
      {name === null ? null : (
        <form
          className="preview-rename"
          onSubmit={(event) => {
            event.preventDefault();
            void rename();
          }}
        >
          <TextField
            label={t('connectPage.preview.renameLabel')}
            hideLabel
            value={name}
            onChange={setName}
          />
          <Button size="sm" type="submit">
            {t('connectPage.preview.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setName(null)}>
            {t('connectPage.preview.cancel')}
          </Button>
        </form>
      )}
      {refusal ? <Alert tone="error">{refusal}</Alert> : null}
    </>
  );
}
