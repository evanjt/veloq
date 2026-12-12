import { TESTS, linesMatching } from './shared.mjs';

// The engine's open creates the database and its journal files, and a file
// opened outside `openLibrary` is never marked out of the iOS device backup.
export default {
  catches: 'an engine open that leaves the library in the iOS device backup',
  pathspec: ['src'],
  check(sources) {
    const OWNER = 'src/shared/storage/routeDbLocation.ts';
    if (!sources.has(OWNER)) return [`${OWNER}  is gone: it owns the library open`];
    const out = [];
    for (const [file, text] of sources) {
      if (file === OWNER || !/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      out.push(...linesMatching(file, text, /^(?!\s*(?:\/\/|\*|\/\*)).*\.initWithPath\s*\(/));
    }
    return out;
  },
  fix: 'open the library with openLibrary(engine, dbPath) from @/shared/storage/routeDbLocation',
};
