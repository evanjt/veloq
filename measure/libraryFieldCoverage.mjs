// How many activities of a library carry each field a desktop library table
// could filter, sort or show a column for. Reads the activity list from the
// data source with the key and athlete id in the environment, and prints
// counts only: no name, tag text or gear name leaves the process.
//
//   EXPO_PUBLIC_API_KEY=... EXPO_PUBLIC_ATHLETE_ID=... node measure/libraryFieldCoverage.mjs
//   node --env-file=<path to .env> measure/libraryFieldCoverage.mjs

const key = process.env.EXPO_PUBLIC_API_KEY;
const athlete = process.env.EXPO_PUBLIC_ATHLETE_ID;
if (!key || !athlete) {
  console.error('EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID must be set');
  process.exit(2);
}

const today = new Date().toISOString().slice(0, 10);
const url = `https://intervals.icu/api/v1/athlete/${encodeURIComponent(
  athlete
)}/activities?oldest=2000-01-01&newest=${today}`;
const answer = await fetch(url, {
  headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${key}`).toString('base64')}` },
});
if (!answer.ok) {
  console.error(`activities read failed: ${answer.status}`);
  process.exit(1);
}
const activities = await answer.json();

/** The fields a library table could use, by the name the stored body carries. */
const FIELDS = [
  'name',
  'type',
  'description',
  'tags',
  'gear',
  'device_name',
  'icu_rpe',
  'feel',
  'perceived_exertion',
  'session_rpe',
  'commute',
  'trainer',
  'race',
  'sub_type',
  'average_speed',
  'max_speed',
  'average_heartrate',
  'max_heartrate',
  'icu_average_watts',
  'icu_weighted_avg_watts',
  'average_cadence',
  'calories',
  'icu_training_load',
  'icu_intensity',
  'trimp',
  'icu_efficiency_factor',
  'decoupling',
  'average_temp',
  'average_weather_temp',
  'total_elevation_gain',
  'icu_joules',
  'carbs_ingested',
  'source',
  'external_id',
  'paired_event_id',
  'route_id',
  'interval_summary',
  'icu_achievements',
  'start_date_local',
  'timezone',
  'elapsed_time',
  'coasting_time',
  'pool_length',
  'lengths',
  'icu_ftp',
  'icu_weight',
  'athlete_max_hr',
  'lthr',
];

/** Whether a value is one a table would show: not null, empty, false or zero-length. */
const carries = (value) => {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
};

const total = activities.length;
const counts = Object.fromEntries(FIELDS.map((field) => [field, 0]));
const tags = new Map();
const gear = new Set();
const sports = new Map();
const devices = new Set();
const sources = new Map();
let stubs = 0;
let descriptionChars = 0;
for (const activity of activities) {
  for (const field of FIELDS) if (carries(activity[field])) counts[field] += 1;
  for (const tag of activity.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  if (carries(activity.gear)) gear.add(activity.gear.id ?? JSON.stringify(activity.gear));
  if (carries(activity.type)) sports.set(activity.type, (sports.get(activity.type) ?? 0) + 1);
  if (carries(activity.device_name)) devices.add(activity.device_name);
  if (carries(activity.source)) sources.set(activity.source, (sources.get(activity.source) ?? 0) + 1);
  if (!carries(activity.type) && !carries(activity.name)) stubs += 1;
  if (carries(activity.description)) descriptionChars += activity.description.length;
}

const dates = activities.map((a) => a.start_date_local).filter(Boolean).sort();
console.log(`activities ${total}, ${dates[0]?.slice(0, 10)} to ${dates.at(-1)?.slice(0, 10)}`);
console.log(`bytes of the list answer ${JSON.stringify(activities).length}`);
console.log(`rows naming neither sport nor name ${stubs}`);
console.log(`distinct sports ${sports.size}, tags ${tags.size}, gear ${gear.size}, devices ${devices.size}`);
console.log(`sources ${[...sources.values()].sort((a, b) => b - a).join(' / ')} (${sources.size} kinds)`);
console.log(`description characters ${descriptionChars}`);
console.log(
  `sport counts, largest first ${[...sports.values()].sort((a, b) => b - a).join(' ')}`
);
console.log(`tag uses, largest first ${[...tags.values()].sort((a, b) => b - a).join(' ')}`);
console.log('');
console.log('field'.padEnd(26) + 'rows'.padStart(6) + 'share'.padStart(8));
for (const field of [...FIELDS].sort((a, b) => counts[b] - counts[a])) {
  const share = total === 0 ? 0 : (100 * counts[field]) / total;
  console.log(field.padEnd(26) + String(counts[field]).padStart(6) + `${share.toFixed(1)}%`.padStart(8));
}

const known = new Set(FIELDS);
const others = new Map();
for (const activity of activities) {
  for (const [field, value] of Object.entries(activity)) {
    if (!known.has(field) && carries(value)) others.set(field, (others.get(field) ?? 0) + 1);
  }
}
console.log('');
console.log(`other fields carried by at least a tenth of rows: ${[...others]
  .filter(([, count]) => count >= total / 10)
  .map(([field, count]) => `${field} ${count}`)
  .join(', ')}`);

// What a filter on a field outside the metrics columns costs when it is read from the stored
// body: every body in one table, as the library stores them, and one scan that extracts three
// fields from each. Timed on this machine, so it orders the choices and is not a handset figure.
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE bodies (activity_id TEXT PRIMARY KEY, date INTEGER, raw TEXT)');
const insert = db.prepare('INSERT INTO bodies VALUES (?, ?, ?)');
activities.forEach((activity, at) =>
  insert.run(String(activity.id), at, JSON.stringify(activity))
);
const scan = db.prepare(
  `SELECT count(*) AS hits FROM bodies
   WHERE json_extract(raw, '$.device_name') IS NOT NULL
     AND COALESCE(json_extract(raw, '$.icu_intensity'), 0) >= 0
     AND COALESCE(json_extract(raw, '$.trainer'), 0) IN (0, 1)`
);
const runs = [];
for (let run = 0; run < 7; run += 1) {
  const from = performance.now();
  scan.get();
  runs.push(performance.now() - from);
}
runs.sort((a, b) => a - b);
console.log('');
console.log(
  `three json_extract terms over ${total} bodies: median ${runs[3].toFixed(1)} ms, ` +
    `fastest ${runs[0].toFixed(1)} ms, slowest ${runs[6].toFixed(1)} ms`
);
