import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, Platform, type ViewInstance } from 'react-native';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import Constants from 'expo-constants';
import {
  Button,
  CollapsibleSection,
  Divider,
  PressTarget,
  ScreenScrollView,
  Stack,
} from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { shareText } from '@/features/settings/light';
import { SettingsCard } from './SettingsCard';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { colors, darkColors, layout, spacing, themePalette, typography, stroke } from '@/theme';
import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { SCHEME_LABEL_KEY, sourceFor } from '@/shared/app/source';
import { useTranslation } from 'react-i18next';
import {
  readBasemapTileCounts,
  readSnapshotQueueReport,
  resetBasemapTileCounts,
} from '@/features/maps';
import { getFFIMetricsSummary, clearFFIMetrics } from '@/shared/debug/renderTimer';
import { freshLoginTimeline } from '@/shared/debug/freshLoginTimeline';
import { hermesStats } from '@/shared/debug/hermesStats';
import {
  useSupportStore,
  daysSince,
  FIRST_SHOW_USE_DAYS,
  type DaysOfUse,
} from '@/shared/app/SupportStore';
import {
  OFFER_PREVIEWS,
  OfferPreview,
  overrideDaysOfUse,
  overrideSessionAsk,
  setBackfillCapLifted,
  downloadEveryOriginalNow,
  useDaysOfUse,
  type PreviewableOffer,
} from '@/features/settings';
import { formatEpochDayUtc } from '@/shared/format/format';
import { readTaskRuns, clearTaskRuns, type TaskRunEntry } from '@/features/insights';
import { SyncDebugSection } from '@/features/routes';
import { readSensorLinkReport } from '@/features/sensors';
import {
  type FfiDashboardData,
  type FfiGarminCheck,
  type FfiRequestBudget,
  type PersistentEngineStats,
} from 'veloqrs';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import {
  attemptEngineRead,
  engineErrorText,
  type EngineReadResult,
} from '@/shared/native/engineError';
import { ABSENT } from '@/shared/format/absent';
import { changeLanguage, i18n, PSEUDO_LOCALE, showPseudoLocale } from '@/i18n';
import { resolveLanguageToLocale, useLanguageStore } from '@/shared/app/LanguageStore';
import { FitText } from '@/shared/ui/FitText';

function getEngine() {
  try {
    const mod = require('veloqrs');
    return mod.EngineClient?.getInstance() ?? null;
  } catch {
    // empty-on-error: a build without the native module has no engine to show.
    return null;
  }
}

function getMemoryStats(): { heapMB: string; allocMB: string; gcCount: number } | null {
  const stats = hermesStats();
  if (!stats) return null;
  return {
    heapMB: ((stats['js_heapSize'] ?? 0) / 1024 / 1024).toFixed(1),
    allocMB: ((stats['js_totalAllocatedBytes'] ?? 0) / 1024 / 1024).toFixed(1),
    gcCount: stats['js_numGCs'] ?? 0,
  };
}

function formatRunTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString(); // true-instant: a recorded run's clock time
}

/** One Garmin check as a line: what started it, what it sent, what Garmin answered and what it posted. */
function garminCheckLine(check: FfiGarminCheck): string {
  const parts = [`${check.trigger}`, `${check.requests} requests`];
  if (check.token) parts.push(`token ${check.token}`);
  if (check.detail) parts.push(check.detail);
  if (check.holdUntil != null) parts.push(`held until ${formatRunTime(check.holdUntil)}`);
  parts.push(`${check.ridesListed} listed, ${check.ridesNew} new, ${check.ridesPosted} posted`);
  if (check.fastestPostSecs != null && check.slowestPostSecs != null) {
    parts.push(`posted ${check.fastestPostSecs}s to ${check.slowestPostSecs}s after the ride`);
  }
  return parts.join(' · ');
}

function formatDate(ts: number | null | undefined): string {
  if (ts == null) return ABSENT;
  return formatEpochDayUtc(Number(ts));
}

interface CollapsibleSectionProps {
  title: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  isDark?: boolean;
  defaultOpen?: boolean;
  testID?: string | undefined;
  children: React.ReactNode;
}

function DebugSection({
  title,
  icon,
  defaultOpen = true,
  testID,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <SettingsCard>
      <CollapsibleSection
        title={title}
        icon={icon}
        expanded={open}
        onToggle={setOpen}
        {...(testID === undefined ? {} : { testID })}
      >
        <View style={styles.sectionContent}>{children}</View>
      </CollapsibleSection>
    </SettingsCard>
  );
}

interface StatRowProps {
  label: string;
  value: string;
  isDark: boolean;
}

function StatRow({ label, value, isDark }: StatRowProps) {
  return (
    <View style={styles.statRow}>
      <Txt role="code" tone="secondary">
        {label}
      </Txt>
      <Txt style={[styles.statValue, isDark && styles.textLight]}>{value}</Txt>
    </View>
  );
}

function getAvgColor(avgMs: number): string {
  if (avgMs > 100) return colors.errorText;
  if (avgMs > 50) return colors.warningText;
  return colors.successText;
}

function daysAgoLocal(days: number): string {
  const d = addLocalDays(new Date(), -days);
  return formatLocalDate(d);
}

function SupportCardDebug({ isDark }: { isDark: boolean }) {
  const lastActionDate = useSupportStore((s) => s.lastActionDate);
  const permanentlyDismissed = useSupportStore((s) => s.permanentlyDismissed);
  const isLegacyPurchaser = useSupportStore((s) => s.isLegacyPurchaser);
  const { firstUseDate, useDays } = useDaysOfUse();
  const supportOverride = useSupportStore((s) => s._debugOverride);
  const debugOverride = (support: Parameters<typeof supportOverride>[0], usage: DaysOfUse) => {
    supportOverride(support);
    overrideDaysOfUse(usage);
    // A card made due takes the session's ask at once, which another card or the
    // quiet period would otherwise keep from it until a later session.
    if (useSupportStore.getState().shouldShow(usage)) overrideSessionAsk('support');
  };

  const daysUntilShow =
    lastActionDate != null ? Math.max(0, Math.ceil(30 - daysSince(lastActionDate))) : 0;

  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  const presets = [
    { label: '0d ago', days: 0 },
    { label: '29d ago', days: 29 },
    { label: '31d ago', days: 31 },
  ];

  return (
    <DebugSection
      title="Support Card"
      icon="heart-outline"
      isDark={isDark}
      defaultOpen={false}
      testID="debug-section-support-card"
    >
      <StatRow label="Last shown" value={lastActionDate ?? 'never'} isDark={isDark} />
      <StatRow label="Days until next" value={String(daysUntilShow)} isDark={isDark} />
      <StatRow label="First use" value={firstUseDate ?? 'never'} isDark={isDark} />
      <StatRow label="Days of use" value={String(useDays)} isDark={isDark} />
      <StatRow label="Dismissed" value={permanentlyDismissed ? 'Yes' : 'No'} isDark={isDark} />
      <StatRow label="Legacy purchaser" value={isLegacyPurchaser ? 'Yes' : 'No'} isDark={isDark} />

      <Txt
        style={[
          {
            ...typography.caption,
            marginTop: spacing.sm,
            marginBottom: spacing.xs,
          },
          { color: mutedColor },
        ]}
      >
        Set last shown:
      </Txt>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {presets.map((p) => (
          <Button
            key={p.days}
            testID={`debug-support-preset-${p.days}d`}
            label={p.label}
            onPress={() =>
              debugOverride(
                {
                  lastActionDate: daysAgoLocal(p.days),
                  permanentlyDismissed: false,
                  dismissCount: 0,
                },
                { firstUseDate: daysAgoLocal(p.days), useDays: FIRST_SHOW_USE_DAYS }
              )
            }
            variant="ghost"
            size="sm"
          />
        ))}
      </View>

      <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
        <Button
          label="Clear dismissed"
          onPress={() =>
            debugOverride(
              { lastActionDate: daysAgoLocal(31), permanentlyDismissed: false },
              { firstUseDate: daysAgoLocal(31), useDays: FIRST_SHOW_USE_DAYS }
            )
          }
          variant="ghost"
          size="sm"
        />
        <Button
          testID="debug-support-legacy-toggle"
          label={`${isLegacyPurchaser ? 'Unset' : 'Set'} legacy`}
          onPress={() => supportOverride({ isLegacyPurchaser: !isLegacyPurchaser })}
          variant="ghost"
          size="sm"
        />
      </View>
    </DebugSection>
  );
}

/** Draws one feed offer card at a time from stand-in content, which demo has no state for. */
function OfferPreviewDebug({ isDark }: { isDark: boolean }) {
  const [shown, setShown] = useState<PreviewableOffer | null>(null);
  const asks = Object.keys(OFFER_PREVIEWS) as PreviewableOffer[];

  return (
    <DebugSection
      title="Offer cards"
      icon="card-text-outline"
      isDark={isDark}
      defaultOpen={false}
      testID="debug-section-offer-cards"
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {asks.map((ask) => (
          <Button
            key={ask}
            testID={`debug-offer-preview-${ask}`}
            label={ask}
            onPress={() => setShown(shown === ask ? null : ask)}
            variant="ghost"
            size="sm"
          />
        ))}
      </View>
      {shown ? (
        <View style={{ marginTop: spacing.md }}>
          <OfferPreview ask={shown} />
        </View>
      ) : null}
    </DebugSection>
  );
}

/**
 * Switches the app to the pseudo-locale and back, so text expansion and strings
 * that never went through `t()` show on every screen. Development builds only.
 */
function PseudoLocaleDebug({ isDark }: { isDark: boolean }) {
  const savedLanguage = useLanguageStore((s) => s.language);
  const [showing, setShowing] = useState(i18n.language === PSEUDO_LOCALE);

  const toggle = useCallback(async () => {
    if (showing) {
      await changeLanguage(resolveLanguageToLocale(savedLanguage));
      setShowing(false);
    } else {
      await showPseudoLocale();
      setShowing(true);
    }
  }, [showing, savedLanguage]);

  return (
    <DebugSection
      title="Pseudo-locale"
      icon="translate"
      isDark={isDark}
      defaultOpen={false}
      testID="debug-section-pseudo-locale"
    >
      <StatRow label="Showing" value={showing ? PSEUDO_LOCALE : 'No'} isDark={isDark} />
      <Button
        testID="debug-pseudo-locale-toggle"
        label={showing ? 'Back to saved language' : 'Show pseudo-locale'}
        onPress={toggle}
        variant="ghost"
        size="sm"
        style={styles.actionButton}
      />
    </DebugSection>
  );
}

/** The dashboard's own engine read, taken once per refresh by the screen. */
type PushRun = FfiDashboardData['pushRuns'][number];

type DashboardRead = EngineReadResult<FfiDashboardData | undefined>;

/** How long each phase of a push run took, leaving out the phases it never reached. */
function pushRunPhases(run: PushRun): string | null {
  const phases: [string, number | undefined][] = [
    ['fetch', run.fetchMs],
    ['index', run.indexMs],
    ['regroup', run.regroupMs],
    ['sections', run.sectionsMs],
    ['ladder', run.ladderMs],
  ];
  const reached = phases.flatMap(([name, ms]) =>
    ms == null ? [] : [`${name} ${Math.round(ms)} ms`]
  );
  return reached.length > 0 ? reached.join(' · ') : null;
}

/** The entry a push run posted and the claim it made, as the engine recorded them. */
function PushRunEntry({ run, color }: { run: PushRun; color: string }) {
  const { claim } = run;
  const lines = [
    run.postedTitle != null ? `posted: ${run.postedTitle} / ${run.postedBody ?? ''}` : null,
    claim ? `rung: ${claim.rung}` : null,
    claim ? `path: ${claim.path}, ${claim.placement}` : null,
    claim?.sportType ? `sport: ${claim.sportType}` : null,
    claim?.settled != null ? `route settled: ${claim.settled ? 'yes' : 'no'}` : null,
    claim?.sentence ? `sentence: ${claim.sentence}` : null,
    claim ? `facts: ${claim.facts}` : null,
  ].filter((line): line is string => line != null);
  return (
    <View testID={`debug-push-run-entry-${run.activityId}`}>
      {lines.map((line) => (
        <Txt key={line} style={[styles.taskRunDetail, { color }]}>
          {line}
        </Txt>
      ))}
    </View>
  );
}

function BackgroundNotificationsDebug({
  isDark,
  refreshKey,
  dashboard,
}: {
  isDark: boolean;
  refreshKey: number;
  dashboard: DashboardRead;
}) {
  const [runs, setRuns] = useState<TaskRunEntry[]>([]);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;

  // The native worker's own runs. It has no JavaScript in its process, so it
  // writes them to the engine and nothing of it reaches the ring above.
  const pushRuns = (dashboard.ok ? dashboard.value?.pushRuns : undefined) ?? [];
  const garminChecks = (dashboard.ok ? dashboard.value?.garminChecks : undefined) ?? [];

  useEffect(() => {
    let cancelled = false;
    readTaskRuns().then((entries) => {
      if (!cancelled) setRuns(entries.slice().reverse());
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const handleClear = useCallback(() => {
    clearTaskRuns().then(() => setRuns([]));
  }, []);

  return (
    <DebugSection
      title="Background Notifications"
      icon="bell-badge-outline"
      isDark={isDark}
      defaultOpen={false}
      testID="debug-section-background-notifications"
    >
      <View style={[styles.tableHeader, { borderBottomColor: themePalette(isDark).border }]}>
        <Txt style={[styles.tableHeaderText, { color: mutedColor }]}>Native push worker</Txt>
      </View>
      {!dashboard.ok ? (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>
          {`Could not read native push runs: ${engineErrorText(dashboard.error)}`}
        </Txt>
      ) : pushRuns.length > 0 ? (
        pushRuns.map((run) => {
          const key = `${run.ts}-${run.activityId}-${run.outcome}`;
          const hasEntry = run.postedTitle != null || run.claim != null;
          const expanded = hasEntry && openRun === key;
          const phases = pushRunPhases(run);
          return (
            <React.Fragment key={key}>
              <PressTarget
                testID={`debug-push-run-${run.activityId}`}
                accessibilityRole={hasEntry ? 'button' : undefined}
                accessibilityState={hasEntry ? { expanded } : undefined}
                disabled={!hasEntry}
                onPress={() => setOpenRun(expanded ? null : key)}
                style={styles.taskRunRow}
              >
                <View style={styles.taskRunHeader}>
                  <Txt style={[styles.statValue, { color: textColor }]}>{run.outcome}</Txt>
                  <Txt role="code" tone="secondary">
                    {formatRunTime(run.ts)}
                  </Txt>
                </View>
                <Txt style={[styles.taskRunDetail, { color: mutedColor }]} numberOfLines={2}>
                  {[run.activityId, run.detail].filter(Boolean).join(' · ')}
                </Txt>
                {phases ? (
                  <Txt style={[styles.taskRunDetail, { color: mutedColor }]}>{phases}</Txt>
                ) : null}
                {expanded ? <PushRunEntry run={run} color={mutedColor} /> : null}
              </PressTarget>
              <Divider />
            </React.Fragment>
          );
        })
      ) : (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>
          No native push runs recorded yet.
        </Txt>
      )}

      <View
        style={[
          styles.tableHeader,
          styles.taskRunGroup,
          { borderBottomColor: themePalette(isDark).border },
        ]}
      >
        <Txt style={[styles.tableHeaderText, { color: mutedColor }]}>Garmin check</Txt>
      </View>
      {garminChecks.length > 0 ? (
        garminChecks.map((check) => (
          <React.Fragment key={`${check.ts}-${check.outcome}-${check.trigger}`}>
            <View style={styles.taskRunRow}>
              <View style={styles.taskRunHeader}>
                <Txt style={[styles.statValue, { color: textColor }]}>{check.outcome}</Txt>
                <Txt role="code" tone="secondary">
                  {formatRunTime(check.ts)}
                </Txt>
              </View>
              <Txt style={[styles.taskRunDetail, { color: mutedColor }]} numberOfLines={3}>
                {garminCheckLine(check)}
              </Txt>
            </View>
            <Divider />
          </React.Fragment>
        ))
      ) : (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>No Garmin checks recorded yet.</Txt>
      )}

      <View
        style={[
          styles.tableHeader,
          styles.taskRunGroup,
          { borderBottomColor: themePalette(isDark).border },
        ]}
      >
        <Txt style={[styles.tableHeaderText, { color: mutedColor }]}>JavaScript task</Txt>
      </View>
      {runs.length > 0 ? (
        <>
          {runs.map((run, idx) => (
            <React.Fragment key={`${run.ts}-${idx}`}>
              <View style={styles.taskRunRow}>
                <View style={styles.taskRunHeader}>
                  <Txt style={[styles.statValue, { color: textColor }]}>{run.stage}</Txt>
                  <Txt role="code" tone="secondary">
                    {new Date(run.ts).toLocaleTimeString()}
                  </Txt>
                </View>
                <Txt style={[styles.taskRunDetail, { color: mutedColor }]} numberOfLines={2}>
                  {[run.eventType, run.activityId, run.sourceShape, run.detail]
                    .filter(Boolean)
                    .join(' · ') || ABSENT}
                </Txt>
              </View>
              <Divider />
            </React.Fragment>
          ))}
          <Button
            label="Clear Log"
            onPress={handleClear}
            variant="ghost"
            size="sm"
            style={styles.actionButton}
            icon={{ chrome: 'delete' }}
          />
        </>
      ) : (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>
          No background task runs recorded yet.
        </Txt>
      )}
    </DebugSection>
  );
}

/** What the engine reports of the sign-in and the lifted cap, beside the budget it always carried. */
type BudgetWithCap = FfiRequestBudget & {
  signedInWith?: string | undefined;
  backfillCapLifted?: boolean | undefined;
};

const CAP_WARNING =
  "This takes the backfill past its daily share, up to your key's own limit (5,000 requests a day). A refusal from intervals.icu then holds this install. This may affect other users of Veloq using the API; do not use it unless you are aware of the API consequences.";

function RequestBudgetDebug({
  isDark,
  dashboard,
  onChanged,
}: {
  isDark: boolean;
  dashboard: DashboardRead;
  onChanged: () => void;
}) {
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const [capError, setCapError] = useState<string | null>(null);
  const budget: BudgetWithCap | undefined = dashboard.ok
    ? dashboard.value?.requestBudget
    : undefined;
  const lifted = budget?.backfillCapLifted === true;
  const toggleCap = (next: boolean) => {
    try {
      setBackfillCapLifted(next);
      setCapError(null);
    } catch (error) {
      setCapError(engineErrorText(error));
    }
    onChanged();
  };
  const downloadAll = () => {
    try {
      downloadEveryOriginalNow();
      setCapError(null);
    } catch (error) {
      setCapError(engineErrorText(error));
    }
    onChanged();
  };
  const instant = (seconds: number) => new Date(seconds * 1000).toLocaleString(); // true-instant: a recorded moment shown in the device's clock
  const share = (used: number, allowance: number | undefined) =>
    allowance == null ? String(used) : `${used} / ${allowance}`;
  const { t } = useTranslation();
  const authMethod = useAuthStore((state) => state.authMethod);
  const isDemoMode = useAuthStore((state) => state.isDemoMode);
  const scheme = sourceFor({ authMethod, isDemoMode })?.scheme;
  const pairSeen = (seen: FfiRequestBudget) =>
    seen.pairResponses === 0 || seen.lastPairAt == null
      ? 'never'
      : `${seen.pairResponses} responses, last ${seen.lastRemainingFifteenMinutes ?? ABSENT} / ${seen.lastRemainingDaily ?? ABSENT} at ${instant(seen.lastPairAt)}`;

  return (
    <DebugSection
      title="Request budget"
      icon="gauge"
      isDark={isDark}
      defaultOpen={false}
      testID="debug-section-request-budget"
    >
      {!dashboard.ok ? (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>
          {`Could not read the request budget: ${engineErrorText(dashboard.error)}`}
        </Txt>
      ) : budget ? (
        <>
          <StatRow
            label="Sign-in"
            value={scheme ? t(SCHEME_LABEL_KEY[scheme]) : ABSENT}
            isDark={isDark}
          />
          <StatRow label="Budget pair seen" value={pairSeen(budget)} isDark={isDark} />
          {scheme === 'apiKey' && (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              The API key path sends no budget pair, so the budget hold does not apply.
            </Txt>
          )}
          <StatRow
            label="Cooldown until"
            value={budget.cooldownUntil == null ? 'none' : instant(budget.cooldownUntil)}
            isDark={isDark}
          />
          <StatRow
            label="Pool hold until"
            value={budget.poolHoldUntil == null ? 'none' : instant(budget.poolHoldUntil)}
            isDark={isDark}
          />
          {budget.poolRemainingDaily == null || budget.poolRemainingFifteenMinutes == null ? (
            <StatRow label="Pool remaining" value="none seen this process" isDark={isDark} />
          ) : (
            <>
              <StatRow
                label="Pool remaining, today"
                value={share(budget.poolRemainingDaily, budget.poolLimitDaily)}
                isDark={isDark}
              />
              <StatRow
                label="Pool remaining, 15 min"
                value={share(budget.poolRemainingFifteenMinutes, budget.poolLimitFifteenMinutes)}
                isDark={isDark}
              />
              {budget.poolSeenAt != null && (
                <StatRow label="Pool read at" value={instant(budget.poolSeenAt)} isDark={isDark} />
              )}
            </>
          )}
          <StatRow label="Daily reset" value={instant(budget.nextReset)} isDark={isDark} />
          {budget.backfillPerFifteenMinutes != null && (
            <StatRow
              label="Backfill, 15 min"
              value={share(budget.backfillLastFifteenMinutes, budget.backfillPerFifteenMinutes)}
              isDark={isDark}
            />
          )}
          <StatRow
            label="Backfill, today"
            value={
              lifted
                ? `${budget.backfillToday} / no cap (lifted)`
                : share(budget.backfillToday, budget.backfillPerDay)
            }
            isDark={isDark}
          />
          <StatRow
            label="Sync, 15 min"
            value={share(budget.syncLastFifteenMinutes, budget.syncPerFifteenMinutes)}
            isDark={isDark}
          />
          <StatRow label="Sync, today" value={String(budget.syncToday)} isDark={isDark} />
          <StatRow label="User, today" value={String(budget.userToday)} isDark={isDark} />
          {budget.signedInWith != null && (
            <StatRow
              label="Signed in with"
              value={budget.signedInWith === 'apiKey' ? 'personal key' : 'OAuth'}
              isDark={isDark}
            />
          )}
          {budget.signedInWith === 'apiKey' && (
            <>
              <SwitchRow
                title="Lift the daily backfill cap"
                value={lifted}
                onValueChange={toggleCap}
                testID="debug-backfill-cap-switch"
              />
              <Txt style={[styles.emptyText, { color: mutedColor }]}>{CAP_WARNING}</Txt>
              {lifted ? (
                <Button
                  testID="debug-download-every-original"
                  label="Download every original now"
                  onPress={downloadAll}
                />
              ) : null}
              {capError != null && (
                <Txt
                  style={[styles.emptyText, { color: mutedColor }]}
                  testID="debug-backfill-cap-error"
                >
                  {`Could not change the backfill cap: ${capError}`}
                </Txt>
              )}
            </>
          )}
          <Txt style={[styles.emptyText, { color: mutedColor }]}>
            Sign-in calls through the OAuth proxy spend the same shared limits and are not counted
            here.
          </Txt>
        </>
      ) : (
        <Txt style={[styles.emptyText, { color: mutedColor }]}>
          No request budget is kept in this build.
        </Txt>
      )}
    </DebugSection>
  );
}

function DebugScreenContent() {
  const { isDark } = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
    setTimeout(() => setRefreshing(false), 200);
  }, []);

  // Engine stats, re-read on pull to refresh and on nothing else.
  const statsRead = useMemo(
    () => attemptEngineRead((): PersistentEngineStats | undefined => getEngine()?.getStats()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh reads engine stats on demand.
    [refreshKey]
  );
  const stats = statsRead.value;

  // The worker's push runs and the request budget, read with the engine stats.
  const dashboard = useMemo(
    () => attemptEngineRead((): FfiDashboardData | undefined => getEngine()?.dashboardData()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh reads the dashboard on demand.
    [refreshKey]
  );

  // The Rust to JavaScript event seam, re-read with the engine stats.
  const events = useMemo(
    () => getEngine()?.engineEventDiagnostics() ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh reads event diagnostics on demand.
    [refreshKey]
  );
  const eventChannels = events
    ? [
        ...new Set([
          ...Object.keys(events.received),
          ...Object.keys(events.delivered),
          ...Object.keys(events.listeners),
        ]),
      ].sort()
    : [];

  // FFI metrics
  const ffiSummary = getFFIMetricsSummary();
  const queueReport = readSnapshotQueueReport();
  const sensorLinkReport = readSensorLinkReport();
  const ffiMethods = Object.entries(ffiSummary).sort(([, a], [, b]) => b.totalMs - a.totalMs);

  const timelineRuns = freshLoginTimeline.runs();

  // Tile store counters
  const tileCounts = readBasemapTileCounts();

  // Memory
  const mem = getMemoryStats();

  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  const handleClearMetrics = useCallback(() => {
    clearFFIMetrics();
    freshLoginTimeline.clear();
    resetBasemapTileCounts();
    setRefreshKey((k) => k + 1);
  }, []);

  const snapshotAnchor = useRef<ViewInstance>(null);
  // Not memoised: ffiSummary and mem are read fresh every render, so any
  // dependency list here is new on every render anyway.
  const handleShareSnapshot = async () => {
    const snapshot = {
      timestamp: new Date().toISOString(),
      app: {
        version: Constants.expoConfig?.version ?? 'unknown',
        platform: Platform.OS,
        buildType: __DEV__ ? 'development' : 'production',
      },
      engineStats: stats ?? null,
      engineEvents: events,
      ffiMetrics: ffiSummary,
      syncTimeline: timelineRuns,
      tileCounts,
      memory: mem,
    };
    await shareText({ message: JSON.stringify(snapshot, null, 2) }, { anchor: snapshotAnchor });
  };

  return (
    <Stack fill testID="debug-screen">
      <ScreenScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.md }]}
        refreshControl={<ScreenRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Engine Stats */}
        <DebugSection title="Engine Stats" icon="database" isDark={isDark}>
          {stats ? (
            <>
              <StatRow label="Activities" value={String(stats.activityCount)} isDark={isDark} />
              <StatRow label="GPS Tracks" value={String(stats.gpsTrackCount)} isDark={isDark} />
              <StatRow label="Groups" value={String(stats.groupCount)} isDark={isDark} />
              <StatRow label="Sections" value={String(stats.sectionCount)} isDark={isDark} />
              <StatRow
                label="Signature Cache"
                value={`${stats.signatureCacheSize}/200`}
                isDark={isDark}
              />
              <StatRow
                label="SQLite Heap"
                value={`${(stats.sqliteHeapBytes / 1024 / 1024).toFixed(1)} MB`}
                isDark={isDark}
              />
              <StatRow
                label="Satellite Cache"
                value={`${(stats.satelliteCacheBytes / 1024 / 1024).toFixed(1)}/32 MB`}
                isDark={isDark}
              />
              <StatRow
                label="Groups Dirty"
                value={stats.groupsDirty ? 'Yes' : 'No'}
                isDark={isDark}
              />
              <StatRow
                label="Sections Dirty"
                value={stats.sectionsDirty ? 'Yes' : 'No'}
                isDark={isDark}
              />
              <StatRow
                label="Date Range"
                value={`${formatDate(stats.oldestDate ?? null)} - ${formatDate(stats.newestDate ?? null)}`}
                isDark={isDark}
              />
            </>
          ) : !statsRead.ok ? (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              {`Could not read engine stats: ${engineErrorText(statsRead.error)}`}
            </Txt>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>Engine not initialised</Txt>
          )}
        </DebugSection>

        {/* Sync alignment and the re-sync tools */}
        <SyncDebugSection />

        {/* Engine events: what Rust announced, what JavaScript heard */}
        <DebugSection
          title="Engine Events"
          icon="bell-ring-outline"
          isDark={isDark}
          testID="debug-section-engine-events"
        >
          {events ? (
            <>
              <StatRow label="Events live" value={events.live ? 'Yes' : 'No'} isDark={isDark} />
              <StatRow
                label="Binding init"
                value={events.bindingInitError ?? 'OK'}
                isDark={isDark}
              />
              <StatRow label="Observer" value={events.observerError ?? 'OK'} isDark={isDark} />
              {eventChannels.length === 0 ? (
                <Txt style={[styles.emptyText, { color: mutedColor }]}>
                  No announcement has reached JavaScript this process.
                </Txt>
              ) : (
                eventChannels.map((channel) => (
                  <StatRow
                    key={channel}
                    label={channel}
                    value={`${events.received[channel] ?? 0} in, ${events.delivered[channel] ?? 0} out, ${events.listeners[channel] ?? 0} listening`}
                    isDark={isDark}
                  />
                ))
              )}
            </>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>Engine not initialised</Txt>
          )}
        </DebugSection>

        {/* FFI Performance */}
        <DebugSection title="FFI Performance" icon="speedometer" isDark={isDark}>
          {ffiMethods.length > 0 ? (
            <>
              {/* Header */}
              <View
                style={[styles.tableHeader, { borderBottomColor: themePalette(isDark).border }]}
              >
                <Txt style={[styles.tableHeaderText, styles.methodCol, { color: mutedColor }]}>
                  Method
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Calls
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Avg
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Max
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  p95
                </Txt>
              </View>
              {ffiMethods.map(([name, m]) => (
                <View key={name} style={styles.tableRow}>
                  <FitText style={[styles.tableCell, styles.methodCol, { color: textColor }]}>
                    {name}
                  </FitText>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {m.calls}
                  </Txt>
                  <Txt style={[styles.tableCell, styles.numCol, { color: getAvgColor(m.avgMs) }]}>
                    {m.avgMs.toFixed(0)}
                  </Txt>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {m.maxMs.toFixed(0)}
                  </Txt>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {m.p95Ms.toFixed(1)}
                  </Txt>
                </View>
              ))}
              <Button
                label="Clear Metrics"
                onPress={handleClearMetrics}
                variant="ghost"
                size="sm"
                style={styles.actionButton}
                icon={{ chrome: 'delete' }}
              />
            </>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              No FFI metrics recorded yet. Use the app with debug mode enabled.
            </Txt>
          )}
        </DebugSection>

        <RequestBudgetDebug isDark={isDark} dashboard={dashboard} onChanged={onRefresh} />

        {/* Preview queue trace: the last events the render pool recorded */}
        <DebugSection
          title="Preview queue"
          icon="map-clock-outline"
          isDark={isDark}
          testID="debug-section-preview-queue"
        >
          {queueReport ? (
            <Txt
              selectable
              style={[styles.tableCell, { color: textColor }]}
              testID="debug-preview-queue-report"
            >
              {queueReport}
            </Txt>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              No preview pool has run this process.
            </Txt>
          )}
        </DebugSection>

        {/* Sensor link trace: each link's connect, monitors, samples and teardown */}
        <DebugSection
          title="Sensor links"
          icon="bluetooth-connect"
          isDark={isDark}
          testID="debug-section-sensor-links"
        >
          {sensorLinkReport ? (
            <Txt
              selectable
              style={[styles.tableCell, { color: textColor }]}
              testID="debug-sensor-links-report"
            >
              {sensorLinkReport}
            </Txt>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              No sensor has connected this process.
            </Txt>
          )}
        </DebugSection>

        {/* Sync timeline */}
        <DebugSection title="Sync timeline" icon="timeline-clock-outline" isDark={isDark}>
          {timelineRuns.length > 0 ? (
            timelineRuns.map((run, i) => (
              <View key={`${run.startedAtMs}-${i}`} testID={`sync-timeline-run-${i}`}>
                <Txt style={[styles.tableCell, { color: textColor }]}>
                  {`${run.outcome} ${run.totalMs ?? '-'} ms, build ${run.build ?? 'unstamped'}, ${run.clock} time`}
                </Txt>
                <Txt style={[styles.tableCell, { color: mutedColor }]}>
                  {Object.entries(run.milestones)
                    .map(([name, ms]) => `${name} ${ms === null ? 'unobserved' : `${ms} ms`}`)
                    .join(', ')}
                </Txt>
                <Txt style={[styles.tableCell, { color: mutedColor }]}>
                  {run.openedTrack === null
                    ? 'opened track unobserved'
                    : `opened track +${run.openedTrack.openedAtMs} ms, waited ${run.openedTrack.waitMs === null ? 'unobserved' : `${run.openedTrack.waitMs} ms`}`}
                </Txt>
                {run.steps.map((s) => (
                  <Txt
                    key={`${s.step}-${s.startMs}`}
                    style={[styles.tableCell, { color: mutedColor }]}
                  >
                    {`${s.step} +${s.startMs} ms, ${s.durationMs === null ? 'open' : `${s.durationMs} ms`}`}
                  </Txt>
                ))}
              </View>
            ))
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>No sync observed yet.</Txt>
          )}
        </DebugSection>

        {/* Tile store */}
        <DebugSection title="Map tiles" icon="map-outline" isDark={isDark}>
          {tileCounts.length > 0 ? (
            <>
              <View
                style={[styles.tableHeader, { borderBottomColor: themePalette(isDark).border }]}
              >
                <Txt style={[styles.tableHeaderText, styles.methodCol, { color: mutedColor }]}>
                  Source
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Hits
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Misses
                </Txt>
                <Txt style={[styles.tableHeaderText, styles.numCol, { color: mutedColor }]}>
                  Fetches
                </Txt>
              </View>
              {tileCounts.map((row) => (
                <View key={row.source} style={styles.tableRow}>
                  <FitText style={[styles.tableCell, styles.methodCol, { color: textColor }]}>
                    {row.source}
                  </FitText>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {row.hits}
                  </Txt>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {row.misses}
                  </Txt>
                  <Txt style={[styles.tableCell, styles.numCol, { color: textColor }]}>
                    {row.fetches}
                  </Txt>
                </View>
              ))}
            </>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              No tiles requested since start or the last reset.
            </Txt>
          )}
        </DebugSection>

        {/* Memory */}
        <DebugSection title="Memory" icon="memory" isDark={isDark}>
          {mem ? (
            <>
              <StatRow label="JS Heap" value={`${mem.heapMB} MB`} isDark={isDark} />
              <StatRow label="Allocated" value={`${mem.allocMB} MB`} isDark={isDark} />
              <StatRow label="GC Count" value={String(mem.gcCount)} isDark={isDark} />
            </>
          ) : (
            <Txt style={[styles.emptyText, { color: mutedColor }]}>
              Hermes internals not available
            </Txt>
          )}
        </DebugSection>

        {/* Background Notifications */}
        <BackgroundNotificationsDebug
          isDark={isDark}
          refreshKey={refreshKey}
          dashboard={dashboard}
        />

        {/* Support Card Testing */}
        <SupportCardDebug isDark={isDark} />
        <OfferPreviewDebug isDark={isDark} />

        {__DEV__ ? <PseudoLocaleDebug isDark={isDark} /> : null}

        {/* Share Debug Snapshot */}
        <Button
          ref={snapshotAnchor}
          label="Share Debug Snapshot"
          onPress={handleShareSnapshot}
          variant="secondary"
          icon={{ chrome: 'share' }}
        />

        <View style={{ height: spacing.xl }} />
      </ScreenScrollView>
    </Stack>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.md,
  },
  sectionContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  statValue: {
    ...typography.bodyCompactBold,
    fontFamily: typography.code.fontFamily,
    color: colors.textPrimary,
  },
  textLight: {
    color: darkColors.textPrimary,
  },
  emptyText: {
    ...typography.bodyCompact,
  },
  tableHeader: {
    flexDirection: 'row',
    paddingBottom: spacing.xs,
    borderBottomWidth: stroke.hairline,
    marginBottom: spacing.xs,
  },
  tableHeaderText: {
    ...typography.label,
    fontFamily: typography.code.fontFamily,
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: spacing.xs,
  },
  tableCell: {
    ...typography.caption,
    fontFamily: typography.code.fontFamily,
  },
  methodCol: {
    flex: 1,
  },
  numCol: {
    width: 48,
    textAlign: 'right',
  },
  taskRunGroup: {
    marginTop: spacing.md,
  },
  taskRunRow: {
    minHeight: layout.minTapTarget,
    justifyContent: 'center',
    paddingVertical: spacing.xs,
  },
  taskRunHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  taskRunDetail: {
    ...typography.caption,
    fontFamily: typography.code.fontFamily,
  },
  actionButton: {
    marginTop: spacing.sm,
  },
});

export const DebugScreen = withScreenBoundary(DebugScreenContent, 'Debug');
