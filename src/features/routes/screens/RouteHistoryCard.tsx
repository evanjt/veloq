import React, { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { useTheme } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { Button, Card, EmptyState, Txt } from '@/shared/ui';
import { formatFullDate } from '@/shared/format/format';
import { ledgerDate } from '@/shared/ledger/sectionLedger';
import { routeChangeCopy, type RouteHistoryEvent } from '@/shared/ledger/routeChangeCopy';
import { DetailFallback } from '../components';
import { ActivityChips, ChangeEventRow } from '../components/section';
import { useRouteDetailData } from '../hooks/useRouteDetailData';
import { useRouteHistory } from '../hooks/useRouteHistory';
import { bumpDetailRefresh } from '../lib/sharedDetailRead';
import { type CardPlacement } from './cardPlacement';
import { SheetCardScroll } from './SheetCardScroll';

interface RouteHistoryCardProps {
  /** The route's id, which may name a route that has merged away. */
  id: string;
  /** Where the card sits: a map sheet names it, a screen's header does. */
  placement?: CardPlacement;
  /** The change to scroll to and mark. An id that is gone leaves the history at the top. */
  event?: string | undefined;
  /** The screen's scroll, which the focus scroll drives. A sheet's card keeps its own. */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
}

/** The activities a change moved, named, for its chips. */
function activityNames(event: RouteHistoryEvent): Record<string, string> {
  const names: Record<string, string> = {};
  for (const activity of [...event.activitiesIn, ...event.activitiesOut]) {
    if (activity.name) names[activity.id] = activity.name;
  }
  return names;
}

/** Another route a change names: its page while it stands, its history once it has gone. */
function RouteTarget({ link }: { link: RouteHistoryEvent['routes'][number] }) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const name = link.name?.trim() || t('routeHistory.otherRoute');
  return (
    <Button
      testID={`route-history-route-${link.id}`}
      label={name}
      variant="secondary"
      size="sm"
      style={styles.routeTarget}
      onPress={() => openDetail({ kind: link.available ? 'route' : 'route-history', id: link.id })}
    />
  );
}

/** A route's history: what formed it, what joined, left, merged or split, and where its line is drawn from. */
export function RouteHistoryCard({
  id,
  placement = 'sheet',
  event,
  scrollRef: screenScrollRef,
}: RouteHistoryCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const titled = placement === 'sheet';
  const openDetail = useOpenDetail();
  const { data: detail, status, retirement } = useRouteDetailData(id);
  const focusEventId = event != null && /^\d+$/.test(event) ? Number(event) : undefined;
  const history = useRouteHistory(id, focusEventId);

  const ownScrollRef = useRef<ScrollViewInstance>(null);
  const scrollRef = screenScrollRef ?? ownScrollRef;
  const markedRow = useRef<ViewInstance>(null);
  const hasMarked = focusEventId != null && history.events.some((e) => e.id === focusEventId);
  // Once only, so a later read leaves the athlete where they scrolled to.
  const scrolledToFocus = useRef(false);
  const scrollToEntry = useCallback(
    (row: ViewInstance) => {
      if (scrolledToFocus.current) return;
      const scroll = scrollRef.current;
      const content = scroll?.getInnerViewRef?.();
      if (!scroll || !content) return;
      scrolledToFocus.current = true;
      row.measureLayout(content, (_x: number, y: number) => {
        requestAnimationFrame(() =>
          scroll.scrollTo({ y: Math.max(0, y - spacing.sm), animated: false })
        );
      });
    },
    [scrollRef]
  );
  useEffect(() => {
    if (hasMarked && markedRow.current) scrollToEntry(markedRow.current);
  }, [hasMarked, scrollToEntry]);

  if (!detail?.group && !retirement && history.events.length === 0) {
    return (
      <DetailFallback
        isDark={isDark}
        status={status}
        onRetry={() => bumpDetailRefresh(id)}
        notFoundMessage={t('routeDetail.routeNotFound')}
      />
    );
  }

  const body = (
    <>
      {retirement ? (
        <View testID="route-history-retirement" style={styles.retirement}>
          <Txt role="body">
            {`${t(`routeHistory.retired_${retirement.kind}` as never)}, ${formatFullDate(ledgerDate(retirement.at))}`}
          </Txt>
          {retirement.into ? (
            <Button
              testID="route-history-retirement-open"
              label={t('routeHistory.retiredInto', {
                name: retirement.intoName ?? t('routeHistory.otherRoute'),
              })}
              variant="secondary"
              size="sm"
              onPress={() => openDetail({ kind: 'route', id: retirement.into as string })}
            />
          ) : null}
        </View>
      ) : null}
      <Card
        variant="flat"
        testID="route-history-panel"
        title={titled ? t('sectionHistory.title') : undefined}
      >
        {history.events.length === 0 ? (
          <EmptyState variant="inline" title={t('sectionHistory.empty')} />
        ) : (
          history.events.map((e, index) => {
            const copy = routeChangeCopy(t, e);
            const marked = hasMarked && e.id === focusEventId;
            const moved = [...e.activitiesIn, ...e.activitiesOut].map((a) => a.id);
            return (
              <ChangeEventRow
                key={e.id}
                ref={marked ? markedRow : undefined}
                isDark={isDark}
                date={formatFullDate(ledgerDate(e.at))}
                headline={copy.headline}
                muted={copy.muted}
                marked={marked}
                ruled={index > 0}
                testID={`route-history-event-${e.id}`}
              >
                {e.quietCount === 0 && e.routes.length > 0 ? (
                  <View style={styles.chips}>
                    {e.routes.map((link) => (
                      <RouteTarget key={link.id} link={link} />
                    ))}
                  </View>
                ) : null}
                {e.quietCount === 0 && e.kind !== 'formed' && moved.length > 0 ? (
                  <ActivityChips
                    ids={moved}
                    testID={`route-history-activities-${e.id}`}
                    names={activityNames(e)}
                  />
                ) : null}
              </ChangeEventRow>
            );
          })
        )}
        {history.more ? (
          <Button
            testID="route-history-older"
            label={t('routeHistory.older')}
            variant="ghost"
            size="sm"
            onPress={history.showOlder}
          />
        ) : detail?.recordedSince ? (
          <Txt role="bodySmall" tone="secondary" testID="route-history-recorded-since">
            {t('routeHistory.recordedSince', {
              date: formatFullDate(ledgerDate(detail.recordedSince)),
            })}
          </Txt>
        ) : null}
      </Card>
    </>
  );

  // A screen holds the scroll, so the card sits in it without one of its own.
  return placement === 'screen' ? (
    body
  ) : (
    <SheetCardScroll reserveClose scrollRef={scrollRef}>
      {body}
    </SheetCardScroll>
  );
}

const styles = StyleSheet.create({
  retirement: { gap: spacing.sm, paddingBottom: spacing.sm, alignItems: 'flex-start' },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  routeTarget: {
    maxWidth: '100%',
  },
});
