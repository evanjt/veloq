import { TESTS, linesMatching } from './shared.mjs';

const GEOCODING_HOSTS =
  /nominatim\.openstreetmap\.org|photon\.komoot\.(?:io|de)|geocode\.maps\.co|api\.opencagedata\.com|maps\.googleapis\.com\/maps\/api\/geocode|api\.mapbox\.com\/geocoding|geocoding-api\.open-meteo\.com/;

const GEOCODING_PATTERNS = [
  /\b(?:reverseGeocodeAsync|geocodeAsync)\b/,
  GEOCODING_HOSTS,
  /\bfrom\s+['"][^'"]*geocod[^'"]*['"]/i,
];

// One line each pattern has to flag. A pattern that stops matching its own
// probe has been broken by an edit, and would otherwise pass every file.
const GEOCODING_PROBES = [
  'await Location.reverseGeocodeAsync(start);',
  "fetch('https://nominatim.openstreetmap.org/reverse');",
  "import * as geo from '@/shared/geo/geocoding';",
];

// No point leaves the device for a place name: a route or section shows the
// name the athlete typed, else its number. This holds the three ways a
// geocoder comes back: the platform geocoder, a geocoding host named in
// TypeScript or in any engine file, and a TypeScript module of that name. It
// matches the host and not the word, so a comment naming a geocoder's policy
// page stays legal.
export default {
  catches:
    'athlete coordinates sent to a geocoder, through the platform API, a geocoding host in TypeScript or any engine file, or a geocoding module returning',
  pathspec: ['src', 'modules/veloqrs/rust/veloqrs/src'],
  check(sources) {
    const out = [];
    GEOCODING_PATTERNS.forEach((pattern, i) => {
      if (!pattern.test(GEOCODING_PROBES[i]))
        out.push(`pattern ${i} no longer matches its own probe, so it checks nothing`);
    });
    for (const [file, text] of sources) {
      if (TESTS.test(file)) continue;
      if (/^src\/shared\/geo\/[^/]*geocod/i.test(file)) out.push(`${file}  is a geocoding module`);
      if (!/\.(?:tsx?|rs)$/.test(file)) continue;
      for (const pattern of GEOCODING_PATTERNS) {
        out.push(...linesMatching(file, text, pattern));
      }
    }
    return out;
  },
  fix: 'show the typed name or the numbered label; no coordinates are sent for a place name',
};
