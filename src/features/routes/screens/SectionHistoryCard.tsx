import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { useTheme } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import { focusOnMap } from '@/shared/app/mapSelection';
import { confirmAction } from '@/shared/ui/dialog';
import { Button, Txt } from '@/shared/ui';
import { formatFullDate } from '@/shared/format/format';
import { ledgerDate } from '@/shared/ledger/sectionLedger';
import { DetailFallback } from '../components';
import { RestoreAction } from '../components/preview/RetiredRowList';
import { SectionHistoryPanel } from '../components/section';
import { useLedgerActivityNames } from '../hooks/useLedgerActivityNames';
import { useSectionDetailData } from '../hooks/useSectionDetailData';
import { useSectionHistory } from '../hooks/useSectionHistory';
import { useSectionLedger } from '../hooks/useSectionLedger';
import { versionPairId, versionPairSelection, versionSelection } from '../lib/sectionFocusSubject';
import { type CardPlacement } from './cardPlacement';
import { SheetCardScroll } from './SheetCardScroll';

interface SectionHistoryCardProps {
  /** The section's id. */
  id: string;
  /** Where the card sits: a map sheet names it, a route's stack header does. */
  placement?: CardPlacement;
  /** The ledger row to scroll to and mark. An id that is gone leaves the history at the top. */
  event?: string | undefined;
  /** The route screen's scroll, which the focus scroll drives. A sheet's card keeps its own. */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
}

/** A section's history: the versions of its line, what changed it, and the activities each holds. */
export function SectionHistoryCard({
  id,
  placement = 'sheet',
  event,
  scrollRef: screenScrollRef,
}: SectionHistoryCardProps) {
  const { t } = useTranslation();
  const titled = placement === 'sheet';
  const { isDark } = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const {
    data: detail,
    status,
    ledger: ledgerBundle,
    retirement,
  } = useSectionDetailData(id, refreshKey);
  const ledger = useSectionLedger(id, ledgerBundle);
  const history = useSectionHistory(id, refreshKey);
  const activityNames = useLedgerActivityNames(history);
  const revert = useCallback(
    (version: number) => {
      if (ledger.isReverting) return;
      confirmAction({
        title: t('sectionHistory.revert'),
        message: t('sectionHistory.revertConfirm', { version }),
        confirmLabel: t('sectionHistory.revert'),
        cancelLabel: t('common.cancel'),
        onConfirm: async () => {
          if (await ledger.revert(version)) refresh();
        },
      });
    },
    [ledger, refresh, t]
  );
  const unpin = useCallback(() => {
    if (ledger.isReverting) return;
    if (ledger.unpin()) refresh();
  }, [ledger, refresh]);
  const ownScrollRef = useRef<ScrollViewInstance>(null);
  const scrollRef = screenScrollRef ?? ownScrollRef;
  const focusEventId = event != null && /^\d+$/.test(event) ? Number(event) : undefined;
  // Once only, so a refresh after a revert leaves the athlete where they scrolled to.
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
  const openDetail = useOpenDetail();
  const mapCard = useMapSheetCard();
  // Over a map the version is shown on it from where History sits; with no map it opens a card.
  const showVersion = useCallback(
    (version: number | null) => {
      if (version === null) return;
      if (mapCard) {
        focusOnMap(mapCard.hostKey, mapCard.index, versionSelection(version));
        return;
      }
      openDetail({ kind: 'section', id, params: { previewVersion: String(version) } });
    },
    [id, openDetail, mapCard]
  );
  // A change's two lines are drawn alone; with no map the section card opens with them.
  const showPair = useCallback(
    (before: number, after: number) => {
      if (mapCard) {
        focusOnMap(mapCard.hostKey, mapCard.index, versionPairSelection(before, after));
        return;
      }
      openDetail({ kind: 'section', id, params: { previewVersion: versionPairId(before, after) } });
    },
    [id, openDetail, mapCard]
  );

  const departed = !detail?.section && history.length > 0;
  if (!detail?.section && !departed) {
    return (
      <DetailFallback
        isDark={isDark}
        status={status}
        onRetry={refresh}
        notFoundMessage={t('sections.sectionNotFound')}
      />
    );
  }

  const body = (
    <>
      {departed && retirement ? (
        <View testID="section-history-retirement" style={styles.retirement}>
          <Txt role="body">
            {`${t(`sectionHistory.kind_${retirement.kind}` as never, { count: 1 })}, ${formatFullDate(ledgerDate(retirement.at))}`}
          </Txt>
          {retirement.into ? (
            <Button
              testID="section-history-retirement-open"
              label={t('sectionHistory.retiredInto', {
                name: retirement.intoName ?? retirement.into,
              })}
              variant="secondary"
              size="sm"
              onPress={() => openDetail({ kind: 'section', id: retirement.into as string })}
            />
          ) : null}
          {retirement.restorableVersion != null ? (
            <RestoreAction sectionId={id} version={Number(retirement.restorableVersion)} />
          ) : null}
        </View>
      ) : null}
      <SectionHistoryPanel
        isDark={isDark}
        readOnly={departed}
        showTitle={titled}
        history={history}
        versions={ledger.versions}
        pinnedVersion={ledger.pinnedVersion}
        shownVersion={null}
        onShowVersion={showVersion}
        onShowPair={showPair}
        onRevert={revert}
        onUnpin={unpin}
        isReverting={ledger.isReverting}
        activityNames={activityNames}
        focusEventId={focusEventId}
        onScrollToEntry={scrollToEntry}
      />
    </>
  );

  // A route's screen holds the scroll, so the card sits in it without one of its own.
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
});
