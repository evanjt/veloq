/**
 * The scripted phone and relay the connect page talks to when no handset is
 * paired. `instrument` returns JavaScript to run before the page's own scripts:
 * it replaces `WebSocket` with a relay that plays the script,
 * `RTCPeerConnection` with a connection whose channel answers from the script,
 * and the page's random bytes with fixed ones, so the proof the phone must give
 * is known beforehand. The browser harness and the dev server both use it.
 */

import { FRAMED_FROM, PAGE_PROTOCOL } from '../../../web/connect/link';
import type { FfiLinkHelloAnswer } from '../../../web/connect/schema';

/** The room the page makes for its first invitation, under the fixed random bytes below. */
export const INVITE_ROOM = 'AQEBAQEBAQEBAQEBAQEBAQ';

/** What the stand-in phone and relay do. */
export interface Script {
  /** The certificate fingerprint the browser's stand-in reports, in the SDP's spelling. */
  browserFingerprint: string;
  /** Whether a peer joins the room of an invitation, and with which fingerprint it answers. */
  invite: { fingerprint: string } | null;
  /** The same for the room shared with a phone that is already paired. */
  linked: { fingerprint: string } | null;
  /** What the phone answers `pair.prove` with. */
  phoneProof: string;
  /** The methods the phone lists in its hello. */
  methods: string[];
  /** What the phone answers each method with, by method name. */
  results: Record<string, unknown>;
  /** What the phone answers a method with for one entity, by method name and then the id of the activity, route group, section or exercise category asked for, ahead of `results`. */
  byActivity?: Record<string, Record<string, unknown>>;
  /** The PNG, as base64, the phone answers `heatmap.tile` with by `z/x/y`; a tile not listed holds no heat. */
  tiles?: Record<string, string>;
  /** What `heatmap.tile` answers for a tile `tiles` does not list, by the base the page asks for. */
  tilesByBase?: Record<string, string>;
  /** What `heatmap.tile` answers for a tile neither `tiles` nor `tilesByBase` lists; without it that tile holds no heat. */
  anyTile?: string;
  /** The rows the phone narrows by the ask, as the engine does, ahead of `results`. */
  windowed?: Windowed;
  /** The name the phone gives itself in its hello, if it gives one. */
  device?: string;
  /** How long the phone takes to answer each ask, in milliseconds; none when absent. */
  delayMs?: number;
  /** Methods the phone takes and never answers, so the page waits on them where it stands. */
  silent?: string[];
  /** Methods the phone refuses the first time they are asked and answers after that. */
  refuseFirst?: string[];
  /** The protocol the phone's hello names; the page's newest when absent. */
  protocol?: number;
  /** The rows the browser's own `getStats()` report holds for the open connection. */
  stats: Record<string, unknown>[];
  /** The instant the page's clock reads on opening, which then runs on; the real clock when absent. */
  now?: number;
}

/** One activity the feed can list: its card, the preview of its track, and what a search and a chip read. */
export interface FeedEntry {
  /** Start time in epoch seconds, as the feed's window reads it. */
  ts: number;
  family: string;
  name: string;
  sport: string;
  card: unknown;
  preview: unknown;
}

/** The activities of the feed, newest first, and the order the family chips list in. */
export interface FeedLibrary {
  entries: FeedEntry[];
  families: string[];
}

/** A series of days a read answers the window of: its rows by `YYYY-MM-DD`, and the rest of the answer. */
export interface DaysLibrary {
  field: string;
  /** `day` when the ask names its bounds as days, `wall` when it names them in wall-clock seconds. */
  bounds: 'day' | 'wall';
  rows: { date: string }[];
  /** Fields of the answer that hold one entry per row, in the rows' order, cut to the window with them. */
  alongside?: Record<string, unknown[]>;
  /** A field of spans of days, `start` to `end` inclusive, cut to those the window touches. */
  spans?: { field: string; rows: { start: string; end: string }[] };
  rest: Record<string, unknown>;
}

export interface Windowed {
  feed?: FeedLibrary;
  days?: Record<string, DaysLibrary>;
  /** The routes screen's answer for an empty search; a search narrows its groups and sections by name. */
  routes?: Record<string, unknown>;
  /** The exercise picker's answer for an empty query; a query narrows its rows by display name. */
  picker?: Record<string, unknown>;
  /** What each activity holds for a comparison: its extent on each axis and its streams, by id. */
  compare?: Record<string, CompareHeld>;
}

/** One activity's streams, evenly sampled over its whole length, by the stream's comparison name. */
export interface CompareHeld {
  distance: number;
  seconds: number;
  lines: Record<string, number[]>;
}

/**
 * The feed page the engine answers: the activities inside the window whose name or sport holds
 * the search text, newest first, narrowed by the family chips and then paged. The chips' counts
 * leave the family filter out, so each shows what turning it on would list.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function.
 */
export function feedPageFor(library: FeedLibrary, ask: Record<string, unknown>) {
  const needle = String(ask.needle || '')
    .trim()
    .toLowerCase();
  const chosen = (ask.sportFamilies as string[] | undefined) || [];
  const oldest = typeof ask.oldestTs === 'number' ? ask.oldestTs : -Infinity;
  const newest = typeof ask.newestTs === 'number' ? ask.newestTs : Infinity;
  const first = Number(ask.offset) || 0;
  const last = typeof ask.limit === 'number' ? first + ask.limit : Infinity;
  const counts: Record<string, number> = {};
  const cards: unknown[] = [];
  const previews: unknown[] = [];
  let matched = 0;
  for (let at = 0; at < library.entries.length; at++) {
    const entry = library.entries[at] as FeedEntry;
    if (entry.ts < oldest || entry.ts > newest) continue;
    if (
      needle !== '' &&
      entry.name.toLowerCase().indexOf(needle) < 0 &&
      entry.sport.toLowerCase().indexOf(needle) < 0
    ) {
      continue;
    }
    counts[entry.family] = (counts[entry.family] || 0) + 1;
    if (chosen.length > 0 && chosen.indexOf(entry.family) < 0) continue;
    if (matched >= first && matched < last) {
      cards.push(entry.card);
      if (entry.preview) previews.push(entry.preview);
    }
    matched++;
  }
  const familyCounts: { family: string; count: number }[] = [];
  for (let at = 0; at < library.families.length; at++) {
    const family = library.families[at] as string;
    if (counts[family]) familyCounts.push({ family, count: counts[family] as number });
  }
  return {
    cards,
    matchedCount: matched,
    hasMore: matched > last,
    previews,
    familyCounts,
  };
}

/**
 * The routes screen the engine answers: the groups whose name holds the group search and the
 * sections whose name holds the section search, each with the count the search left.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function.
 */
export function routesScreenFor(base: Record<string, unknown>, ask: Record<string, unknown>) {
  const groupNeedle = String(ask.groupSearch || '')
    .trim()
    .toLowerCase();
  const sectionNeedle = String(ask.sectionSearch || '')
    .trim()
    .toLowerCase();
  const groups: unknown[] = [];
  const baseGroups = base.groups as { customName: string | null }[];
  for (let at = 0; at < baseGroups.length; at++) {
    const name = String(baseGroups[at]?.customName || '').toLowerCase();
    if (groupNeedle === '' || name.indexOf(groupNeedle) >= 0) groups.push(baseGroups[at]);
  }
  const sections: unknown[] = [];
  const baseSections = base.sections as { name: string | null }[];
  for (let at = 0; at < baseSections.length; at++) {
    const name = String(baseSections[at]?.name || '').toLowerCase();
    if (sectionNeedle === '' || name.indexOf(sectionNeedle) >= 0) sections.push(baseSections[at]);
  }
  const answer: Record<string, unknown> = {};
  for (const key in base) answer[key] = base[key];
  answer.groups = groups;
  answer.sections = sections;
  answer.filteredGroupCount = groups.length;
  answer.filteredSectionCount = sections.length;
  return answer;
}

/**
 * The exercise picker the engine answers: the rows whose display name holds the query.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function.
 */
export function pickerFor(base: Record<string, unknown>, ask: Record<string, unknown>) {
  const needle = String(ask.query || '')
    .trim()
    .toLowerCase();
  const rows: unknown[] = [];
  const baseRows = base.rows as { displayName: string }[];
  for (let at = 0; at < baseRows.length; at++) {
    const name = String(baseRows[at]?.displayName || '').toLowerCase();
    if (needle === '' || name.indexOf(needle) >= 0) rows.push(baseRows[at]);
  }
  const answer: Record<string, unknown> = {};
  for (const key in base) answer[key] = base[key];
  answer.rows = rows;
  return answer;
}

/**
 * Floats as the engine sends a series: 32-bit little-endian, in base64.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function.
 */
export function floatsText(values: number[]) {
  const bytes = new Uint8Array(new Float32Array(values).buffer);
  let text = '';
  for (let at = 0; at < bytes.length; at++) text += String.fromCharCode(bytes[at] as number);
  return btoa(text);
}

/**
 * The comparison the engine answers: a shared grid from zero to the longest ride on the asked
 * axis, and each ride's streams read off that grid, NaN past the ride's own end and for a stream
 * the ride lacks. The values are 32-bit floats in base64.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function.
 */
export function compareSeriesFor(held: Record<string, CompareHeld>, ask: Record<string, unknown>) {
  const ids = (ask.ids as string[]) || [];
  const types = (ask.types as string[]) || [];
  const byTime = ask.axis === 'time';
  const points = Math.max(2, Number(ask.points) || 2);
  let longest = 0;
  for (let at = 0; at < ids.length; at++) {
    const entry = held[ids[at] as string];
    if (entry) longest = Math.max(longest, byTime ? entry.seconds : entry.distance);
  }
  const grid: number[] = [];
  for (let at = 0; at < points; at++) grid.push((longest * at) / (points - 1));
  const activities: unknown[] = [];
  for (let at = 0; at < ids.length; at++) {
    const id = ids[at] as string;
    const entry = held[id];
    if (!entry) continue;
    const extent = byTime ? entry.seconds : entry.distance;
    const lines: unknown[] = [];
    for (let kind = 0; kind < types.length; kind++) {
      const stream = entry.lines[types[kind] as string];
      const values: number[] = [];
      for (let point = 0; point < points; point++) {
        const fraction = extent > 0 ? (grid[point] as number) / extent : 2;
        if (!stream || stream.length === 0 || fraction > 1) {
          values.push(NaN);
        } else {
          const place = fraction * (stream.length - 1);
          const low = Math.floor(place);
          const high = Math.min(stream.length - 1, low + 1);
          const share = place - low;
          values.push(
            (stream[low] as number) + ((stream[high] as number) - (stream[low] as number)) * share
          );
        }
      }
      lines.push({ series: types[kind], values: floatsText(values) });
    }
    activities.push({ id, lines });
  }
  return { xs: floatsText(grid), activities };
}

/** The days of a series that fall inside the ask's bounds, both inclusive, and the rest of the answer. */
export function daysFor(library: DaysLibrary, ask: Record<string, unknown>) {
  const oldest =
    library.bounds === 'day'
      ? String(ask.oldest)
      : new Date(Number(ask.startTs) * 1000).toISOString().slice(0, 10);
  const newest =
    library.bounds === 'day'
      ? String(ask.newest)
      : new Date(Number(ask.endTs) * 1000).toISOString().slice(0, 10);
  const rows: unknown[] = [];
  const alongside: Record<string, unknown[]> = {};
  for (const key in library.alongside) alongside[key] = [];
  for (let at = 0; at < library.rows.length; at++) {
    const row = library.rows[at] as { date: string };
    if (row.date < oldest || row.date > newest) continue;
    rows.push(row);
    for (const key in library.alongside)
      (alongside[key] as unknown[]).push(library.alongside[key]?.[at]);
  }
  const answer: Record<string, unknown> = {};
  for (const key in library.rest) answer[key] = library.rest[key];
  for (const key in alongside) answer[key] = alongside[key];
  answer[library.field] = rows;
  if (library.spans) {
    const touched: unknown[] = [];
    for (let at = 0; at < library.spans.rows.length; at++) {
      const span = library.spans.rows[at] as { start: string; end: string };
      if (span.end >= oldest && span.start <= newest) touched.push(span);
    }
    answer[library.spans.field] = touched;
  }
  return answer;
}

/** A saved workout as the phone keeps it: what the save sent, under the id it was answered with. */
interface KeptWorkout {
  id: string;
  name: string;
  exercises: { sets: unknown[] }[];
  groups: unknown[];
}

/**
 * Keeps what a workout write sent, so the phone reads the workout back. A save is answered with
 * the id the phone gives it, and that id then reads as the saved workout and is listed beside the
 * others; a rename changes the name the read and the list give for its workout. A method that is
 * not one of those writes is left alone. The demo phone answers every save with one id, so a
 * second save replaces the first.
 *
 * It changes the script it is given, which the page holds for its own visit, so `instrument` runs
 * it there too. It holds no nested function, since a bundler's name-keeping wrapper would reach
 * the page as an undefined reference, and a list row's clock is 0 because the list shows no date
 * and a demo phone keeps none.
 */
export function keepWrite(
  script: Pick<Script, 'results' | 'byActivity'>,
  method: string,
  params: Record<string, unknown> | undefined,
  answer: unknown
): void {
  if (!params) return;
  if (!script.byActivity) script.byActivity = {};
  const reads = script.byActivity;
  if (!reads['strength.workout']) reads['strength.workout'] = {};
  const byId = reads['strength.workout'] as Record<string, { workout: KeptWorkout }>;
  const listing = script.results['strength.workouts'] as
    { workouts: { id: string; name: string; [field: string]: unknown }[] } | undefined;
  if (method === 'strength.saveWorkout') {
    const id = answer && (answer as { id?: unknown }).id;
    if (typeof id !== 'string') return;
    const name = String(params.name);
    const exercises = params.exercises as KeptWorkout['exercises'];
    let sets = 0;
    for (let at = 0; at < exercises.length; at++) {
      sets += (exercises[at] as { sets: unknown[] }).sets.length;
    }
    byId[id] = { workout: { id, name, exercises, groups: params.groups as unknown[] } };
    if (listing) {
      const kept = listing.workouts.filter((row) => row.id !== id);
      kept.push({
        id,
        name,
        exerciseCount: exercises.length,
        setCount: sets,
        lastUsedAt: null,
        createdAt: 0,
      });
      listing.workouts = kept;
    }
  } else if (method === 'strength.renameWorkout') {
    const id = String(params.id);
    const name = String(params.name);
    const held = byId[id];
    if (!held) return;
    held.workout.name = name;
    if (listing) {
      for (let at = 0; at < listing.workouts.length; at++) {
        if (listing.workouts[at].id === id) listing.workouts[at].name = name;
      }
    }
  }
}

/**
 * What the phone's hello answers, derived from the protocol and the methods the
 * script gives it. It is the only place the hello is written, so the methods a
 * phone lists and the protocol it names cannot disagree.
 */
export function helloOf(
  script: Pick<Script, 'protocol' | 'methods' | 'device'>
): FfiLinkHelloAnswer {
  const protocol = script.protocol ?? PAGE_PROTOCOL;
  return {
    protocol,
    minProtocol: protocol,
    maxProtocol: protocol,
    app: 'test',
    methods: [...script.methods],
    device: script.device ?? null,
    direct: null,
    directOthers: [],
  };
}

/**
 * What the phone answers one ask with: `{ result }`, or `{ error }` for an ask the phone refuses.
 * A method with rows by entity answers an entity it holds from its row, and an entity it does not
 * hold with an error, as the engine answers an id it has no record of. A method with no rows, or an
 * ask that names no entity, takes the method's default.
 *
 * `instrument` embeds this function's source in the page, so it holds no nested function: a
 * bundler's name-keeping wrapper would reach the page as an undefined reference.
 */
export function answerAsk(
  script: Pick<Script, 'results' | 'byActivity' | 'windowed'>,
  method: string,
  params: Record<string, unknown> | undefined
): { result: unknown; error?: undefined } | { error: string; result?: undefined } {
  // The entity an ask names: an activity, a route group, a section or an exercise category.
  const keys = ['id', 'groupId', 'sectionId', 'exerciseCategory'];
  let key = '';
  for (let at = 0; params && at < keys.length; at++) {
    if (params[keys[at]] !== undefined) {
      key = String(params[keys[at]]);
      break;
    }
  }
  // A method answered in another shape for an ask that wants it keeps those rows beside its own, under `method#packed`.
  const byActivity = script.byActivity;
  const rows = !byActivity
    ? undefined
    : params && params.packed && byActivity[method + '#packed']
      ? byActivity[method + '#packed']
      : byActivity[method];
  if (rows && key !== '') {
    if (Object.prototype.hasOwnProperty.call(rows, key)) return { result: rows[key] };
    return { error: 'no ' + method + ' for ' + key };
  }
  const windowed = script.windowed;
  if (windowed && windowed.feed && method === 'feed.page') {
    return { result: feedPageFor(windowed.feed, params || {}) };
  }
  if (windowed && windowed.routes && method === 'routes.screen') {
    return { result: routesScreenFor(windowed.routes, params || {}) };
  }
  if (windowed && windowed.picker && method === 'strength.picker') {
    return { result: pickerFor(windowed.picker, params || {}) };
  }
  if (windowed && windowed.compare && method === 'compare.series') {
    return { result: compareSeriesFor(windowed.compare, params || {}) };
  }
  if (windowed && windowed.days && windowed.days[method]) {
    return { result: daysFor(windowed.days[method] as DaysLibrary, params || {}) };
  }
  // An estimate of a selection answers the selection's share of the library's rides and bytes.
  const named = params && Array.isArray(params.keys) ? params.keys.length : 0;
  if (method === 'export.estimate' && named > 0) {
    const whole = script.results[method] as { rides: number; bytes: number };
    const rides = Math.min(whole.rides, named);
    return {
      result: { rides, bytes: Math.round((whole.bytes / Math.max(1, whole.rides)) * rides) },
    };
  }
  return { result: script.results[method] };
}

/**
 * A `Date` that reads `now` when the page opens and runs on from there, so a library with fixed
 * dates is never older than its recency windows allow.
 */
function clockOf(now: number): string {
  return `
  (function() {
    var RealDate = Date;
    var shift = ${now} - RealDate.now();
    function ShiftedDate() {
      if (!new.target) return new ShiftedDate().toString();
      if (arguments.length === 0) return new RealDate(RealDate.now() + shift);
      return new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(arguments))))();
    }
    ShiftedDate.prototype = RealDate.prototype;
    ShiftedDate.now = function() { return RealDate.now() + shift; };
    ShiftedDate.parse = RealDate.parse;
    ShiftedDate.UTC = RealDate.UTC;
    window.Date = ShiftedDate;
  })();`;
}

/**
 * Installed before the page's first script. It replaces `WebSocket` with a
 * relay that plays the script, `RTCPeerConnection` with a connection whose
 * channel answers from the script, and the page's random bytes with fixed
 * ones, so the proof the phone must give is known beforehand.
 *
 * The hello answer is `helloOf` whatever `results` holds for it, and replies
 * are text messages before `FRAMED_FROM`, as the engine sent them at that version.
 */
export function instrument(script: Script): string {
  const hello = helloOf(script);
  const served: Script = { ...script, results: { ...script.results, 'link.hello': hello } };
  const framed = hello.protocol >= FRAMED_FROM;
  return `${script.now === undefined ? '' : clockOf(script.now)}
(function() {
  var script = ${JSON.stringify(served)};
  var framed = ${framed};
  var inviteRoom = ${JSON.stringify(INVITE_ROOM)};
  var fake = window.__fake = { sockets: [], peers: [], statuses: [], violations: [], statusPolls: 0, refused: {} };

  var getRandomValues = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = function(bytes) {
    if (bytes.length === 16) return bytes.fill(1);
    if (bytes.length === 32) return bytes.fill(2);
    return getRandomValues(bytes);
  };

  document.addEventListener('securitypolicyviolation', function(event) {
    fake.violations.push(event.violatedDirective + ' ' + event.blockedURI);
  });

  new MutationObserver(function() {
    var status = document.getElementById('status');
    var text = status ? status.textContent : null;
    if (text && fake.statuses[fake.statuses.length - 1] !== text) fake.statuses.push(text);
  }).observe(document, { subtree: true, childList: true, characterData: true });

  var feedPageFor = ${feedPageFor.toString()};
  var routesScreenFor = ${routesScreenFor.toString()};
  var pickerFor = ${pickerFor.toString()};
  var floatsText = ${floatsText.toString()};
  var compareSeriesFor = ${compareSeriesFor.toString()};
  var daysFor = ${daysFor.toString()};
  var answerAsk = ${answerAsk.toString()};
  var keepWrite = ${keepWrite.toString()};

  function FakeChannel() {
    this.readyState = 'connecting';
    this.sent = [];
    this.onopen = this.onclose = this.onmessage = null;
  }
  FakeChannel.prototype.open = function() {
    this.readyState = 'open';
    if (this.onopen) this.onopen();
  };
  FakeChannel.prototype.close = function() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    if (this.onclose) this.onclose();
  };
  FakeChannel.prototype.send = function(text) {
    // An upload's bytes go as binary frames, which the scripted phone takes and answers nothing.
    if (typeof text !== 'string') return;
    var ask = JSON.parse(text);
    this.sent.push(ask);
    if ((script.silent || []).indexOf(ask.method) !== -1) return;
    var refuse = (script.refuseFirst || []).indexOf(ask.method) !== -1 && !fake.refused[ask.method];
    if (refuse) fake.refused[ask.method] = true;
    var channel = this;
    setTimeout(function() {
      var answer;
      if (refuse) answer = { error: 'refused ' + ask.method };
      else if (ask.method === 'pair.prove') answer = { result: { phoneProof: script.phoneProof, phone: script.invite && script.invite.fingerprint } };
      else if (ask.method === 'pair.status') answer = { result: ++fake.statusPolls < 2 ? 'waiting' : 'confirmed' };
      else if (ask.method === 'heatmap.tile') {
        var key = ask.params.z + '/' + ask.params.x + '/' + ask.params.y;
        answer = { result: { png: (script.tiles || {})[key] || (script.tilesByBase || {})[ask.params.base] || script.anyTile || null } };
      } else answer = answerAsk(script, ask.method, ask.params);
      if (answer.result !== undefined) keepWrite(script, ask.method, ask.params, answer.result);
      var reply = answer.error !== undefined
        ? { id: ask.id, error: answer.error }
        : answer.result === undefined
          ? { id: ask.id, error: 'unknown method ' + ask.method }
          : { id: ask.id, result: answer.result };
      if (!framed) {
        if (channel.onmessage) channel.onmessage({ data: JSON.stringify(reply) });
        return;
      }
      // Cut as the engine does: frames of at most 16 KiB, a 10-byte header each.
      var body = new TextEncoder().encode(JSON.stringify(reply));
      for (var seq = 0, at = 0; seq === 0 || at < body.length; seq++) {
        var chunk = body.subarray(at, at + 16374);
        at += chunk.length;
        var frame = new Uint8Array(10 + chunk.length);
        var view = new DataView(frame.buffer);
        view.setUint8(0, 1);
        view.setUint8(1, at >= body.length ? 2 : 0);
        view.setUint32(2, ask.id);
        view.setUint32(6, seq);
        frame.set(chunk, 10);
        if (channel.onmessage) channel.onmessage({ data: frame.buffer });
      }
    }, script.delayMs || 0);
  };

  function FakePeer() {
    this.iceGatheringState = 'complete';
    this.connectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.channel = null;
    fake.peers.push(this);
  }
  FakePeer.generateCertificate = function() {
    return Promise.resolve({ expires: Date.now() + 1e11 });
  };
  FakePeer.prototype.createDataChannel = function() {
    this.channel = new FakeChannel();
    fake.channel = this.channel;
    return this.channel;
  };
  FakePeer.prototype.createOffer = function() {
    return Promise.resolve({
      type: 'offer',
      sdp: 'v=0\\r\\na=fingerprint:' + script.browserFingerprint.replace(' ', ' ') + '\\r\\n'
    });
  };
  FakePeer.prototype.setLocalDescription = function(description) {
    this.localDescription = description;
    return Promise.resolve();
  };
  FakePeer.prototype.setRemoteDescription = function(description) {
    this.remoteDescription = description;
    var channel = this.channel;
    // The handshake pins the certificate the description names, so a swapped phone cannot open it.
    var swapped = window.localStorage.getItem('__fakeLinkedFingerprint');
    var pinned = /a=fingerprint:(\\S+)/.exec(description.sdp || '');
    if (swapped && pinned && pinned[1] !== swapped) {
      var peer = this;
      setTimeout(function() {
        peer.connectionState = 'failed';
        if (peer.onconnectionstatechange) peer.onconnectionstatechange();
      }, 0);
      return Promise.resolve();
    }
    if (channel) setTimeout(function() { channel.open(); }, 0);
    return Promise.resolve();
  };
  FakePeer.prototype.getStats = function() {
    return Promise.resolve(new Map(script.stats.map(function(row) { return [row.id, row]; })));
  };
  FakePeer.prototype.addEventListener = function() {};
  FakePeer.prototype.close = function() { this.connectionState = 'closed'; };
  window.RTCPeerConnection = FakePeer;

  var setupEncoder = new TextEncoder();

  function lengthPrefixed(parts) {
    var out = [];
    parts.forEach(function(part) {
      var bytes = setupEncoder.encode(part);
      out.push(bytes.length >>> 24, bytes.length >>> 16, bytes.length >>> 8, bytes.length);
      for (var at = 0; at < bytes.length; at++) out.push(bytes[at]);
    });
    return new Uint8Array(out);
  }

  // The key names the fingerprint the link was made with, so a swapped phone still seals under it.
  function sealedAnswer(answer) {
    var label = setupEncoder.encode('veloq link setup phone');
    var parts = lengthPrefixed([script.browserFingerprint, script.linked.fingerprint]);
    var message = new Uint8Array(label.length + parts.length);
    message.set(label);
    message.set(parts, label.length);
    var subtle = crypto.subtle;
    return subtle.importKey('raw', new Uint8Array(32).fill(2), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      .then(function(key) { return subtle.sign('HMAC', key, message); })
      .then(function(mac) { return subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['encrypt']); })
      .then(function(key) {
        var nonce = getRandomValues(new Uint8Array(12));
        var body = JSON.stringify({ at: Math.floor(Date.now() / 1000), body: JSON.stringify(answer) });
        return subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: setupEncoder.encode('answer') }, key, setupEncoder.encode(body))
          .then(function(sealed) {
            var bytes = new Uint8Array(nonce.length + sealed.byteLength);
            bytes.set(nonce);
            bytes.set(new Uint8Array(sealed), nonce.length);
            var text = '';
            for (var at = 0; at < bytes.length; at++) text += String.fromCharCode(bytes[at]);
            return btoa(text).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
          });
      });
  }

  function FakeSocket(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.onmessage = this.onclose = null;
    fake.sockets.push(this);
    var socket = this;
    var room = url.slice(url.lastIndexOf('/') + 1);
    var phone = room === inviteRoom ? script.invite : script.linked;
    // A test that changes the phone behind a kept link, across a reload, names its fingerprint here.
    var swapped = room === inviteRoom ? null : window.localStorage.getItem('__fakeLinkedFingerprint');
    if (swapped && phone) phone = { fingerprint: swapped };
    this.phone = phone;
    if (phone) setTimeout(function() { socket.receive({ type: 'peer' }); }, 0);
  }
  FakeSocket.prototype.receive = function(message) {
    if (this.readyState === 3 || !this.onmessage) return;
    this.onmessage({ data: JSON.stringify(message) });
  };
  FakeSocket.prototype.send = function(text) {
    var message = JSON.parse(text);
    this.sent.push(message);
    var socket = this;
    if (message.type === 'offer' && this.phone) {
      var answer = {
        type: 'answer',
        sdp: 'v=0\\r\\na=fingerprint:' + socket.phone.fingerprint + '\\r\\n'
      };
      // An offer sealed under the pairing secret is answered sealed, as the phone does.
      if (message.sealed === undefined) {
        setTimeout(function() { socket.receive(answer); }, 0);
      } else {
        sealedAnswer(answer).then(function(sealed) { socket.receive({ type: 'answer', sealed: sealed }); });
      }
    }
  };
  FakeSocket.prototype.close = function() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.onclose) this.onclose();
  };
  window.WebSocket = FakeSocket;
})();
`;
}
