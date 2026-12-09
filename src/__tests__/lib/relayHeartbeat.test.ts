import {
  HEARTBEAT_MS,
  PING,
  PONG,
  SILENCE_LIMIT_MS,
  watchHeartbeat,
} from '@/shared/link/relayHeartbeat';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('relay heartbeat', () => {
  it('uses the texts and beats the relay fixes', () => {
    expect(PING).toBe('{"type":"ping"}');
    expect(PONG).toBe('{"type":"pong"}');
    expect(HEARTBEAT_MS).toBe(25_000);
    expect(SILENCE_LIMIT_MS).toBe(60_000);
  });

  it('pings on each beat and reports silence once', () => {
    const send = jest.fn();
    const onSilent = jest.fn();
    watchHeartbeat(send, onSilent);
    jest.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(onSilent).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10 * 60_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while messages keep arriving, and after stop', () => {
    const send = jest.fn();
    const onSilent = jest.fn();
    const watcher = watchHeartbeat(send, onSilent);
    for (let i = 0; i < 20; i += 1) {
      jest.advanceTimersByTime(HEARTBEAT_MS);
      watcher.heard();
    }
    expect(onSilent).not.toHaveBeenCalled();
    watcher.stop();
    send.mockClear();
    jest.advanceTimersByTime(10 * 60_000);
    expect(send).not.toHaveBeenCalled();
    expect(onSilent).not.toHaveBeenCalled();
  });
});
