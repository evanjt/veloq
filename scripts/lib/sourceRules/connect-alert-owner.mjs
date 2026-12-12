import { linesMatching } from './shared.mjs';

// The connect page says a failure through `Alert` in `web/connect/ui/`, which pairs the error
// tone with a mark and announces it. A page that writes `role="alert"` itself draws its refusal
// as plain text, unlike a failed read.
const KIT = 'web/connect/ui/';
const ALERT = /role\s*=\s*["{'`]+alert\b/;

export default {
  catches:
    'a refusal drawn as plain muted text with no tone or icon, because a page wrote role="alert" itself instead of using Alert from web/connect/ui',
  pathspec: ['web/connect'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx') || file.startsWith(KIT)) continue;
      failures.push(...linesMatching(file, text, ALERT));
    }
    return failures;
  },
  fix: 'use Alert from web/connect/ui/, which pairs the error tone with a mark and announces it',
};
