// The site's security contact file, `/.well-known/security.txt`, as RFC 9116 describes it. The
// site build writes it with an Expires date about eleven months after the build, and the daily
// live check reads the published file back and refuses one whose date is near or past.
//
// The date is written from the build, not kept in the tree, so it moves only when the site is
// built. A site that is not rebuilt for eleven months therefore publishes a lapsed date, which
// the check reports. RFC 9116 asks for an Expires less than a year ahead for that reason.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SECURITY_CONTACT = 'mailto:developer@veloq.fit';
export const SECURITY_POLICY = 'https://veloq.fit/security/';
export const SECURITY_CANONICAL = 'https://veloq.fit/.well-known/security.txt';
const EXPIRY_MONTHS = 11;
const MARGIN_MS = 30 * 24 * 60 * 60 * 1000;

/** The file's text for a site built at `builtAt`. */
export function securityTxt(builtAt) {
  const expires = new Date(builtAt);
  expires.setUTCMonth(expires.getUTCMonth() + EXPIRY_MONTHS);
  return [
    `Contact: ${SECURITY_CONTACT}`,
    `Expires: ${expires.toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    `Policy: ${SECURITY_POLICY}`,
    `Canonical: ${SECURITY_CANONICAL}`,
    'Preferred-Languages: en',
    '',
  ].join('\n');
}

/** Writes `<out>/.well-known/security.txt` for a site built at `builtAt`. */
export function writeWellKnown(out, builtAt) {
  mkdirSync(join(out, '.well-known'), { recursive: true });
  writeFileSync(join(out, '.well-known/security.txt'), securityTxt(builtAt));
}

/** The fields of a security.txt by name. RFC 9116 names are case-insensitive. */
function fieldsOf(text) {
  const fields = new Map();
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at === -1) continue;
    const name = line.slice(0, at).trim().toLowerCase();
    if (!fields.has(name)) fields.set(name, line.slice(at + 1).trim());
  }
  return fields;
}

/**
 * Whether a published file is fit to serve at `now`: it names a contact and an Expires that is
 * a date at least a month away. Returns `{ ok: true }` or `{ ok: false, reason }`.
 */
export function checkSecurityTxt(text, now) {
  const fields = fieldsOf(text);
  if (!fields.get('contact')) return { ok: false, reason: 'no Contact line' };
  const raw = fields.get('expires');
  if (!raw) return { ok: false, reason: 'no Expires line' };
  const expires = new Date(raw).getTime();
  if (Number.isNaN(expires)) return { ok: false, reason: `Expires is not a date: ${raw}` };
  if (expires <= now.getTime()) return { ok: false, reason: `expired on ${raw}` };
  if (expires - now.getTime() < MARGIN_MS) {
    return { ok: false, reason: `expires within a month, on ${raw}` };
  }
  return { ok: true };
}
