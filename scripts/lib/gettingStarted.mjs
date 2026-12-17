// The getting-started page, rendered beside the method reference.
//
// The examples are not written here: they come from `loadExamples` in linkExamples.mjs. Its
// `published` flag says whether veloq is on a package index; while it is not, the examples
// are replaced by a statement, so the page never offers a command that cannot run. The protocol
// range is read off the schema, as the reference page reads it.

import { STYLE, escapeHtml } from './apiReference.mjs';

const SITE_NAME = 'Veloq';

/** @param {string} text */
const pre = (text) => `<pre><code>${escapeHtml(text.replace(/\n$/, ''))}</code></pre>`;

/**
 * @param {import('./linkExamples.mjs').Examples} source
 * @param {{ protocol: number, minProtocol: number }} schema
 * @returns {string}
 */
export function renderGettingStarted(source, schema) {
  if (typeof source.published !== 'boolean') {
    throw new Error('the example manifest needs a boolean `published`');
  }
  const examples = source.published
    ? `<p>Each does the same: pairs, lists the newest activities, reads one, exports it as GPX and connects again with no new pairing.</p>${source.examples
        .map(
          (example) => `
  <h3>${escapeHtml(example.label)}</h3>
  ${pre(`${example.setup}\n${example.run}`)}
  ${pre(example.code)}`
        )
        .join('')}`
    : `<p>The ${SITE_NAME} package for Python, <code>veloq</code>, is not yet on a package index, so there is nothing to install from one.</p>
  <p>Until it is, there is no setup to follow.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Getting started - ${SITE_NAME}</title>
<meta name="description" content="Read your ${SITE_NAME} library from a computer: set up, pair with the phone, read, and revoke." />
<link rel="icon" type="image/png" href="../../icon.png" />
<style>${STYLE}pre{background:var(--code);padding:12px 16px;border-radius:8px;overflow-x:auto}pre code{padding:0;background:none}</style>
</head>
<body>
<header><div class="container"><a href="../../">${SITE_NAME}</a> <span class="muted">/ <a href="../">Link API reference</a></span></div></header>
<main class="container">
<h1>Getting started</h1>
<p class="muted">A script on your computer reads the library on your phone over the link. Nothing is uploaded: the script and the phone talk directly, and the library stays on the phone.</p>

<section id="install">
  <h2>Set up and run</h2>
  ${examples}
</section>

<section id="approve">
  <h2>Pair with the phone</h2>
  <p>The first run prints a QR code and waits. Open ${SITE_NAME} on the phone, scan it in <strong>Linked devices</strong> and allow the prompt. Nothing is read until you allow it. A denied or expired request leaves no key behind. No secret is ever in the code.</p>
  <p>An allowed script keeps its own key on the computer and is not asked again until you revoke it.</p>
</section>

<section id="read">
  <h2>Read the library</h2>
  <p>Once allowed, the script reconnects and prints the reply. Every method of the <a href="../">link API reference</a> is called by its name, and the phone answers only while ${SITE_NAME} is in front.</p>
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
  <p>The client and the phone each name a range and speak the highest version both hold. This page describes protocol ${schema.minProtocol} to ${schema.protocol}, so a script on this range works with an app one release behind.</p>
</section>

</main>
</body>
</html>
`;
}
