import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const script = join(__dirname, '../../../scripts/lint-track-preview-owner.mjs');

function check(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'track-preview-owner-'));
  for (const [rel, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), source);
  }
  try {
    execFileSync('node', [script, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    return { failed: false, output: '' };
  } catch (error) {
    const failure = error as { stderr?: Buffer };
    return { failed: true, output: failure.stderr?.toString() ?? '' };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const owner = {
  'src/shared/ui/TrackPreview.tsx':
    "import Svg, { Polyline } from 'react-native-svg';\nexport const TrackPreview = () => null;\n",
};

it('passes a tree whose only coordinate polyline is the thumbnail and whose other drawings are not polylines', () => {
  const result = check({
    ...owner,
    'src/features/orchard/Chart.tsx': "import Svg, { Path, Rect } from 'react-native-svg';\n",
    'src/features/maps/Overlay.tsx': "import { Polyline } from 'react-native-svg';\n",
    'src/__tests__/Orchard.test.tsx': "import { Polyline } from 'react-native-svg';\n",
  });
  expect(result).toEqual({ failed: false, output: '' });
});

it.each([
  "import Svg, { Polyline } from 'react-native-svg';",
  "import { Rect, Polyline as Trace } from 'react-native-svg';",
  "import {\n  Rect,\n  Polyline,\n} from 'react-native-svg';",
])('refuses %s outside the thumbnail and names the file and line', (line) => {
  const result = check({ ...owner, 'src/features/orchard/Trail.tsx': `export {};\n${line}\n` });
  expect(result.failed).toBe(true);
  expect(result.output).toContain('src/features/orchard/Trail.tsx:2');
  expect(result.output).toContain('TrackPreview');
});

it('refuses a tree with no thumbnail', () => {
  const result = check({ 'src/features/orchard/Trail.tsx': 'export {};\n' });
  expect(result.failed).toBe(true);
});
