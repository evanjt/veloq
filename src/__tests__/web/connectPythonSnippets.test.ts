/**
 * Scenario: the Connect page's help panel offers three Python setups, each a snippet the
 * athlete copies and runs on their computer.
 *
 * Expected behaviour: the default is the uv script with inline dependencies run by
 * `uv run veloq.py`, the notebook runs through `uvx --with veloq-link jupyter lab`, and the
 * pip tab installs the package. No snippet carries a secret, a key or a pairing token, and the
 * script snippet is valid Python.
 */

import { spawnSync } from 'child_process';

import published from '../../../web/connect/pythonSnippets.json';

import {
  DEFAULT_SNIPPET,
  GETTING_STARTED_URL,
  PACKAGE_PUBLISHED,
  SNIPPETS,
} from '../../../web/connect/pythonSnippets';

describe('the Connect panel Python snippets', () => {
  vaultIt('lists script first, then notebook, then pip', () => {
    expect(SNIPPETS.map((snippet) => snippet.id)).toEqual(['script', 'notebook', 'pip']);
    expect(DEFAULT_SNIPPET).toBe(SNIPPETS[0]);
  });

  vaultIt('runs the default script with uv and declares its dependency inline', () => {
    expect(DEFAULT_SNIPPET.command).toBe('uv run veloq.py');
    expect(DEFAULT_SNIPPET.code).toMatch(/^# \/\/\/ script\n(# .*\n)*# \/\/\/\n/);
    expect(DEFAULT_SNIPPET.code).toContain('dependencies = ["veloq-link"]');
  });

  vaultIt('starts the notebook through uvx with the package', () => {
    const notebook = SNIPPETS.find((snippet) => snippet.id === 'notebook');
    expect(notebook?.command).toBe('uvx --with veloq-link jupyter lab');
  });

  vaultIt('installs the package under pip', () => {
    const pip = SNIPPETS.find((snippet) => snippet.id === 'pip');
    expect(pip?.command).toBe('pip install veloq-link');
  });

  it('carries no secret, key, token or address', () => {
    for (const snippet of SNIPPETS) {
      const text = `${snippet.command}\n${snippet.code}`;
      expect(text).not.toMatch(/secret|token|api[_-]?key|password|https?:\/\/|wss?:\/\//i);
    }
  });

  it('is Python the interpreter accepts', () => {
    const run = spawnSync('python3', ['-I', '-c', 'import ast,sys; ast.parse(sys.stdin.read())'], {
      input: DEFAULT_SNIPPET.code,
      encoding: 'utf8',
    });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  vaultIt('shows the getting-started page the same code as the panel', () => {
    const tab = published.tabs.find((candidate) => candidate.default);
    expect(tab?.run).toBe(DEFAULT_SNIPPET.command);
    expect(tab?.code).toBe(DEFAULT_SNIPPET.code);
  });

  vaultIt('links the getting-started page on veloq.fit', () => {
    expect(GETTING_STARTED_URL).toBe('https://veloq.fit/api/start/');
  });

  it('reads the package gate from the snippet file the page is rendered from', () => {
    expect(typeof published.published).toBe('boolean');
    expect(PACKAGE_PUBLISHED).toBe(published.published);
  });

  it('follows the snippet file when its published flag changes', () => {
    jest.isolateModules(() => {
      jest.doMock('../../../web/connect/pythonSnippets.json', () => ({
        ...published,
        published: true,
      }));
      const flipped = require('../../../web/connect/pythonSnippets') as {
        PACKAGE_PUBLISHED: boolean;
      };
      expect(flipped.PACKAGE_PUBLISHED).toBe(true);
    });
  });
});
