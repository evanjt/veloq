// A test never opens a connection to a host beyond loopback. `fetch`,
// `XMLHttpRequest` and a socket connect throw with the rule's message, so a
// suite that reaches a real server fails where it asks rather than depending
// on the network. Loopback stays open for the suites that start a local server.
const net = require('node:net');

const RULE = 'a test may not open a connection beyond loopback';

function isLoopback(host) {
  const h = String(host ?? '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
}

function refuse(host) {
  return new Error(`${RULE}: ${host}`);
}

function hostOfUrl(input) {
  const raw = typeof input === 'string' ? input : (input?.url ?? String(input));
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
}

// Reading a global that the React Native preset defines through a getter loads the module behind
// it, before a suite's own `jest.mock` calls are registered. So an accessor is wrapped, and the
// guard goes on when the global is first read.
function guardGlobal(target, name, guard) {
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  if (descriptor && typeof descriptor.get === 'function') {
    const read = descriptor.get;
    Object.defineProperty(target, name, {
      ...descriptor,
      get() {
        return guard(read.call(this));
      },
    });
    return;
  }
  if (typeof target[name] === 'function') target[name] = guard(target[name]);
}

function guardFetch(realFetch) {
  if (typeof realFetch !== 'function' || realFetch.guardedForLoopback) return realFetch;
  const guarded = function (input, init) {
    const host = hostOfUrl(input);
    if (host !== null && !isLoopback(host)) return Promise.reject(refuse(host));
    return realFetch.call(this, input, init);
  };
  guarded.guardedForLoopback = true;
  return guarded;
}

function install(target = globalThis) {
  guardGlobal(target, 'fetch', guardFetch);

  const Xhr = target.XMLHttpRequest;
  if (typeof Xhr === 'function' && !Xhr.prototype.open.guardedForLoopback) {
    const realOpen = Xhr.prototype.open;
    Xhr.prototype.open = function (method, url, ...rest) {
      const host = hostOfUrl(url);
      if (host !== null && !isLoopback(host)) throw refuse(host);
      return realOpen.call(this, method, url, ...rest);
    };
    Xhr.prototype.open.guardedForLoopback = true;
  }

  if (!net.Socket.prototype.connect.guardedForLoopback) {
    const realConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      // `net.connect` hands over its arguments already normalised, as one
      // `[options, callback]` array.
      const first = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (first && typeof first === 'object') {
        if (first.path === undefined && !isLoopback(first.host ?? 'localhost')) {
          throw refuse(first.host);
        }
      } else if (typeof first === 'number' && typeof args[1] === 'string') {
        if (!isLoopback(args[1])) throw refuse(args[1]);
      }
      return realConnect.apply(this, args);
    };
    net.Socket.prototype.connect.guardedForLoopback = true;
  }
}

module.exports = { install, isLoopback, RULE };
