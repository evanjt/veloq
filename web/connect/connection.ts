// What the page shows of its connection: the chip's word and colour, the path
// and round trip the browser's own stats name, and the traffic the popover
// plots. Pure, so a test drives it with states and stats rows and no browser.

import type { ParseKeys } from 'i18next';

import { isLocalAddress, type LinkPath, type LinkSetUp } from '../../src/shared/link/linkPath';
import type { State } from './link';

/** The word the page shows for each link state, as a key of the page's strings. */
export const STATUS: Record<State['name'], ParseKeys> = {
  unpaired: 'connectPage.status.unpaired',
  inviting: 'connectPage.status.inviting',
  proving: 'connectPage.status.proving',
  confirming: 'connectPage.status.confirming',
  waiting: 'connectPage.status.waiting',
  connecting: 'connectPage.status.connecting',
  connected: 'connectPage.status.connected',
  update: 'connectPage.status.update',
  reload: 'connectPage.status.reload',
};

/**
 * The sentence the waiting pane reads. Not reaching the phone from here comes
 * first, since only a change of network mends it; then why the phone left, since
 * it names what to do; then the long wait; then the standing line. A woken
 * phone whose window closed asks nothing of the athlete, so it reads as the
 * standing line rather than as the phone put away. A resting page says it stopped trying.
 */
export function waitingKey(state: State, resting = false): ParseKeys {
  if (resting) return 'connectPage.waiting.resting';
  if (state.name !== 'waiting' && state.name !== 'connecting') return 'connectPage.waiting.body';
  if (state.unreachable) return 'connectPage.waiting.unreachable';
  if (state.name === 'connecting') return 'connectPage.waiting.body';
  if (state.directOnly) return 'connectPage.waiting.directOnly';
  if (state.reason === 'background') return 'connectPage.waiting.background';
  if (state.reason === 'disconnected') return 'connectPage.waiting.disconnected';
  if (state.reason === 'switchedOff') return 'connectPage.waiting.switchedOff';
  return state.long ? 'connectPage.waiting.long' : 'connectPage.waiting.body';
}

/**
 * The status a transfer shows while the phone is away and holds its writes. The phone is away
 * for the reason the background farewell gives, so the farewell's words are the ones shown.
 */
export const AWAY_KEY = 'connectPage.waiting.background' satisfies ParseKeys;

/** The message a read carries while the link is down, told apart from a failure of the phone. */
export const NOT_CONNECTED = 'not-connected';

/** The states of pairing a browser that has no phone linked yet. */
export const PAIRING = new Set<State['name']>(['unpaired', 'inviting', 'proving', 'confirming']);

/**
 * What the pairing page draws: the failure, the code, a wait for the code, or the
 * step the phone is on after the scan.
 */
export type PairView = 'failed' | 'loading' | 'scan' | 'checking' | 'confirm';

/**
 * The view the pairing page draws. A browser that could not start draws the
 * failure and no code. A code is drawn only while the link waits on the scan,
 * so an earlier code held while unpaired never reaches the screen.
 */
export function pairView(link: { state: State; code: string | null; failed: boolean }): PairView {
  if (link.failed) return 'failed';
  if (link.state.name === 'proving') return 'checking';
  if (link.state.name === 'confirming') return 'confirm';
  return link.state.name === 'inviting' && link.code ? 'scan' : 'loading';
}

/** The states in which the link is trying to reach the phone, under a banner on the page. */
export function isLinking(state: State): boolean {
  return state.name === 'waiting' || state.name === 'connecting';
}

/** The states a retry acts on: the link is trying again, or the phone needs an update. */
export function canRetry(state: State): boolean {
  return isLinking(state) || state.name === 'update';
}

export type Tone = 'live' | 'waiting' | 'idle' | 'warning';

const TONE: Record<State['name'], Tone> = {
  unpaired: 'idle',
  inviting: 'waiting',
  proving: 'waiting',
  confirming: 'waiting',
  waiting: 'waiting',
  connecting: 'waiting',
  connected: 'live',
  update: 'warning',
  reload: 'warning',
};

/**
 * The chip for a link state. A browser that cannot start is never connected, and
 * a phone a read found lacking a method is connected but not current. A link that is
 * trying the phone names the only-direct mode while the athlete has it on.
 */
export function chipOf(
  state: State,
  failed = false,
  phoneLacks = false,
  onlyDirect = false
): { tone: Tone; label: ParseKeys } {
  if (failed) return { tone: 'warning', label: 'connectPage.status.unsupported' };
  if (phoneLacks && state.name === 'connected')
    return { tone: 'warning', label: 'connectPage.status.phoneNeedsUpdate' };
  if (onlyDirect && (state.name === 'waiting' || state.name === 'connecting'))
    return { tone: TONE[state.name], label: 'connectPage.status.directOnly' };
  return { tone: TONE[state.name], label: STATUS[state.name] };
}

/** One entry of a `getStats()` report: its id, its type and its fields. */
export type StatRow = { id: string; type: string; [field: string]: unknown };

/**
 * The path in use: over the local network, over the internet, through STUN when either candidate
 * is a reflexive address, or not known from the report.
 */
export type Path = LinkPath;

export type Endpoint = { address: string | null; port: number | null; kind: string | null };

export type Facts = {
  path: Path;
  local: Endpoint | null;
  remote: Endpoint | null;
  rttMs: number | null;
  /** Bytes the transport has sent and received, the overhead of the channel included. */
  sent: number | null;
  received: number | null;
  /** The report's own clock in milliseconds, so two reports never share a time. */
  at: number | null;
};

const text = (value: unknown) => (typeof value === 'string' ? value : null);
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function endpointOf(row: StatRow | undefined): Endpoint | null {
  if (!row) return null;
  // Older browsers name the address `ip`; newer ones use `address`.
  return {
    address: text(row.address) ?? text(row.ip),
    port: num(row.port),
    kind: text(row.candidateType),
  };
}

/**
 * The path a pair of candidates runs over. A pair of host or peer-reflexive candidates is on this
 * network only when its far address is local. A public far address reads as over the internet,
 * since the report does not show whether it is on the same network.
 */
function pathOf(local: Endpoint | null, remote: Endpoint | null): Path {
  const kinds = [local?.kind, remote?.kind];
  if (kinds.includes('srflx')) return 'stun';
  if (!kinds.every((kind) => kind === 'host' || kind === 'prflx')) return 'unknown';
  if (!remote?.address) return 'unknown';
  return isLocalAddress(remote.address) ? 'local' : 'internet';
}

/**
 * The facts the popover shows, from a report. The transport names the selected
 * candidate pair; a report without one falls back to the nominated pair that
 * succeeded.
 */
export function factsOf(rows: readonly StatRow[]): Facts {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const transport = rows.find((row) => row.type === 'transport');
  const selected = text(transport?.selectedCandidatePairId);
  const pair =
    (selected === null ? undefined : byId.get(selected)) ??
    rows.find(
      (row) => row.type === 'candidate-pair' && row.nominated === true && row.state === 'succeeded'
    );
  const localId = text(pair?.localCandidateId);
  const remoteId = text(pair?.remoteCandidateId);
  const local = localId === null ? null : endpointOf(byId.get(localId));
  const remote = remoteId === null ? null : endpointOf(byId.get(remoteId));
  const seconds = num(pair?.currentRoundTripTime);
  return {
    path: pathOf(local, remote),
    local,
    remote,
    rttMs: seconds === null ? null : Math.round(seconds * 1000),
    sent: num(transport?.bytesSent) ?? num(pair?.bytesSent),
    received: num(transport?.bytesReceived) ?? num(pair?.bytesReceived),
    at: num(transport?.timestamp) ?? num(pair?.timestamp),
  };
}

/** An address and port as the popover writes them, or null when none is known. */
export function endpointText(endpoint: Endpoint | null): string | null {
  if (!endpoint?.address) return null;
  const host = endpoint.address.includes(':') ? `[${endpoint.address}]` : endpoint.address;
  return endpoint.port === null ? host : `${host}:${endpoint.port}`;
}

/**
 * The connection in use: its path, read from the pair in use, and how it was set up, read from
 * the link. A connection whose report is still unread is checking; none while the link is not
 * connected.
 */
export type RouteInUse =
  | { route: 'none' }
  | { route: 'checking' }
  | { route: 'open'; path: Path; setUp: LinkSetUp; address: string | null };

export function routeInUse(state: State, facts: Facts | null): RouteInUse {
  if (state.name !== 'connected') return { route: 'none' };
  if (facts === null) return { route: 'checking' };
  const setUp: LinkSetUp = state.setUp === 'direct' ? 'direct' : 'relay';
  return { route: 'open', path: facts.path, setUp, address: endpointText(facts.remote) };
}

/** A byte counter pair at one moment of the report's clock. */
export type Traffic = { at: number; sent: number; received: number };

/** Bytes per second over an interval, in the same shape as a sample. */
export type Rate = Traffic;

/** The plot spans the last three minutes. */
const TRAFFIC_WINDOW_MS = 180_000;

/**
 * The samples kept once `next` is added: those within the window ending at
 * `next`. A sample not newer than the last one is not a new reading, so it is
 * dropped.
 */
export function trafficWindow(
  series: readonly Traffic[],
  next: Traffic,
  windowMs = TRAFFIC_WINDOW_MS
): Traffic[] {
  const last = series[series.length - 1];
  if (last && next.at <= last.at) return [...series];
  return [...series, next].filter((sample) => sample.at >= next.at - windowMs);
}

/**
 * Bytes per second between each pair of samples. A counter that ran backwards,
 * as after a reconnect, or an interval of no time, gives no rate.
 */
export function trafficRates(series: readonly Traffic[]): Rate[] {
  const rates: Rate[] = [];
  for (let at = 1; at < series.length; at++) {
    const before = series[at - 1];
    const after = series[at];
    if (!before || !after) continue;
    const seconds = (after.at - before.at) / 1000;
    if (seconds <= 0 || after.sent < before.sent || after.received < before.received) continue;
    rates.push({
      at: after.at,
      sent: (after.sent - before.sent) / seconds,
      received: (after.received - before.received) / seconds,
    });
  }
  return rates;
}
