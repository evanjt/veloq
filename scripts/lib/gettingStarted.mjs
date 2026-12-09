// The getting-started page for Python, rendered beside the method reference.
//
// The snippets are not written here: they are read from web/connect/pythonSnippets.json. Its
// `published` flag says whether veloq-link is on a package index; while it is not, the install
// steps and the other ways to run it are replaced by a statement, so the page never offers a
// command that cannot run. The protocol range is read off the schema, as the reference page
// reads it.

import { STYLE, escapeHtml } from './apiReference.mjs';

const SITE_NAME = 'Veloq';

/**
 * @typedef {{ id: string, default: boolean, label: string, file: string | null, run: string,
 *   code: string }} Tab
 */

/** @param {string} text */
const pre = (text) => `<pre><code>${escapeHtml(text.replace(/\n$/, ''))}</code></pre>`;

/**
 * @param {{ guidePath: string, published: boolean, tabs: Tab[] }} snippets
 * @param {{ protocol: number, minProtocol: number }} schema
 * @returns {string}
 */
export function renderGettingStarted(snippets, schema) {
  if (typeof snippets.published !== 'boolean') {
    throw new Error('the snippet file needs a boolean `published`');
  }
  const defaults = snippets.tabs.filter((tab) => tab.default);
  if (defaults.length !== 1) {
    throw new Error(`the snippet file needs exactly one default tab, it has ${defaults.length}`);
  }
  const [main] = defaults;
  const unpublished = `<p>The ${SITE_NAME} package for Python, <code>veloq-link</code>, is not yet on a package index, so there is nothing to install from one.</p>`;
  const others = snippets.tabs
    .filter((tab) => !tab.default)
    .map(
      (tab) => `
  <h3>${escapeHtml(tab.label)}</h3>
  ${tab.file ? `<p>Save this as <code>${escapeHtml(tab.file)}</code>:</p>` : ''}
  ${pre(tab.code)}
  <p>Then run:</p>
  ${pre(tab.run)}`
    )
    .join('');
  const install = snippets.published
    ? `<p>The default setup uses <a href="https://docs.astral.sh/uv/">uv</a>, which installs the script's dependencies on the first run. Install uv, then save this as <code>${escapeHtml(main.file ?? 'veloq.py')}</code>:</p>
  ${pre(main.code)}
  <p>The same snippet is in the Connect page's help panel, which also has a notebook and a pip variant.</p>`
    : unpublished;
  const approveCommand = snippets.published ? pre(main.run) : '';
  const otherWays = snippets.published
    ? `<h2>Other ways to run it</h2>${others}`
    : `<h2>Other ways to run it</h2>
  <p>Until the package is on an index, there is no other setup to follow.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Getting started with Python - ${SITE_NAME}</title>
<meta name="description" content="Read your ${SITE_NAME} library from Python: install, approve the code on the phone, read, and revoke." />
<link rel="icon" type="image/png" href="../../icon.png" />
<style>${STYLE}pre{background:var(--code);padding:12px 16px;border-radius:8px;overflow-x:auto}pre code{padding:0;background:none}</style>
</head>
<body>
<header><div class="container"><a href="../../">${SITE_NAME}</a> <span class="muted">/ <a href="../">Link API reference</a></span></div></header>
<main class="container">
<h1>Getting started with Python</h1>
<p class="muted">A Python script reads the library on your phone over the link. Nothing is uploaded: the script and the phone talk directly, and the library stays on the phone.</p>

<section id="install">
  <h2>Install</h2>
  ${install}
</section>

<section id="approve">
  <h2>Approve the code on the phone</h2>
  ${approveCommand}
  <p>The first run prints a short code and waits. Open ${SITE_NAME} on the phone and keep it in front: it shows the code and asks you to allow or deny the script. Nothing is read until you allow it. A denied or expired request leaves no key behind. No secret is ever in the snippet.</p>
  <p>An allowed script keeps its own key on the computer and is not asked again until you revoke it.</p>
</section>

<section id="read">
  <h2>Read the library</h2>
  <p>Once allowed, the script reconnects and prints the reply. The package has one callable for each method of the <a href="../">link API reference</a>, named as the method is, and the phone answers only while ${SITE_NAME} is in front.</p>
</section>

<section id="revoke">
  <h2>Revoke a script</h2>
  <p>In ${SITE_NAME}, open <strong>Linked devices</strong>. Each allowed script is listed there; revoke it and its key stops working.</p>
</section>

<section id="writes">
  <h2>Reads only, unless you grant writes</h2>
  <p>A script's grant reads only. A method marked <em>write</em> in the reference needs a separate grant, which you give on the phone; without it the phone refuses the call.</p>
</section>

<section id="versions">
  <h2>Supported protocol range</h2>
  <p>The package and the phone each name a range and speak the highest version both hold. This page describes protocol ${schema.minProtocol} to ${schema.protocol}, so a script on this range works with an app one release behind.</p>
</section>

<section id="other">
  ${otherWays}
</section>
</main>
</body>
</html>
`;
}
