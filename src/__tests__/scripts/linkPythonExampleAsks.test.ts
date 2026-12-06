/**
 * Scenario: the Python example client talks to the phone over one data channel,
 * sends several reads at once and matches each reply to its ask by id. The phone
 * also sends unasked messages under id 0, in the same binary frames as a reply:
 * a change announcement, and the farewell when it hangs up.
 *
 * Expected behaviour: every ask in flight gets its own reply, and a framed
 * farewell ends the link with the phone's reason, failing an ask still waiting.
 */

import { spawnSync } from 'child_process';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const PYTHON = path.join(ROOT, 'modules/veloqrs/rust/veloqrs/examples/link/python');

const FAKE_PHONE = `
import asyncio, json, sys
sys.path.insert(0, sys.argv[1])
from link import FAREWELL, Link, frames

class Channel:
    def __init__(self):
        self.sent, self.handlers = [], {}
    def on(self, event, handler):
        self.handlers[event] = handler
    def send(self, text):
        self.sent.append(json.loads(text))

class Peer:
    def createDataChannel(self, label):
        self.channel = Channel()
        return self.channel
    def on(self, event, handler):
        pass

def deliver(link, value):
    for frame in frames(json.dumps(value)):
        link.pc.channel.handlers["message"](frame)
`;

function runPython(body: string) {
  const run = spawnSync('python3', ['-c', FAKE_PHONE + body, PYTHON], { encoding: 'utf8' });
  return { stderr: run.stderr, lines: run.stdout.trim().split('\n') };
}

describe('the Python example client on one data channel', () => {
  it('gives every ask its own reply when the phone answers them in order', () => {
    const run = runPython(`
async def main():
    link = Link(Peer())
    asks = [asyncio.create_task(link.ask(m, {}, wait=2)) for m in ("feed.page", "feed.summary", "fitness.screen")]
    await asyncio.sleep(0)
    for sent in link.pc.channel.sent:
        deliver(link, {"id": sent["id"], "result": {"method": sent["method"]}})
        await asyncio.sleep(0)
    for answered in await asyncio.gather(*asks, return_exceptions=True):
        print(answered if isinstance(answered, Exception) else answered["method"])

asyncio.run(main())
`);

    expect(run.stderr).toBe('');
    expect(run.lines).toEqual(['feed.page', 'feed.summary', 'fitness.screen']);
  });

  it('ends the link with the reason of a farewell framed under id 0', () => {
    const run = runPython(`
async def main():
    link = Link(Peer())
    ask = asyncio.create_task(link.ask("feed.page", {}, wait=2))
    await asyncio.sleep(0)
    deliver(link, {"event": "changed", "generation": 4})
    print(link.gone.is_set())
    deliver(link, {"event": "farewell", "reason": "background"})
    print(link.gone.is_set())
    print(link.reason == FAREWELL["background"])
    try:
        await ask
        print("answered")
    except Exception as error:
        print(error == link.reason or str(error) == link.reason)

asyncio.run(main())
`);

    expect(run.stderr).toBe('');
    expect(run.lines).toEqual(['False', 'True', 'True', 'True']);
  });
});
