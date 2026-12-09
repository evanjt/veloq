// The auth worker imports `cloudflare:workers`, which only the Workers runtime
// resolves. Every test that loads the worker gets this stand-in for the
// Durable Object base class, which keeps the state it is constructed with.
class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}

module.exports = { DurableObject };
