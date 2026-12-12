import { linesMatching, named } from './shared.mjs';

const COVERAGE_HOOKS = [
  'src/shared/native/useRangeCoverage.ts',
  'src/shared/native/useLibraryCoverage.ts',
];

// The coverage hooks key their read on the reader the body calls. A
// subscription trigger beside a separately memoised read went stale.
export default {
  catches: 'a coverage hook reading around a subscription trigger, which goes stale after a sync',
  pathspec: COVERAGE_HOOKS,
  check(sources) {
    const out = named(sources, COVERAGE_HOOKS);
    for (const file of COVERAGE_HOOKS) {
      const text = sources.get(file);
      if (text === undefined) continue;
      if (!text.includes('useEngineRead(['))
        out.push(`${file}  does not read through useEngineRead`);
      out.push(...linesMatching(file, text, /useEngineSubscription\(\[/));
    }
    return out;
  },
  fix: 'read through useEngineRead with the reader as the dependency, not a subscription trigger',
};
