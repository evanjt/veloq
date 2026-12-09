/**
 * Scenario: the store capture posts each shot to its capture server from a Maestro
 * helper. Maestro's script runtime refuses a POST that carries no body, so a
 * helper that posts without one stops the whole capture on its first step.
 *
 * Expected behaviour: the helper runs to the end against a runtime that refuses
 * a POST with no body, and sends its request to the capture server's path.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const HELPERS = join(__dirname, '../../../.maestro/helpers');

interface Sent {
  url: string;
  body: string;
}

function runHelper(file: string, env: Record<string, string>): Sent[] {
  const sent: Sent[] = [];
  const http = {
    post(url: string, options?: { body?: string }) {
      if (options?.body === undefined) {
        throw new Error('method POST must have a request body');
      }
      sent.push({ url, body: options.body });
      return { ok: true, status: 200 };
    },
  };
  runInNewContext(readFileSync(join(HELPERS, file), 'utf8'), { http, ...env });
  return sent;
}

it('sends each store shot to the capture server with a body', () => {
  const sent = runHelper('store-shot.js', { PORT: '47653', SHOT: '02-section' });
  expect(sent.map((request) => request.url)).toEqual(['http://127.0.0.1:47653/shot/02-section']);
});
