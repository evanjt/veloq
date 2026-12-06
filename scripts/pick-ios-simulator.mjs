#!/usr/bin/env node
// Prints the UDID of an iPhone simulator, read from `xcrun simctl list devices available -j` on stdin.
//
//   xcrun simctl list devices available -j | node scripts/pick-ios-simulator.mjs [--duo]
//
// The pick is by device type on the newest iOS runtime, never by a model name, so it holds when
// a runtime drops one iPhone generation and adds another. Without --duo a standard iPhone is
// taken and the Duo is passed over; with --duo only the Duo is taken. A runtime that carries no
// standard iPhone falls back to any iPhone, and the exit code is 1 when there is none.
import { readFileSync } from 'node:fs';

const DUO = /duo/i;

function iosVersion(runtime) {
  const match = /iOS-(\d+(?:-\d+)*)$/.exec(runtime);
  return match ? match[1].split('-').map(Number) : null;
}

function newerFirst(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function pickSimulator(list, { duo = false } = {}) {
  const runtimes = Object.keys(list.devices ?? {})
    .map((runtime) => ({ runtime, version: iosVersion(runtime) }))
    .filter((r) => r.version)
    .sort((a, b) => newerFirst(a.version, b.version));
  for (const { runtime } of runtimes) {
    const phones = list.devices[runtime].filter(
      (d) => d.isAvailable !== false && /iPhone/.test(d.deviceTypeIdentifier ?? d.name ?? '')
    );
    const isDuo = (d) => DUO.test(d.deviceTypeIdentifier ?? '') || DUO.test(d.name ?? '');
    const wanted = phones.filter((d) => isDuo(d) === duo);
    const pick = wanted[0] ?? (duo ? undefined : phones[0]);
    if (pick) return pick.udid;
  }
  return null;
}

function main() {
  const udid = pickSimulator(JSON.parse(readFileSync(0, 'utf8')), {
    duo: process.argv.includes('--duo'),
  });
  if (!udid) {
    console.error('No available iPhone simulator.');
    process.exit(1);
  }
  console.log(udid);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
