// A suite that defines its own `contrastRatio` measures the token and skips the
// compositing `src/__tests__/__shared__/contrast.ts` does for a translucent ink
// or a style opacity, so a colour that fails on screen passes the local copy.
// Every suite imports the shared helper instead.

const DEFINITION =
  /^\s*(?:export\s+)?(?:function\s+contrastRatio\w*\s*\(|const\s+contrastRatio\w*\s*=)/;

export default {
  catches:
    'a suite defining its own contrastRatio, which skips the alpha and opacity compositing of the shared helper, so a translucent ink passes the suite and fails on screen',
  pathspec: ['src/__tests__'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || file.includes('/__shared__/')) continue;
      text.split('\n').forEach((line, i) => {
        if (DEFINITION.test(line)) failures.push(`${file}:${i + 1} defines its own contrast ratio`);
      });
    }
    return failures;
  },
  fix: 'import contrastRatio and composite from @/__tests__/__shared__/contrast',
};
