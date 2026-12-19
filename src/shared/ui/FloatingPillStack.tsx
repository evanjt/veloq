/**
 * The status notice, mounted at the root so it shows over every route: a
 * notice moves nothing under it, and a sync can start anywhere.
 *
 * A notice comes out of the jobs mark in front, or, with no mark, out of the
 * header row beneath the top slot, so a screen with no mark gets the same
 * corner. Only a state that needs the athlete folds out: offline, or a source
 * refusing sign-in. Routine work rests on the mark's ring. The one notice that
 * is out branches from that box along the bar toward the centre, stays open
 * for the hold and folds back into it. The notice phase decides which notice
 * is out and for how long, from the moment each state began; this draws it.
 */

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  I18nManager,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';

import {
  boxWithin,
  noticeCap,
  noticeEdgeStyle,
  noticeGrowsLeft,
  placeNotice,
  selectNoticeAnchor,
  useNoticeAnchor,
  type WindowBox,
} from '@/shared/app/noticeAnchor';
import { floatingLayers } from '@/theme';
import { FloatingPill, type StatusNotice } from './FloatingPill';
import { NoticeClock, type NoticeSnapshot } from './noticeClock';
import { useReduceMotion } from './reduceMotion';
import { useOfflineNotice, useSignInNotice, useStoppedJobNotice } from './StatusPills';
import { NOTICE_ORDER, type NoticeKey } from './syncPillVisible';

type Notices = Record<NoticeKey, StatusNotice | null>;

/** The notice that is out and its phase, kept in time by a clock of this stack's own. */
function useNoticeOut(notices: Notices, reduceMotion: boolean): NoticeSnapshot {
  const [clock] = useState(() => new NoticeClock());
  const snapshot = useSyncExternalStore(clock.subscribe, clock.getSnapshot);
  // Which states hold, as one string, so the clock hears of a change and not of every render.
  const presentKey = NOTICE_ORDER.filter((key) => notices[key] !== null).join();

  useEffect(() => {
    const holding = new Set(presentKey.split(','));
    const present = { offline: false, signIn: false, job: false };
    for (const key of NOTICE_ORDER) present[key] = holding.has(key);
    clock.hold(present, reduceMotion);
  }, [clock, presentKey, reduceMotion]);

  useEffect(() => () => clock.dispose(), [clock]);

  return snapshot;
}

function signature(notice: StatusNotice | null | undefined): string {
  if (!notice) return '';
  return [notice.testID, notice.title, notice.detail ?? '', notice.announcement ?? ''].join(
    '\u0000'
  );
}

/**
 * What each notice last said, so a notice whose state has ended folds with the
 * words it had rather than folding empty.
 */
function useLastSaid(notices: Notices): Partial<Notices> {
  const now = NOTICE_ORDER.map((key) => signature(notices[key])).join('\u0001');
  const [said, setSaid] = useState<{ key: string; notices: Partial<Notices> }>({
    key: '',
    notices: {},
  });
  if (said.key !== now) {
    const kept: Partial<Notices> = { ...said.notices };
    for (const key of NOTICE_ORDER) if (notices[key]) kept[key] = notices[key];
    setSaid({ key: now, notices: kept });
  }
  return said.notices;
}

export function FloatingPillStack() {
  const notices: Notices = {
    offline: useOfflineNotice(),
    signIn: useSignInNotice(),
    job: useStoppedJobNotice(),
  };
  const reduceMotion = useReduceMotion();
  const { run, phase } = useNoticeOut(notices, reduceMotion);
  const said = useLastSaid(notices);
  const anchor = useNoticeAnchor(selectNoticeAnchor);

  if (run === null || anchor === null || phase === 'folded') return null;
  const notice = notices[run.key] ?? said[run.key];
  if (!notice) return null;

  return (
    <AnchoredSlot
      key={`${run.key}:${run.since}`}
      slotKey={run.key}
      anchor={anchor}
      notice={notice}
      out={phase === 'branching' || phase === 'open'}
    />
  );
}

/**
 * The notice's slot: pinned by its edge nearest the mark and centred on the
 * mark's row, no wider than half the bar. It measures what it holds, so the
 * surface knows the box it travels to.
 */
function AnchoredSlot({
  slotKey,
  anchor,
  notice,
  out,
}: {
  slotKey: NoticeKey;
  anchor: WindowBox;
  notice: StatusNotice;
  out: boolean;
}) {
  const { width: barWidth } = useWindowDimensions();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const flipsLeft = I18nManager.isRTL && I18nManager.getConstants().doLeftAndRightSwapInRTL;
  const growsLeft = noticeGrowsLeft(anchor, barWidth);
  const box = placeNotice(anchor, barWidth, size ?? { width: 0, height: anchor.height });

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) =>
      current?.width === width && current.height === height ? current : { width, height }
    );
  };

  return (
    <View
      testID={`floating-pill-${slotKey}`}
      style={[
        styles.slot,
        { top: box.y, maxWidth: noticeCap(barWidth) },
        noticeEdgeStyle(box, barWidth, growsLeft, flipsLeft),
      ]}
      pointerEvents="none"
      onLayout={onLayout}
    >
      <FloatingPill
        {...notice}
        anchored={{
          from: size === null ? null : boxWithin(anchor, box),
          to: size,
          out,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: {
    position: 'absolute',
    zIndex: floatingLayers.statusPills,
  },
});
