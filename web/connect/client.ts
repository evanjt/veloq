// The protocol client: asks over a data channel and matches each reply to its
// ask by id. It holds no DOM and no globals, only the channel it is given, so
// a test drives it with a stand-in.

import {
  CancelledError,
  PAGE_PROTOCOL,
  PageStale,
  Replies,
  UnreadableReply,
  cancelMessage,
  farewellOf,
  changedRevision,
  isChanged,
  type Farewell,
} from './link';
import { NOT_CONNECTED } from './connection';
import type { Methods } from './schema';

/** What the client needs of a data channel. */
export interface Channel {
  readonly readyState: string;
  binaryType: string;
  send: (text: string) => void;
  onmessage: ((event: MessageEvent) => void) | null;
}

export interface Client {
  /**
   * Ask one method of the link protocol, typed by the schema the engine
   * generates. With a `slot`, an earlier ask still outstanding in that slot is
   * withdrawn: the phone is told to cancel it and its promise rejects as
   * superseded, so a fast scroll leaves one read in flight per pane. With a
   * `signal`, aborting it withdraws the ask in the same way: the phone is told
   * to cancel it and its promise rejects as cancelled. With a `have`, the
   * digest of the result the page holds for the same read, a phone whose answer
   * has that digest resolves the ask to `SAME` rather than sending the result.
   */
  ask: <M extends keyof Methods>(
    method: M,
    params: Methods[M]['params'],
    slot?: string,
    signal?: AbortSignal,
    have?: string
  ) => Promise<Methods[M]['result']>;
  /** Ask a pairing method, which the phone answers before a browser is linked. */
  askPairing: (method: string, params?: object) => Promise<unknown>;
  /** Read replies, and ask for them, in the format of the version agreed in the hello. */
  speak: (version: number) => void;
  /** Take one reply frame off the channel. */
  settle: (data: unknown) => Promise<void>;
  /** Reject every pending ask with one error and ignore their replies from now on. */
  hangUp: () => void;
}

/**
 * `onUnreadable` is called when a reply is not in this page's format, which
 * means the phone speaks another protocol. It is not called after a hang-up.
 * `onChanged` is called when the phone says its library changed, an event
 * under request id 0, which no ask uses, with the feed revision it names. `onFarewell` is called with the
 * reason the phone gives for leaving, an event under the same id, just
 * before it hangs up. `onStale` is called when the phone answers an ask as
 * one from a page older than itself.
 */
export function createClient(
  channel: Channel,
  onUnreadable: () => void = () => {},
  onChanged: (revision?: number) => void = () => {},
  onFarewell: (reason: Farewell) => void = () => {},
  onStale: () => void = () => {}
): Client {
  const replies = new Replies();
  let nextId = 1;
  let closed = false;

  function send(
    method: string,
    params: object,
    slot?: string,
    signal?: AbortSignal,
    have?: string
  ) {
    if (closed || channel.readyState !== 'open') {
      return Promise.reject(new Error(NOT_CONNECTED));
    }
    if (signal?.aborted) return Promise.reject(new CancelledError());
    const id = nextId++;
    const reply = replies.wait(id);
    const earlier = slot === undefined ? undefined : replies.supersede(slot, id);
    if (earlier !== undefined) channel.send(cancelMessage(earlier));
    // Whichever ask the unreadable reply came back for, the page shows the update notice.
    void reply.catch((error: unknown) => {
      if (error instanceof UnreadableReply && !closed) onUnreadable();
      // Whichever ask the phone read as from an older page, the page reloads.
      if (error instanceof PageStale && !closed) onStale();
    });
    // The newest version stands in until one is agreed: a phone on it frames its
    // reply, and an older phone ignores the field and sends text.
    const protocol = replies.version ?? PAGE_PROTOCOL;
    channel.send(
      JSON.stringify(
        have === undefined
          ? { id, method, params, protocol }
          : { id, method, params, protocol, have }
      )
    );
    if (signal) {
      const withdraw = () => {
        if (replies.cancel(id) && !closed && channel.readyState === 'open') {
          channel.send(cancelMessage(id));
        }
      };
      signal.addEventListener('abort', withdraw, { once: true });
      const detach = () => signal.removeEventListener('abort', withdraw);
      reply.then(detach, detach);
    }
    return reply;
  }

  async function settle(data: unknown) {
    const reply = await replies.take(data, (id) => id === 0 || replies.has(id));
    if (!reply) return;
    const farewell = farewellOf(reply);
    if (farewell) {
      if (!closed) onFarewell(farewell);
    } else if (isChanged(reply)) {
      if (!closed) onChanged(changedRevision(reply));
    } else replies.settle(reply);
  }

  // Replies come as binary frames, and the default type would hand them over as a Blob.
  channel.binaryType = 'arraybuffer';
  channel.onmessage = ({ data }) => void settle(data);

  return {
    ask: (method, params, slot, signal, have) =>
      send(method, params, slot, signal, have) as Promise<never>,
    askPairing: (method, params = {}) => send(method, params),
    speak: (version) => replies.speak(version),
    settle,
    hangUp() {
      closed = true;
      replies.rejectAll('hung up');
    },
  };
}
