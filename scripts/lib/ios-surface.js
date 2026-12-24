// What a built iOS app is allowed to do, read from the bundle that ships: the
// entitlements of the app and of each extension, the background modes, the URL
// schemes and the purpose strings it declares. `config/release-surface-ios.json`
// is the reviewed record, one reason per line, and `iosSurfaceProblems` names
// every line the bundle holds that the record does not and every line of the
// record the bundle no longer holds. A bundle signed with `get-task-allow` is
// a development build and is named whatever the record says.
//
// The Android side of the same check is `release-surface.js`. This file also
// judges the signing certificate of an APK from the output of `apksigner`.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { BuildRecordError } = require('./build-record.js');

// Differ with every signing identity, so they cannot be part of a record.
const SIGNING_KEYS = new Set([
  'application-identifier',
  'com.apple.developer.team-identifier',
  'keychain-access-groups',
]);

const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

/** The value of an XML property list: dict, array, string, number or boolean. */
function parsePlist(text) {
  const tokens = [...text.matchAll(/<(\/?)([a-zA-Z]+)\s*(\/?)>([^<]*)/g)];
  let at = 0;
  const value = () => {
    const [, close, tag, selfClose, after] = tokens[at++] ?? [];
    if (close || !tag) throw new BuildRecordError('the property list is malformed');
    if (tag === 'true' || tag === 'false') return tag === 'true';
    if (tag === 'dict' || tag === 'array') {
      const isDict = tag === 'dict';
      const result = isDict ? {} : [];
      if (selfClose) return result;
      while (tokens[at] && !(tokens[at][1] && tokens[at][2] === tag)) {
        if (isDict) {
          const key = tokens[at++];
          if (key[2] !== 'key') throw new BuildRecordError('the property list is malformed');
          at++;
          result[decode(key[4])] = value();
        } else result.push(value());
      }
      at++;
      return result;
    }
    if (selfClose) return '';
    at++;
    if (tag === 'integer' || tag === 'real') return Number(after);
    return decode(after);
  };
  const start = tokens.findIndex(([, , tag]) => tag === 'dict');
  if (start < 0) throw new BuildRecordError('the property list holds no dictionary');
  at = start;
  return value();
}

/** `{ entitlements, backgroundModes, urlSchemes, purposeStrings, getTaskAllow }`. */
function iosSurfaceOf({ info, entitlements, bundleId = null }) {
  const mask = (v) =>
    typeof v === 'string' && bundleId ? v.split(bundleId).join('${bundleId}') : v;
  const lines = [];
  const taskAllow = [];
  for (const [bundle, held] of Object.entries(entitlements)) {
    for (const [key, raw] of Object.entries(held)) {
      if (SIGNING_KEYS.has(key)) continue;
      const shown = JSON.stringify(Array.isArray(raw) ? raw.map(mask) : mask(raw));
      lines.push(`${bundle} ${key}=${shown}`);
      if (key === 'get-task-allow' && raw === true) taskAllow.push(bundle);
    }
  }
  const schemes = (info.CFBundleURLTypes ?? [])
    .flatMap((t) => t.CFBundleURLSchemes ?? [])
    .map(mask);
  return {
    entitlements: [...new Set(lines)].sort(),
    backgroundModes: [...new Set(info.UIBackgroundModes ?? [])].sort(),
    urlSchemes: [...new Set(schemes)].sort(),
    purposeStrings: Object.keys(info)
      .filter((k) => /^NS.+UsageDescription$/.test(k))
      .sort(),
    getTaskAllow: taskAllow,
  };
}

/** Every difference between what the bundle holds and the reviewed record. */
function iosSurfaceProblems(found, reviewed) {
  const problems = found.getTaskAllow.map(
    (b) => `get-task-allow is set on ${b}, a development build`
  );
  for (const [label, held, group] of [
    ['entitlement', found.entitlements, 'entitlements'],
    ['background mode', found.backgroundModes, 'backgroundModes'],
    ['URL scheme', found.urlSchemes, 'urlSchemes'],
    ['purpose string', found.purposeStrings, 'purposeStrings'],
  ]) {
    const known = Object.keys(reviewed[group] ?? {});
    for (const line of held) if (!known.includes(line)) problems.push(`added ${label}: ${line}`);
    for (const line of known) if (!held.includes(line)) problems.push(`gone ${label}: ${line}`);
  }
  return problems;
}

function codesignEntitlements(bundle) {
  return execFileSync('codesign', ['-d', '--entitlements', '-', '--xml', bundle], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * The surface of a `.app` directory. `readEntitlements(bundlePath)` returns the
 * XML entitlements a bundle is signed with, `codesign` unless a caller reads
 * them another way.
 */
function appSurface(app, readEntitlements = codesignEntitlements) {
  const { plistText } = require('./build-record-ios.js');
  const read = (file) => parsePlist(plistText(file));
  const info = read(path.join(app, 'Info.plist'));
  const entitlements = { app: parsePlist(readEntitlements(app)) };
  const plugins = path.join(app, 'PlugIns');
  if (fs.existsSync(plugins)) {
    for (const entry of fs.readdirSync(plugins).sort()) {
      if (entry.endsWith('.appex')) {
        entitlements[entry.replace(/\.appex$/, '')] = parsePlist(
          readEntitlements(path.join(plugins, entry))
        );
      }
    }
  }
  return iosSurfaceOf({ info, entitlements, bundleId: info.CFBundleIdentifier });
}

/** The surface of an `.ipa` or `.app`. */
function iosArtifactSurface(file, readEntitlements) {
  if (/\.app\/?$/i.test(file)) return appSurface(file, readEntitlements);
  if (!/\.ipa$/i.test(file)) throw new BuildRecordError(`${file} is not an .ipa or an .app`);
  if (!fs.existsSync(file)) throw new BuildRecordError(`no ipa at ${file}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ipa-surface-'));
  try {
    execFileSync('unzip', ['-q', file, '-d', dir], { stdio: 'ignore' });
    const payload = path.join(dir, 'Payload');
    const apps = fs.existsSync(payload)
      ? fs.readdirSync(payload).filter((e) => e.endsWith('.app'))
      : [];
    if (apps.length !== 1) {
      throw new BuildRecordError(`${file} holds ${apps.length} apps under Payload/, not one`);
    }
    return appSurface(path.join(payload, apps[0]), readEntitlements);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The SHA-256 digests of the signers `apksigner verify --print-certs` reports. */
function signerDigests(output) {
  return [
    ...output.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([0-9a-fA-F:]+)\s*$/gm),
  ].map((m) => m[1].replace(/:/g, '').toLowerCase());
}

/** The reasons the signers an `apksigner` run reported are not the one release certificate. */
function signerProblems(output, expected) {
  const want = String(expected ?? '')
    .replace(/:/g, '')
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) {
    return ['no release certificate digest is given: expected 64 hexadecimal digits'];
  }
  const found = signerDigests(output);
  if (!found.length) return ['apksigner reported no signing certificate'];
  const problems = found
    .filter((d) => d !== want)
    .map((d) => `signed by certificate ${d}, the release certificate is ${want}`);
  if (found.length > 1) problems.push(`signed by ${found.length} certificates, expected one`);
  return problems;
}

/** Numeric order of dotted build-tools versions, newest first. */
function newestFirst(a, b) {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The `apksigner` to run: the newest under `$ANDROID_HOME/build-tools` (or
 * `$ANDROID_SDK_ROOT`), since a runner puts none of them on PATH, else the
 * bare name for PATH to resolve.
 */
function apkSignerCommand() {
  for (const sdk of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]) {
    if (!sdk) continue;
    const tools = path.join(sdk, 'build-tools');
    let versions = [];
    try {
      versions = fs.readdirSync(tools).sort(newestFirst);
    } catch {
      continue;
    }
    for (const version of versions) {
      const candidate = path.join(tools, version, 'apksigner');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return 'apksigner';
}

/** The signing certificates of an APK, read with `apksigner`. */
function apkSignerOutput(apk) {
  const command = apkSignerCommand();
  try {
    return execFileSync(command, ['verify', '--print-certs', apk], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The PATH this process holds, so a bare name resolves where the lookup above looked.
      env: process.env,
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new BuildRecordError(
        `apksigner was not found under ANDROID_HOME/build-tools or on PATH, so ${apk} was not verified`
      );
    }
    throw new BuildRecordError(`apksigner could not verify ${apk}: ${error.message}`);
  }
}

module.exports = {
  apkSignerOutput,
  iosArtifactSurface,
  iosSurfaceOf,
  iosSurfaceProblems,
  parsePlist,
  signerDigests,
  signerProblems,
};
