#!/usr/bin/env node
// Build the connect page from web/connect/ into site/dist/connect/.
//
// Every script and style is named by a hash of its content, and the page is
// the template with those names written in. A file name is never reused for
// different bytes, so a browser holding a cached file from one deploy cannot
// pair it with a file from another. The output directory is emptied first, so
// nothing from an earlier build stays in it.
//
// The scripts are built first and the stylesheets after them, so each of the
// component kit's stylesheets keeps only the rules for classes the built scripts
// name (`lib/kitSheet.mjs`). Each file under `web/connect/sheets/` is built to a
// stylesheet of its own, which the page's `deferred-sheets` block names and the
// page or component that reads it adds with its own script.
//
// The page speaks every locale the app does. Each supported locale gets one
// chunk, `locales/<tag>-<hash>.json`, holding only the namespaces listed in
// `web/connect/namespaces.json`, with the locale's fallback chain already
// merged in so the page fetches one file. The page names the chunks in an
// inline data block.
//
// The page speaks a range of protocol versions (`web/connect/methods.json`
// names the newest and the oldest). The build is also published, whole, at
// `v<newest>/`, and every page in `web/connect/kept.json` is built from its
// commit at its own path, so a page for an older range stays online after the
// current one moves on. `builds.json` lists each build with the versions it
// speaks, which is how the current page finds an older one for a phone below
// its range.
//
// Usage: node scripts/build-connect-page.mjs [--root <repo>] [--out <dir>] [--plain] [--relay <origin>]
//
// `--out` defaults to `site/dist/connect` under the root, where `site/build.mjs` puts it. `--plain` writes the page
// alone, which is how a kept page is built from its own commit. The build also
// writes `schema.json`, the link's JSON Schema, beside the page and in the
// versioned directory, which is where the API reference links it.
//
// The build also writes `sw.js`, a service worker that keeps the files the first open needs, so
// a page loaded once runs with its site down. `--relay` builds the page against a relay of the
// host's own: the policy and the page's `veloq-relay` tag both name it. The page for a host of
// one's own is packaged by `scripts/package-connect-page.mjs`.
//
// The map renderer is not bundled: it is the app's own vendored copy, a UMD
// build that sets a global, so it is copied from the basemap assets under a
// name carrying its hash and loaded as a classic script before the page's
// module. Its stylesheet and licence go beside it. The copies are refused
// unless they are the bytes `maplibreRenderer.generated.ts` pins, so the page's
// renderer is the one the app ships and a bump is one commit for both.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, transform } from 'esbuild';

import { gitFreeEnv } from './lib/indexedSources.mjs';
import { licenceNotices } from './lib/licenceNotices.mjs';
import { kitClasses, narrowKitSheet } from './lib/kitSheet.mjs';
import { ttfToWoff2 } from './lib/woff2.mjs';

const SOURCE = 'web/connect';
const SCHEMA_INPUT = 'methods.json';
const KEPT = 'kept.json';
const BUILDS = 'builds.json';
/** What a kept page is built from at its commit: the page, its scripts and what it imports. */
const KEPT_SOURCES = [
  SOURCE,
  'scripts',
  'src',
  'modules/veloqrs/src',
  'modules/veloqrs/assets/basemap',
  'assets/fonts',
];
/** Where the template reaches the shared icon, one directory above the page. */
const ICON = 'href="../icon.png"';
const TEMPLATE = 'index.html';
/** The link's JSON Schema, which the API reference links beside the page. */
const SCHEMA_DOCUMENT = 'schema.json';
/** Copied beside the output unchanged: the vendored encoder's licence. */
const NOTICES = ['qr.LICENSE.txt'];
/** The licences of the `node_modules` packages the bundle was built from, written beside the page. */
const PACKAGE_NOTICES = 'THIRD_PARTY_NOTICES.txt';
/**
 * The faces the stylesheet names as WOFF2. Each is the app's TrueType file in `assets/fonts/`,
 * encoded when the bundler reaches it, so the source tree keeps only the TrueType files.
 */
const FACE_EXTENSION = /\.woff2$/;
const FACE_TRUETYPE = (path) => path.replace(FACE_EXTENSION, '.ttf');
/** The app's font licence, copied beside the faces the stylesheet names. */
const FONT_LICENCE = { source: 'assets/fonts/Manrope-OFL.txt', name: 'Manrope.LICENSE.txt' };
/** The body drawing's licence, copied beside the page whose figure draws those shapes. */
const BODY_LICENCE = {
  source: 'node_modules/react-native-body-highlighter/LICENSE',
  name: 'body-highlighter.LICENSE.txt',
};
/** The template's own names for what it loads, replaced by the built names. */
const ENTRIES = ['boot.ts', 'connect.css'];
const STYLE = /\.css$/;
/** The component kit's own stylesheets, each narrowed to the classes the built scripts name. */
const KIT_STYLES =
  /[\\/]node_modules[\\/]@mantine[\\/][^\\/]+[\\/]styles(?:[\\/][^\\/]+)?\.layer\.css$/;
/**
 * Stylesheets a deferred page or component adds to the page with its own script, rather than the
 * first open carrying them. Each `.css` file here is one, named in the template's
 * `deferred-sheets` block by its file name without the extension.
 */
const SHEETS = 'sheets';
const SHEET_MANIFEST = /<script type="application\/json" id="deferred-sheets">\s*<\/script>/;
/** Where the app keeps the renderer, and the module that pins its version and hashes. */
const RENDERER_DIR = 'modules/veloqrs/assets/basemap';
const RENDERER_PIN = 'src/features/maps/assets/maplibreRenderer.generated.ts';
/**
 * The renderer's files, the key each has in the template's `renderer-files` block, and the pin's
 * name for each. The page adds both to itself when its first map mounts.
 */
const RENDERER_FILES = [
  { key: 'script', pin: 'MAPLIBRE_GL_JS', stem: 'maplibre', extension: 'js' },
  { key: 'stylesheet', pin: 'MAPLIBRE_GL_CSS', stem: 'maplibre', extension: 'css' },
];
const RENDERER_MANIFEST = /<script type="application\/json" id="renderer-files">\s*<\/script>/;
const RENDERER_LICENCE = { source: 'renderer/LICENSE.txt', stem: 'maplibre.LICENSE' };
/** The relay the deployed page names, in its content security policy and its `veloq-relay` tag. */
const DEPLOYED_RELAY = 'https://auth.veloq.fit';
const RELAY_ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?$/;
/** The service worker's source, written beside the page as `sw.js` under a name that never changes. */
const WORKER = { source: 'sw.ts', name: 'sw.js' };
const NAMESPACES = 'namespaces.json';
const DEFERRED_NAMESPACES = 'deferredNamespaces.json';
const LOCALES = 'src/i18n/locales';
const MANIFEST = /<script type="application\/json" id="locale-chunks">\s*<\/script>/;
const DEFERRED_MANIFEST =
  /<script type="application\/json" id="deferred-locale-chunks">\s*<\/script>/;

function argument(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

/** The built file name for each entry, keyed by the entry's source name. */
function builtNames(metafile, root) {
  const names = new Map();
  for (const [output, meta] of Object.entries(metafile.outputs)) {
    if (!meta.entryPoint) continue;
    names.set(basename(meta.entryPoint), basename(output));
  }
  for (const entry of ENTRIES) {
    if (!names.has(entry)) throw new Error(`the build made nothing for ${entry} under ${root}`);
  }
  return names;
}

/** The bundler's plugin that serves each `.woff2` face from the TrueType file beside it. */
function woff2Faces() {
  return {
    name: 'woff2-faces',
    setup(build) {
      build.onResolve({ filter: /\/assets\/fonts\/[^/]+\.woff2$/ }, (args) => ({
        path: resolve(args.resolveDir, args.path),
        namespace: 'woff2-face',
      }));
      build.onLoad({ filter: /.*/, namespace: 'woff2-face' }, (args) => ({
        contents: ttfToWoff2(readFileSync(FACE_TRUETYPE(args.path))),
        loader: 'file',
      }));
    },
  };
}

/** The faces the template preloads, the two the first screen draws, as the template names them. */
const PRELOADED_FACES = ['Manrope-Regular.woff2', 'Manrope-SemiBold.woff2'];

/** The built name of each face the bundler wrote, keyed by the name the template and CSS use. */
function faceNames(metafile) {
  const names = new Map();
  for (const [output, meta] of Object.entries(metafile.outputs)) {
    for (const input of Object.keys(meta.inputs)) {
      const face = /^woff2-face:.*\/([^/]+\.woff2)$/.exec(input);
      if (face) names.set(face[1], basename(output));
    }
  }
  return names;
}

/** The template with each preloaded face's source name replaced by its built name. */
function withFaceNames(template, names) {
  let page = template;
  for (const face of PRELOADED_FACES) {
    if (!page.includes(`href="${face}"`)) throw new Error(`${TEMPLATE} does not preload ${face}`);
    if (!names.has(face)) throw new Error(`the build made no WOFF2 face for ${face}`);
    page = page.replace(`href="${face}"`, `href="${names.get(face)}"`);
  }
  return page;
}

/** The template with each entry's source name replaced by its built name. */
function withBuiltNames(template, names) {
  let page = template;
  for (const entry of ENTRIES) {
    const attribute = new RegExp(`\\b(src|href)="${entry.replace('.', '\\.')}"`);
    if (!attribute.test(page)) throw new Error(`${TEMPLATE} does not load ${entry}`);
    page = page.replace(attribute, `$1="${names.get(entry)}"`);
  }
  return page;
}

function pinned(pin, name) {
  const found = new RegExp(`export const ${name} = '([^']+)'`).exec(pin);
  if (!found) throw new Error(`${RENDERER_PIN} does not pin ${name}`);
  return found[1];
}

/** A content hash in the shape esbuild names its files with: eight upper-case characters. */
const nameHash = (bytes) =>
  createHash('sha256').update(bytes).digest('hex').slice(0, 8).toUpperCase();

/**
 * The renderer's files read from the app's assets, each with the name the page
 * gets it under. Throws when a file is missing or is not the pinned bytes.
 */
function rendererFiles(root) {
  const pin = readFileSync(join(root, RENDERER_PIN), 'utf8');
  const files = RENDERER_FILES.map((file) => {
    const asset = pinned(pin, `${file.pin}_FILE`);
    const path = join(root, RENDERER_DIR, asset);
    if (!existsSync(path)) throw new Error(`${RENDERER_DIR}/${asset} is missing`);
    const bytes = readFileSync(path);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== pinned(pin, `${file.pin}_SHA256`)) {
      throw new Error(`${RENDERER_DIR}/${asset} is not the bytes ${RENDERER_PIN} pins`);
    }
    return {
      key: file.key,
      name: `${file.stem}-${nameHash(bytes)}.${file.extension}`,
      bytes,
    };
  });
  const licencePath = join(root, RENDERER_DIR, RENDERER_LICENCE.source);
  if (!existsSync(licencePath)) {
    throw new Error(`${RENDERER_DIR}/${RENDERER_LICENCE.source} is missing`);
  }
  const licence = readFileSync(licencePath);
  files.push({
    key: null,
    name: `${RENDERER_LICENCE.stem}-${nameHash(licence)}.txt`,
    bytes: licence,
  });
  return files;
}

/** The template with the built names of the renderer's files written into its manifest block. */
function withRendererNames(page, files) {
  if (!RENDERER_MANIFEST.test(page)) throw new Error(`${TEMPLATE} has no renderer-files block`);
  const names = Object.fromEntries(files.filter((file) => file.key).map((f) => [f.key, f.name]));
  return page.replace(
    RENDERER_MANIFEST,
    () => `<script type="application/json" id="renderer-files">${JSON.stringify(names)}</script>`
  );
}

/**
 * The bundler's plugin that loads each kit stylesheet minified and narrowed to `used`. Scripts that
 * name no kit class would leave every kit rule out, so the build refuses them.
 */
function narrowedKit(used) {
  if (used.size === 0) throw new Error('the built scripts name no class of the component kit');
  return {
    name: 'narrowed-kit',
    setup(build) {
      build.onLoad({ filter: KIT_STYLES }, async (args) => {
        const { code } = await transform(readFileSync(args.path, 'utf8'), {
          loader: 'css',
          minify: true,
        });
        return { contents: narrowKitSheet(code, used), loader: 'css' };
      });
    },
  };
}

/** The source of each sheet a deferred page or component adds with its own script. */
function sheetSources(source) {
  const dir = join(source, SHEETS);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => STYLE.test(name))
    .sort()
    .map((name) => join(SOURCE, SHEETS, name));
}

/** The built name of each deferred sheet, keyed by its source name's stem. */
function sheetNames(metafile) {
  const names = {};
  for (const [output, meta] of Object.entries(metafile.outputs)) {
    const entry = meta.entryPoint?.split('\\').join('/');
    if (!entry?.startsWith(`${SOURCE}/${SHEETS}/`) || !STYLE.test(output)) continue;
    names[basename(entry).replace(STYLE, '')] = basename(output);
  }
  return names;
}

/** The template with the built names of the deferred sheets written into its block. */
function withSheetNames(page, names) {
  if (!SHEET_MANIFEST.test(page)) throw new Error(`${TEMPLATE} has no deferred-sheets block`);
  return page.replace(
    SHEET_MANIFEST,
    () => `<script type="application/json" id="deferred-sheets">${JSON.stringify(names)}</script>`
  );
}

/**
 * The app's theme index reaches react-native, which a browser does not have, so
 * the specifier `@/theme` resolves to the part of it the page's map styles read.
 */
/**
 * The page reads the method manifest for what each read it keeps declares: its
 * hold, the arguments that carry the present, the domains it depends on and the item it is about. The
 * manifest also carries every method's documentation and every live read and
 * write, which the page's copy never keeps, so the page bundles the
 * declarations of the held and stored reads and nothing else.
 */
function methodDeclarations() {
  return {
    name: 'method-declarations',
    setup(build) {
      build.onLoad({ filter: /[\\/]web[\\/]connect[\\/]methods\.json$/ }, (args) => {
        const { methods, ...rest } = JSON.parse(readFileSync(args.path, 'utf8'));
        const declared = methods
          .filter(({ hold }) => hold === 'held' || hold === 'stored')
          .map(({ name, hold, clock, reads, item }) => ({ name, hold, clock, reads, item }));
        return { contents: JSON.stringify({ ...rest, methods: declared }), loader: 'json' };
      });
    },
  };
}

function themeSubset(root) {
  return {
    name: 'theme-subset',
    setup(build) {
      build.onResolve({ filter: /^@\/theme$/ }, () => ({
        path: join(root, SOURCE, 'theme.ts'),
      }));
    },
  };
}

/**
 * The app's formatting module reads react-native, expo-localization and the
 * i18n singleton, none of which a browser has. For that module and the locale
 * helper beside it, and no other importer, those specifiers resolve to the
 * page's own small versions, so an import of the real package from anywhere
 * else still fails the build.
 */
const SHIMMED = [
  { filter: /^veloqrs$/, importers: ['src/shared/format/weight.ts'], shim: 'veloqrs.ts' },
  { filter: /^react-native$/, importers: ['src/shared/format/format.ts'], shim: 'reactNative.ts' },
  {
    filter: /^expo-localization$/,
    importers: ['src/shared/format/format.ts'],
    shim: 'expoLocalization.ts',
  },
  {
    filter: /^@\/i18n$/,
    importers: ['src/shared/format/format.ts', 'src/shared/format/locale.ts'],
    shim: 'appI18n.ts',
  },
  {
    filter: /^@\/i18n\/localeBundles$/,
    importers: ['src/shared/format/locale.ts'],
    shim: 'localeBundles.ts',
  },
];

function appShims(root) {
  return {
    name: 'app-shims',
    setup(build) {
      for (const { filter, importers, shim } of SHIMMED) {
        build.onResolve({ filter }, (args) => {
          // A checkout that links the app's source resolves to its real path, so the
          // importer is matched by the tail that names it.
          if (!importers.some((importer) => args.importer.endsWith(`/${importer}`))) {
            return undefined;
          }
          return { path: join(root, SOURCE, 'shims', shim) };
        });
      }
    },
  };
}

/** The app's supported tags and fallback chains, read from the type module. */
async function localeTables(root) {
  const source = readFileSync(join(root, 'src/i18n/types.ts'), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

function merge(base, over) {
  const result = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const held = result[key];
    const both = [value, held].every((x) => x && typeof x === 'object' && !Array.isArray(x));
    result[key] = both ? merge(held, value) : value;
  }
  return result;
}

/**
 * Two chunks per supported locale: the namespaces the first open reads, and the ones a page reads
 * once it draws (`deferredNamespaces.json`). Each is file name to bytes and tag to chunk path.
 */
async function localeChunks(root) {
  const { SUPPORTED_LOCALES, LOCALE_FALLBACKS } = await localeTables(root);
  const read = (name) => JSON.parse(readFileSync(join(root, SOURCE, name), 'utf8'));
  const carried = read(NAMESPACES);
  const deferredNames = read(DEFERRED_NAMESPACES);
  const stray = deferredNames.filter((name) => !carried.includes(name));
  if (stray.length)
    throw new Error(`${DEFERRED_NAMESPACES} names ${stray.join(', ')} not in ${NAMESPACES}`);
  const first = carried.filter((name) => !deferredNames.includes(name));
  const bundle = (tag) => JSON.parse(readFileSync(join(root, LOCALES, `${tag}.json`), 'utf8'));
  const files = new Map();
  const manifest = {};
  const deferred = {};
  for (const tag of SUPPORTED_LOCALES) {
    const chain = LOCALE_FALLBACKS[tag] ?? [tag, 'en-GB'];
    const resolved = chain.reduceRight((held, each) => merge(held, bundle(each)), {});
    const missing = carried.filter((name) => resolved[name] === undefined);
    if (missing.length) throw new Error(`${tag} has no ${missing.join(', ')} to put in its chunk`);
    for (const [names, into, suffix] of [
      [first, manifest, ''],
      [deferredNames, deferred, '.deferred'],
    ]) {
      const bytes = JSON.stringify(Object.fromEntries(names.map((name) => [name, resolved[name]])));
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
      const name = `${tag}${suffix}-${hash}.json`;
      files.set(name, bytes);
      into[tag] = `locales/${name}`;
    }
  }
  return { files, manifest, deferred };
}

/** Builds the page into `out`; returns the built entry names and esbuild's metafile. */
/**
 * The template with its relay, in the policy and the tag the page reads, changed to `relay`. A
 * host that serves the page itself builds it against its own relay this way.
 */
export function withRelay(page, relay) {
  if (relay === undefined || relay === DEPLOYED_RELAY) return page;
  if (!RELAY_ORIGIN.test(relay)) {
    throw new Error(
      `the relay ${JSON.stringify(relay)} is not an origin like https://relay.example.net`
    );
  }
  const host = relay.replace(/^https?:\/\//, '');
  const socket = `${relay.startsWith('https') ? 'wss' : 'ws'}://${host}`;
  const policy = `wss://auth.veloq.fit ${DEPLOYED_RELAY}`;
  const tag = `<meta name="veloq-relay" content="${DEPLOYED_RELAY}"`;
  if (!page.includes(policy) || !page.includes(tag)) {
    throw new Error(`${TEMPLATE} does not name the relay in its policy and its veloq-relay tag`);
  }
  return page
    .replace(policy, `${socket} ${relay}`)
    .replace(tag, `<meta name="veloq-relay" content="${relay}"`);
}

/**
 * The service worker, built with the names of every file the first open needs. The files a
 * browser asks for later (source maps, licences, the versioned copies) are left out.
 */
async function serviceWorker({ root, files }) {
  const built = await build({
    absWorkingDir: root,
    entryPoints: [join(SOURCE, WORKER.source)],
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    target: 'es2022',
    logLevel: 'silent',
    define: { __PRECACHE__: JSON.stringify(files) },
  });
  return built.outputFiles[0].text;
}

export async function buildConnectPage({ root, out, plain = false, relay }) {
  const source = join(root, SOURCE);
  const template = withRelay(readFileSync(join(source, TEMPLATE), 'utf8'), relay);
  for (const entry of ENTRIES) {
    if (!template.includes(`"${entry}"`)) throw new Error(`${TEMPLATE} does not load ${entry}`);
    if (!existsSync(join(source, entry))) throw new Error(`${SOURCE}/${entry} is missing`);
  }
  const renderer = rendererFiles(root);

  const options = {
    absWorkingDir: root,
    outdir: out,
    bundle: true,
    target: 'es2022',
    minify: true,
    sourcemap: 'external',
    entryNames: '[name]-[hash]',
    chunkNames: '[name]-[hash]',
    assetNames: '[name]-[hash]',
    metafile: true,
    write: false,
    logLevel: 'silent',
  };
  const scripts = await build({
    ...options,
    // The page imports the app's pure modules by the alias the app uses.
    alias: { '@': join(root, 'src'), 'veloqrs/src': join(root, 'modules/veloqrs/src') },
    plugins: [themeSubset(root), appShims(root), woff2Faces(), methodDeclarations()],
    entryPoints: ENTRIES.filter((entry) => !STYLE.test(entry)).map((entry) => join(SOURCE, entry)),
    splitting: true,
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  // The stylesheets are built after the scripts, so the kit's rules can be narrowed to the classes
  // the scripts name.
  const used = kitClasses(
    scripts.outputFiles
      .filter((file) => /\.js$/.test(file.path))
      .map((file) => file.text)
      .join('\n')
  );
  const styles = await build({
    ...options,
    plugins: [narrowedKit(used), woff2Faces()],
    entryPoints: [
      ...ENTRIES.filter((entry) => STYLE.test(entry)).map((entry) => join(SOURCE, entry)),
      ...sheetSources(source),
    ],
  });
  const result = {
    outputFiles: [...scripts.outputFiles, ...styles.outputFiles],
    metafile: {
      inputs: { ...scripts.metafile.inputs, ...styles.metafile.inputs },
      outputs: { ...scripts.metafile.outputs, ...styles.metafile.outputs },
    },
  };
  const sheets = sheetNames(result.metafile);

  const names = builtNames(result.metafile, root);
  if (!MANIFEST.test(template)) throw new Error(`${TEMPLATE} has no locale-chunks block`);
  if (!DEFERRED_MANIFEST.test(template))
    throw new Error(`${TEMPLATE} has no deferred-locale-chunks block`);
  const locales = await localeChunks(root);
  const page = withSheetNames(
    withRendererNames(
      withFaceNames(withBuiltNames(template, names), faceNames(result.metafile)),
      renderer
    ),
    sheets
  )
    .replace(
      MANIFEST,
      () =>
        `<script type="application/json" id="locale-chunks">${JSON.stringify(locales.manifest)}</script>`
    )
    .replace(
      DEFERRED_MANIFEST,
      () =>
        `<script type="application/json" id="deferred-locale-chunks">${JSON.stringify(locales.deferred)}</script>`
    );

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of result.outputFiles) {
    const target = join(out, relative(out, file.path));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.contents);
  }
  mkdirSync(join(out, 'locales'), { recursive: true });
  for (const [name, bytes] of locales.files) writeFileSync(join(out, 'locales', name), bytes);
  writeFileSync(join(out, TEMPLATE), page);
  for (const notice of NOTICES) cpSync(join(source, notice), join(out, notice));
  writeFileSync(join(out, PACKAGE_NOTICES), licenceNotices(result.metafile, root));
  cpSync(join(root, FONT_LICENCE.source), join(out, FONT_LICENCE.name));
  cpSync(join(root, BODY_LICENCE.source), join(out, BODY_LICENCE.name));
  for (const file of renderer) writeFileSync(join(out, file.name), file.bytes);
  const precached = [
    './',
    TEMPLATE,
    ...result.outputFiles
      .map((file) => relative(out, file.path).split('\\').join('/'))
      .filter((name) => !/\.map$/.test(name)),
    ...Object.values(locales.manifest),
    ...Object.values(locales.deferred),
    ...renderer.filter((file) => file.key).map((file) => file.name),
  ];
  writeFileSync(join(out, WORKER.name), await serviceWorker({ root, files: precached }));
  const built = [...names.values(), ...renderer.map((file) => file.name)];
  if (plain) return { built, metafile: result.metafile };
  cpSync(join(source, SCHEMA_DOCUMENT), join(out, SCHEMA_DOCUMENT));
  const { protocol, minProtocol } = JSON.parse(readFileSync(join(source, SCHEMA_INPUT), 'utf8'));
  const current = `v${protocol}/`;
  const listed = [{ path: current, min: minProtocol, max: protocol }];
  // The same files again one directory down, the icon now two levels up.
  const versioned = join(out, current);
  for (const name of readdirSync(out).filter((name) => !/^v\d+$/.test(name))) {
    cpSync(join(out, name), join(versioned, name), { recursive: true });
  }
  writeFileSync(join(versioned, TEMPLATE), page.replace(ICON, 'href="../../icon.png"'));

  for (const kept of keptPages(source)) {
    if (listed.some((entry) => entry.path === kept.path)) {
      throw new Error(`${KEPT} names ${kept.path}, which the build already writes`);
    }
    buildKept({ root, out, kept });
    listed.push({ path: kept.path, min: kept.min, max: kept.max });
  }
  writeFileSync(join(out, BUILDS), `${JSON.stringify(listed, null, 2)}\n`);
  return { built, metafile: result.metafile };
}

/** The pages `kept.json` asks to be kept online: path, versions spoken and commit. */
function keptPages(source) {
  const file = join(source, KEPT);
  if (!existsSync(file)) return [];
  const pages = JSON.parse(readFileSync(file, 'utf8'));
  for (const page of pages) {
    if (!/^v\d+\/$/.test(page.path) || ![page.min, page.max].every(Number.isInteger) || !page.ref) {
      throw new Error(`${KEPT}: ${JSON.stringify(page)} needs a path like v2/, min, max and ref`);
    }
  }
  return pages;
}

/** Build the page as it was at `kept.ref` into `kept.path` beside the current build. */
function buildKept({ root, out, kept }) {
  const git = (args, options = {}) =>
    execFileSync('git', args, {
      cwd: root,
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
  const scratch = mkdtempSync(join(tmpdir(), 'connect-kept-'));
  try {
    try {
      // The page imports the app's own modules, locales and map assets, so the
      // build at the commit reads every part of the tree the page draws on.
      const held = KEPT_SOURCES.filter(
        (path) => git(['ls-tree', '--name-only', kept.ref, '--', path]).length > 0
      );
      const archive = git(['archive', kept.ref, ...held], {
        maxBuffer: 256 * 1024 * 1024,
      });
      execFileSync('tar', ['-x', '-C', scratch], { input: archive });
    } catch (error) {
      const detail = error.stderr?.toString().trim() || error.message;
      throw new Error(`${KEPT}: cannot read ${kept.ref} for ${kept.path}: ${detail}`);
    }
    // The page's packages are resolved from the root it builds in.
    symlinkSync(join(root, 'node_modules'), join(scratch, 'node_modules'));
    const target = join(out, kept.path);
    execFileSync(
      process.execPath,
      [
        join(scratch, 'scripts/build-connect-page.mjs'),
        '--root',
        scratch,
        '--out',
        target,
        '--plain',
      ],
      { cwd: scratch, env: gitFreeEnv(), stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const index = join(target, TEMPLATE);
    writeFileSync(index, readFileSync(index, 'utf8').replace(ICON, 'href="../../icon.png"'));
  } catch (error) {
    if (error.stderr)
      throw new Error(`${KEPT}: ${kept.ref} did not build: ${error.stderr.toString().trim()}`);
    throw error;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const root = resolve(argument(argv, '--root') ?? process.cwd());
  const out = resolve(argument(argv, '--out') ?? join(root, 'site/dist/connect'));
  if (out === root || join(root, SOURCE).startsWith(`${out}/`) || out === join(root, SOURCE)) {
    console.error(`build-connect-page: refusing to empty ${out}, which holds the source.`);
    process.exit(1);
  }
  try {
    const { built: entries } = await buildConnectPage({
      root,
      out,
      plain: argv.includes('--plain'),
      relay: argument(argv, '--relay'),
    });
    console.log(`build-connect-page: ${entries.join(', ')} in ${relative(root, out) || '.'}`);
  } catch (error) {
    console.error(`build-connect-page: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
