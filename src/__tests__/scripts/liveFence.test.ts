/**
 * Scenario: a Cloudflare rule outside the repository sets a sandbox policy on every page of the
 * site but the connect page. The rule can be removed, mistyped, or widened to the connect page.
 *
 * Expected behaviour: the live check passes when every path but `/connect` and `/connect/...`
 * answers with the sandbox policy and the connect page answers without it. It fails when a
 * fenced path has no policy, when `/connect-x/` is left out, when the policy allows the same
 * origin, and when the connect page carries it.
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/check-live-fence.mjs');
const POLICY =
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-top-navigation-by-user-activation';

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** The check's verdict against a server that answers each path with `header(path)`. */
async function check(header: (path: string) => string | undefined) {
  server = createServer((request, response) => {
    const value = header(request.url ?? '/');
    response.writeHead(200, value ? { 'content-security-policy': value } : {});
    response.end('ok');
  });
  await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as { port: number };
  // The check runs in its own process, so this process keeps serving while it asks.
  return new Promise<{ status: number | null; stderr: string }>((done) => {
    const child = spawn(process.execPath, [SCRIPT, '--origin', `http://127.0.0.1:${port}`]);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
    child.on('close', (status: number | null) => done({ status, stderr }));
  });
}

const fenced = (path: string) => (path.startsWith('/connect/') ? undefined : POLICY);

describe('check-live-fence', () => {
  it('passes when the fence is as it should be', async () => {
    expect((await check(fenced)).status).toBe(0);
  });

  it('fails when the docs carry no policy', async () => {
    const done = await check((path) => (path === '/docs/' ? undefined : fenced(path)));
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('/docs/');
  });

  it('fails when a path named like the connect page is not fenced', async () => {
    const done = await check((path) => (path === '/connect-x/' ? undefined : fenced(path)));
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('/connect-x/');
  });

  it('fails when the policy allows the same origin', async () => {
    const done = await check((path) =>
      path === '/' ? `${POLICY} allow-same-origin` : fenced(path)
    );
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('same origin');
  });

  it('fails when the connect page carries the policy', async () => {
    const done = await check(() => POLICY);
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('/connect/');
  });
});
