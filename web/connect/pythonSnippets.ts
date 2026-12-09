// The Python setups the Connect help panel offers, and the page that explains them. Each is
// the same for every athlete: a script joins by asking the phone, so no snippet holds a key.

import snippetFile from './pythonSnippets.json';

export const GETTING_STARTED_URL = 'https://veloq.fit/api/start/';

/**
 * Whether veloq-link is on a package index. Every snippet installs it by that name, so the panel
 * that offers them is shown only once it is; until then an install line names nothing. The value
 * is the snippet file's `published` flag, which the getting-started page is rendered from too.
 */
export const PACKAGE_PUBLISHED: boolean = snippetFile.published;

export type SnippetId = 'script' | 'notebook' | 'pip';

export type Snippet = {
  id: SnippetId;
  /** The line typed in a terminal. */
  command: string;
  /** The file or cell the line runs; empty when the command is all there is. */
  code: string;
};

const SCRIPT = `# /// script
# requires-python = ">=3.11"
# dependencies = ["veloq-link"]
# ///
import asyncio

from veloq_link import connect


async def main():
    async with await connect(by="code") as phone:
        print(await phone.feed.page(limit=5))


asyncio.run(main())
`;

export const DEFAULT_SNIPPET: Snippet = { id: 'script', command: 'uv run veloq.py', code: SCRIPT };

export const SNIPPETS: readonly Snippet[] = [
  DEFAULT_SNIPPET,
  { id: 'notebook', command: 'uvx --with veloq-link jupyter lab', code: '' },
  { id: 'pip', command: 'pip install veloq-link', code: '' },
];

/** What Copy puts on the clipboard: the code when the tab has some, else the command. */
export function copyText(snippet: Snippet): string {
  return snippet.code === '' ? snippet.command : snippet.code;
}
