/**
 * The app's one snackbar. A notice reports a change that has already happened, such as a saved
 * camera angle, a removed section or a finished restore, and may offer one action, usually Undo.
 *
 * The host owns every notice's lifetime and announcement, so no screen times or speaks its own:
 * - Every notice is announced on both platforms. Android would speak the live region the snackbar
 *   carries, but iOS ignores that prop.
 * - A notice with an action stays until it is acted on or dismissed while a screen reader runs,
 *   since its time is otherwise up before the action can be reached. Without one it keeps its
 *   duration.
 * - A second notice replaces the first rather than queueing.
 *
 * `NoticeHost` is mounted once above the navigator, so a notice outlives the screen that raised
 * it. An iOS form sheet is a modal over the root view and covers the foot of it, so a sheet mounts
 * a host of its own, and only the most recently mounted host draws the notice. `scripts/run-guards.mjs` refuses a `Snackbar` import from react-native-paper anywhere else.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { Snackbar } from 'react-native-paper';

import { useTabBarClearance } from './tabBarClearance';
import { useScreenReaderEnabled } from './useScreenReaderEnabled';

/** How long a notice without an action stays when its caller names no duration. */
export const NOTICE_DEFAULT_MS = 4000;
/**
 * How long a notice with an action stays when its caller names no duration, and the duration for a
 * notice of a sentence or more, which takes longer to read.
 */
export const NOTICE_LONG_MS = 7000;

export interface NoticeAction {
  label: string;
  onPress: () => void;
}

export interface NoticeArgs {
  message: string;
  action?: NoticeAction;
  /**
   * Milliseconds on screen, by default 7 seconds with an action and 4 without. A screen reader
   * holds a notice with an action open past it.
   */
  duration?: number;
}

interface Notice {
  id: number;
  message: string;
  action: NoticeAction | undefined;
  duration: number;
}

let current: Notice | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function publish(notice: Notice | null): void {
  current = notice;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getCurrent(): Notice | null {
  return current;
}

const hosts: object[] = [];
const hostListeners = new Set<() => void>();

function subscribeHosts(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => hostListeners.delete(listener);
}

function topHost(): object | undefined {
  return hosts[hosts.length - 1];
}

function registerHost(token: object): () => void {
  hosts.push(token);
  for (const listener of hostListeners) listener();
  return () => {
    hosts.splice(hosts.indexOf(token), 1);
    for (const listener of hostListeners) listener();
  };
}

let raised = 0;
const raiseListeners = new Set<() => void>();

function subscribeRaise(listener: () => void): () => void {
  raiseListeners.add(listener);
  return () => raiseListeners.delete(listener);
}

function getRaised(): number {
  return raised;
}

/**
 * Lift the notices by `px` above the tab bar line, for a screen that draws its own bar over the
 * foot of the screen. The screen raises by its bar's height on mount and raises by 0 on leaving,
 * so a notice shown after it has gone sits on the line again.
 */
export function raiseNotices(px: number): void {
  if (raised === px) return;
  raised = px;
  for (const listener of raiseListeners) listener();
}

/** How long a notice stays: the caller's duration, else longer when it offers an action. */
export function noticeDuration({ action, duration }: NoticeArgs): number {
  return duration ?? (action ? NOTICE_LONG_MS : NOTICE_DEFAULT_MS);
}

/** Show a notice, replacing any on screen. Returns its id, which `hideNotice` takes. */
export function showNotice(args: NoticeArgs): number {
  const { message, action } = args;
  const id = nextId++;
  publish({ id, message, action, duration: noticeDuration(args) });
  AccessibilityInfo.announceForAccessibility(message);
  return id;
}

/** Hide the notice with this id. A later notice that replaced it stays. */
export function hideNotice(id: number): void {
  if (current?.id === id) publish(null);
}

export function NoticeHost() {
  const notice = useSyncExternalStore(subscribe, getCurrent, getCurrent);
  const token = useRef({}).current;
  useEffect(() => registerHost(token), [token]);
  const top = useSyncExternalStore(subscribeHosts, topHost, topHost);
  const active = top === token;
  const screenReaderOn = useScreenReaderEnabled();
  const tabBarClearance = useTabBarClearance();
  const raisedBy = useSyncExternalStore(subscribeRaise, getRaised, getRaised);
  // Kept through the hide animation, which runs after the notice has cleared.
  const [shown, setShown] = useState(notice);
  if (notice && notice !== shown) setShown(notice);

  const held = notice?.action !== undefined && screenReaderOn;
  useEffect(() => {
    if (!active || !notice || held) return undefined;
    const timer = setTimeout(() => hideNotice(notice.id), notice.duration);
    return () => clearTimeout(timer);
  }, [active, notice, held]);

  const action = shown?.action;
  if (!active) return null;
  return (
    <Snackbar
      testID="notice-snackbar"
      visible={notice !== null}
      onDismiss={() => {
        if (notice) hideNotice(notice.id);
      }}
      duration={Number.POSITIVE_INFINITY}
      {...(action && { action: { label: action.label, onPress: action.onPress } })}
      wrapperStyle={{ bottom: tabBarClearance + raisedBy }}
    >
      {shown?.message}
    </Snackbar>
  );
}
