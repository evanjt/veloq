import { TESTS, linesMatching } from './shared.mjs';

// `router.back()` on a screen with nothing beneath it, as one a cold link or a
// replace left as the stack root, dispatches a pop nothing handles, so the
// control gives a haptic and the screen stays. `goBack` goes to the Feed then.
export default {
  catches:
    'a back or close control that does nothing on a screen with no history, because it pops past the owner that falls back to the Feed',
  pathspec: ['src'],
  check(sources) {
    const OWNER = 'src/shared/app/navigation.ts';
    if (!sources.has(OWNER)) return [`${OWNER}  is gone: it owns the root-safe back`];
    const out = [];
    for (const [file, text] of sources) {
      if (file === OWNER || !/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      out.push(...linesMatching(file, text, /^(?!\s*(?:\/\/|\*|\/\*)).*\brouter\.back\b/));
    }
    return out;
  },
  fix: 'leave the screen with goBack from @/shared/app/navigation',
};
