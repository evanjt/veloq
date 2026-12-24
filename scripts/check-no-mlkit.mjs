// The privacy page and store declarations deny analytics SDKs, and ML Kit sends diagnostics.
import { readFileSync } from 'node:fs';

const app = JSON.parse(readFileSync('app.json', 'utf8'));
const plugins = app.expo.plugins ?? [];
const camera = plugins.find((p) => Array.isArray(p) && p[0] === 'expo-camera');
const problems = [];
if (!camera || camera[1]?.barcodeScannerEnabled !== false) {
  problems.push('the expo-camera plugin must set barcodeScannerEnabled to false');
}
if (!plugins.includes('./src/plugins/with-android-no-document-scanner')) {
  problems.push('the with-android-no-document-scanner plugin must be listed');
}
if (problems.length) {
  console.error(`ML Kit would ship in the Android build:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
