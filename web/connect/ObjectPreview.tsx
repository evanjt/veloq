// One preview for an activity, a route and a section: the name, date, sport and key figures, a
// small track and elevation profile, the sections and route an activity matched, and the actions
// on it. The activities page, the map's selection panel and the section list all show this, so a
// thing pointed at reads the same wherever it is pointed at. `compact` is the light card a hover
// shows: the name and a few figures, with no actions.

import { createContext, useContext, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Sparkline, SPARK_HEIGHT } from './charts/Sparkline';
import { activityExportItems } from './activityExportItems';
import { courseMenu } from './pages/CourseExports';
import { useSingleExport } from './useSingleExport';
import { dayText, elapsed, km } from './format';
import { useSportName } from './names';
import { Trend } from './pages/SectionParts';
import { PREVIEW_MARK_RADIUS, sportMark, THUMB, trackShape } from './preview';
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
import { Alert, Badge, Button, ExportMenu, LinkButton, Menu, TextField, type MenuItem } from './ui';
import { useQueries, useRead, type Read } from './useRead';
import { useEdit } from './useEdit';

export type { PreviewKind } from './previewReads';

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
        {dayText(data.date)} · {sportName(data.sportType)}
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
          className="thumb preview-track"
          data-sport={sportMark(data.sportType).family}
          viewBox={`0 0 ${THUMB} ${THUMB}`}
          role="img"
          aria-label={t('connectPage.preview.track')}
        >
          <path d={shape.path} className="thumb-line" />
          <circle
            cx={shape.start[0]}
            cy={shape.start[1]}
            r={PREVIEW_MARK_RADIUS}
            className="thumb-start"
          />
          <circle
            cx={shape.end[0]}
            cy={shape.end[1]}
            r={PREVIEW_MARK_RADIUS}
            className="thumb-end"
          />
        </svg>
      ) : null}
      {data.profile.length >= 2 ? (
        <Sparkline
          className="preview-profile"
          lines={[{ values: data.profile, className: 'preview-profile-line' }]}
          range="fit"
          height={SPARK_HEIGHT.profile}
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

/**
 * The action row of every preview: Open as the one primary link, the Export menu, then a More menu
 * for the edits that change what is stored.
 */
function PreviewActions({
  openHref,
  openLabel,
  exportItems,
  exportBusy,
  moreItems,
}: {
  openHref: string;
  openLabel: string;
  exportItems: readonly MenuItem[];
  exportBusy: boolean;
  moreItems: readonly MenuItem[];
}) {
  const { t } = useTranslation();
  const pinned = useContext(OpenPinned);
  return (
    <p className="actions">
      {pinned ? null : (
        <LinkButton variant="primary" size="sm" href={openHref}>
          {openLabel}
        </LinkButton>
      )}
      <ExportMenu label={t('connectPage.exportMenu.label')} busy={exportBusy} items={exportItems} />
      {moreItems.length === 0 ? null : (
        <Menu
          label={t('connectPage.preview.moreActions')}
          trigger={t('connectPage.preview.moreActions')}
          items={moreItems}
          size="sm"
        />
      )}
    </p>
  );
}

function ActivityActions({ data }: { data: FfiLinkActivityPreview }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const editor = useEdit();
  const { busy, run } = useSingleExport();
  const route = data.route;
  const routeName = route?.name ?? t('connectPage.preview.unnamed');
  const moreItems: MenuItem[] = route
    ? [
        {
          id: 'route-pass',
          ...(editor.blocked ? { disabled: true, hint: t(editor.blocked) } : {}),
          label: route.excluded
            ? t('connectPage.preview.includeIn', { name: routeName })
            : t('connectPage.preview.excludeFrom', { name: routeName }),
          onSelect: () =>
            void editor.run({
              kind: 'routePass',
              id: route.id,
              activityId: data.id,
              excluded: !route.excluded,
            }),
        },
      ]
    : [];
  return (
    <>
      <PreviewActions
        openHref={`#/activity/${encodeURIComponent(data.id)}`}
        openLabel={t('connectPage.library.open')}
        exportItems={activityExportItems({ t, queries, id: data.id, facts: data, run })}
        exportBusy={busy !== null}
        moreItems={moreItems}
      />
      {editor.refusal ? <Alert tone="error">{editor.refusal}</Alert> : null}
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
                {`${dayText(newest.date)} · ${elapsed(newest.timeSecs * 1000)}`}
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
      height={SPARK_HEIGHT.profile}
      label={t('connectPage.preview.attemptsChart')}
    />
  );
}

function BestTime({ label, best }: { label: string; best: FfiLinkSectionBest | null }) {
  if (!best) return null;
  return <Fact label={label} value={`${elapsed(best.timeSecs * 1000)} · ${dayText(best.date)}`} />;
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
  const editor = useEdit();
  const { busy, run } = useSingleExport();
  const [name, setName] = useState<string | null>(null);
  const exports = courseMenu(t, queries, kind, data.id, data.sportType, run);
  const rename = async () => {
    if (name === null || name.trim() === '') return;
    const renamed = await editor.run({
      kind: kind === 'route' ? 'renameRoute' : 'renameSection',
      id: data.id,
      name: name.trim(),
      was: data.name ?? '',
    });
    if (renamed) setName(null);
  };
  const moreItems: MenuItem[] = [
    {
      id: 'rename',
      ...(editor.blocked ? { disabled: true, hint: t(editor.blocked) } : {}),
      label: t('connectPage.preview.rename'),
      onSelect: () => setName(data.name ?? ''),
    },
  ];
  return (
    <>
      <PreviewActions
        openHref={`#/${kind}/${encodeURIComponent(data.id)}`}
        openLabel={
          kind === 'route'
            ? t('connectPage.preview.openRoute')
            : t('connectPage.preview.openSection')
        }
        exportItems={exports.items}
        exportBusy={busy !== null}
        moreItems={name === null ? moreItems : []}
      />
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
          <Button
            size="sm"
            type="submit"
            disabledReason={editor.blocked ? t(editor.blocked) : undefined}
          >
            {t('connectPage.preview.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setName(null)}>
            {t('connectPage.preview.cancel')}
          </Button>
        </form>
      )}
      {editor.refusal ? <Alert tone="error">{editor.refusal}</Alert> : null}
    </>
  );
}
