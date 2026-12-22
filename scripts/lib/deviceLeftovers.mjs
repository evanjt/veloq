// What a phone still holds after Delete library, judged against an allowlist.
//
// The write inventory lists what the app means to write. This judges what is there: every path
// and settings key that the allowlist does not name, with a reason, is a leftover, and so is any
// file whose bytes carry a marker the seeded athlete was given. A marker is a weak witness,
// since a name inside a zip, a FIT file or a sealed object does not appear as text, so the
// allowlist is the strict part and the marker finds what the allowlist let through by a wide
// pattern.

/** A glob where `*` matches within one path segment and `**` matches across segments. */
export function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      source += '.*';
      i += 1;
    } else if (c === '*') source += '[^/]*';
    else source += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/** Refuse an allowlist entry with no reason, so an entry is a claim somebody can read. */
function checkedEntries(entries, field) {
  return entries.map((entry) => {
    if (typeof entry[field] !== 'string' || entry[field] === '') {
      throw new Error(`allowlist entry without ${field}: ${JSON.stringify(entry)}`);
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
      throw new Error(`allowlist entry without a reason: ${entry[field]}`);
    }
    return entry;
  });
}

/**
 * @param {object} listing
 * @param {string[]} listing.files Every file left, as a path.
 * @param {string[]} listing.settingsKeys Every key left in the settings table and preference files.
 * @param {Record<string, Uint8Array | string>} [listing.contents] The bytes of a file by path.
 * @param {object} rules
 * @param {{path: string, reason: string}[]} rules.paths Paths that may remain, as globs.
 * @param {{key: string, reason: string}[]} rules.keys Settings keys that may remain, as globs.
 * @param {string[]} rules.markers The rare names and coordinates the seeded athlete carried.
 * @param {string[]} [rules.markerExempt] Path globs kept by decision that hold a marker.
 * @returns {{kind: 'path' | 'key' | 'marker', subject: string}[]}
 */
export function leftovers(listing, rules) {
  const paths = checkedEntries(rules.paths, 'path').map((e) => globToRegExp(e.path));
  const keys = checkedEntries(rules.keys, 'key').map((e) => globToRegExp(e.key));
  const exempt = (rules.markerExempt ?? []).map(globToRegExp);
  const found = [];
  for (const file of listing.files) {
    if (!paths.some((re) => re.test(file))) found.push({ kind: 'path', subject: file });
  }
  for (const key of listing.settingsKeys) {
    if (!keys.some((re) => re.test(key))) found.push({ kind: 'key', subject: key });
  }
  for (const [file, bytes] of Object.entries(listing.contents ?? {})) {
    if (exempt.some((re) => re.test(file))) continue;
    const text = typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString('latin1');
    const marker = rules.markers.find((m) => m !== '' && text.includes(m));
    if (marker !== undefined) found.push({ kind: 'marker', subject: file });
  }
  return found;
}
