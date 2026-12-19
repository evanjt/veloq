---
title: The link API
description: How the phone's methods are named and permitted, the protocol versions, the limits on one connection, the errors a call can return, and what the link does not offer.
sidebar:
  order: 5
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Everything the Connect page, the `veloq` command and the Python package do is a call to a named method on the phone. This page is what a script author needs to know about those calls. It is not a web interface: the phone offers no address to send a request to.

## No web address

There is no HTTP or REST interface, and no server on your computer that holds your data. A script reaches the phone through the [`veloq` command](../the-veloq-command/), the [Python package](../scripts-in-python-and-a-shell/) or the Rust client, each of which holds the encrypted link described on [what the link sends](../../../connect/advanced/what-the-link-sends/).

## Methods

A method has a name such as `feed.page`, the right it needs, whether it writes, and a description. `veloq methods` lists every method on a phone with its right, and `veloq get METHOD '{"limit":5}'` and `veloq call` run one with its parameters as JSON.

The engine owns the table. The method list, the TypeScript types and the JSON schema are generated from it, so a method added in the engine appears in all three.

Each call needs one of four rights, which the athlete grants at pairing:

| Right | Lets a device |
|---|---|
| read | Make every read and export the library. A device always holds it |
| edit | Rename, exclude, change settings and edit sections |
| import | Bring activity files in |
| delete | Remove a section, a strength workout, or a label from every activity |

No method deletes an activity.

## Protocol versions

The phone and a client each name the newest and oldest versions they speak in `link.hello`, which is sent first, and talk at the highest both hold. The current version is {{fact link.protocol}}, and the oldest the phone still answers is {{fact link.oldestProtocol}}. A client older than the phone's oldest, or a phone older than the client's, is told to update.

From version 3 a reply is a set of binary frames: each carries up to 16 KiB behind a 10-byte header, and a long reply is gzipped before it is cut up.

## Limits

- A connection holds {{fact link.asksOutstanding}} asks outstanding. The next is answered with `busy` and is not run.
- A list answers at most {{fact link.pageRows}} rows a page. Ask for the next page to read on.
- An export is read at most 1 MiB at a time.

## Errors

| The answer | Means |
|---|---|
| `not linked` | The phone holds no link for this device, or the link was ended |
| `not permitted: this device has no X scope` | The call needs a right the device was not given |
| `phone locked` | A write, while Veloq is not in front of you on the phone |
| `unknown method: NAME` | The phone has no method of that name |
| `busy` | {{fact link.asksOutstanding}} asks were already outstanding |
| `bad id` | The request's id is one a frame cannot carry |
| `version` | The two ends share no protocol version |
