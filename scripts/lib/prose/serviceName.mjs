// The data service writes its own name in lower case, and so do we: in the
// locales, the website, the store listings and the Maestro flows that assert
// them, at the start of a sentence as well. Copy drifted to a capital first
// letter in thirteen locales and both web pages, so the whole index is read
// rather than a list of directories.
//
// The all-capitals spelling stays allowed: it is a section label set in
// capitals like every other one, not a spelling of the name.

const NAME = /intervals\.icu/gi;
const LOWER = 'intervals.icu';
const UPPER = LOWER.toUpperCase();

export const rule = {
  name: 'lint:service-name',
  label: 'Service name guard',
  catches:
    'the data service named with a capital first letter in copy, where it writes its name in lower case',
  ok: 'Service name guard: written in lower case throughout the tracked tree.',
  check(ctx) {
    const failures = [];
    for (const [file, bytes] of ctx.tree()) {
      if (bytes.includes(0)) continue;
      ctx
        .text(file, bytes)
        .split('\n')
        .forEach((line, i) => {
          const wrong = (line.match(NAME) ?? []).some((m) => m !== LOWER && m !== UPPER);
          if (wrong) failures.push(`${file}:${i + 1}  ${line.trim()}`);
        });
    }
    return {
      failures,
      headline: [
        `The service writes its name as ${LOWER}, in lower case. ${failures.length} lines:`,
      ],
    };
  },
};
