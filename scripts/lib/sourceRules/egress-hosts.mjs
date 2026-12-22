import { TESTS } from './shared.mjs';

const CONFIG = 'config/egress-hosts.json';
const PRIVACY_PAGE = 'site/static/privacy/index.html';
const LANGUAGES = ['en', 'es', 'fr'];

// A host literal sits in a string: a scheme, then the host. Names with a placeholder in them
// (`{}`, `${x}`) are built at run time and are not a literal host.
const HOST_LITERAL = /['"`](?:https?|wss?):\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g;

const RESERVED =
  /^(?:localhost|[0-9.]+|[^.]+|(?:[a-z0-9-]+\.)*example(?:\.[a-z]+)?|(?:[a-z0-9-]+\.)*test)$/;

const RUST_TEST_FILE = /(?:^|\/)(?:tests|[a-z0-9_]+_tests)\.rs$|\/tests\//;

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

const isSource = (file) =>
  /\.(?:tsx?|rs)$/.test(file) && !TESTS.test(file) && !RUST_TEST_FILE.test(file);

const covers = (pattern, host) =>
  pattern === host || (pattern.startsWith('*.') && host.endsWith(pattern.slice(1)));

function languageTables(page) {
  const starts = LANGUAGES.map((key) => [key, page.search(new RegExp(`^[ \\t]*${key}: \\{`, 'm'))]);
  return Object.fromEntries(
    starts.map(([key, at], i) => {
      const later = starts.map(([, other]) => other).filter((other) => other > at);
      return [key, at < 0 ? '' : page.slice(at, later.length ? Math.min(...later) : undefined)];
    })
  );
}

// Every host the app may reach is one entry in config/egress-hosts.json, with the module that
// owns it, what it reveals, the switch that turns it on and the words the privacy page uses.
// A host a source file names as a request target and the file does not list is refused, so is
// a listed host nothing uses, and so is a listed host a language table of the privacy page
// leaves out. Hosts only shown or opened as links are listed apart, and a source table (the
// satellite imagery list) is the one list of its own hosts.
export default {
  catches:
    'a dependency or feature reaching a host that no reviewed list names, or a listed host the privacy page leaves out of one language',
  pathspec: [
    'src',
    'modules/veloqrs/rust/veloqrs/src',
    'modules/veloqrs/rust/veloq-link',
    'modules/veloqrs/rust/veloq-link-client',
    CONFIG,
    PRIVACY_PAGE,
  ],
  check(sources) {
    const raw = sources.get(CONFIG);
    if (raw === undefined) return [`${CONFIG}  is missing`];
    const config = JSON.parse(raw);
    const hosts = config.hosts ?? [];
    const links = config.links ?? [];
    const tables = new Set(config.sourceTables ?? []);
    const out = [];

    const code = [...sources].filter(([file]) => isSource(file));
    const text = code.map(([, body]) => body).join('\n');

    for (const [file, body] of code) {
      if (tables.has(file)) continue;
      body.split('\n').forEach((line, i) => {
        if (COMMENT_LINE.test(line)) return;
        for (const [, host] of line.matchAll(HOST_LITERAL)) {
          if (RESERVED.test(host)) continue;
          if ([...hosts, ...links].some((entry) => covers(entry.host, host))) continue;
          out.push(`${file}:${i + 1}  ${host} is in neither the hosts nor the links of ${CONFIG}`);
        }
      });
    }

    for (const entry of hosts) {
      if (!text.includes(entry.host) && !entry.host.startsWith('*.'))
        out.push(`${CONFIG}  lists ${entry.host}, which no source file uses`);
    }
    for (const entry of links) {
      if (!text.includes(entry.host) && !entry.host.startsWith('*.'))
        out.push(`${CONFIG}  lists the link ${entry.host}, which no source file uses`);
    }

    const page = sources.get(PRIVACY_PAGE);
    if (page === undefined) {
      out.push(`${PRIVACY_PAGE}  is missing`);
    } else {
      const byLanguage = languageTables(page);
      for (const entry of hosts) {
        const needle = entry.privacy ?? entry.host;
        for (const key of LANGUAGES) {
          if (!byLanguage[key].includes(needle))
            out.push(`${PRIVACY_PAGE}  the ${key} table does not name ${needle}`);
        }
      }
    }
    return out;
  },
  fix: `add the host to ${CONFIG} with its owner, what it reveals and its switch, and name it in each language of the privacy page; list a host that is only opened as a link under links`,
};
