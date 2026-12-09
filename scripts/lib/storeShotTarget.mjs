import { join } from 'node:path';

// A shot name is the stem the flow gives it: digits, a dash, lowercase words.
// Anything else is refused so a request cannot name a path outside the folder.
const SHOT = /^\/shot\/(\d{2}-[a-z]+)$/;

/** The file a `/shot/NAME` request writes under `dir`, or null for any other path. */
export function shotTarget(urlPath, dir) {
  const match = SHOT.exec(urlPath ?? '');
  return match ? join(dir, `${match[1]}.png`) : null;
}
