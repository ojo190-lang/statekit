# statekit

[![CI](https://github.com/ojo190-lang/statekit/actions/workflows/ci.yml/badge.svg)](https://github.com/ojo190-lang/statekit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@ojo190-lang/statekit.svg)](https://www.npmjs.com/package/@ojo190-lang/statekit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg)](package.json)

Typed state machines for TypeScript, with guards, atomic context updates,
persistence, history, and authenticated webhook orchestration.

## Welcome / Witamy

**English**

I am completely new to coding, and this project is being built as a vibecoding
experiment. Please be understanding and patient when reviewing the code,
documentation, or design decisions. Constructive feedback is very welcome.

**Polski**

Jestem zupełnym początkującym w programowaniu, a ten projekt tworzę jako
eksperyment vibecodingowy. Proszę o wyrozumiałość i cierpliwość przy ocenianiu
kodu, dokumentacji i decyzji projektowych. Każda konstruktywna informacja
zwrotna będzie mile widziana.

### Project status / Status projektu

**English**

This repository is the result of work performed independently in another
project and a separate experimental phase. It is not presented as a
production-ready certification. We are waiting for implementation and test
review by qualified professionals before any production or security-critical
use.

**Polski**

To repozytorium jest wynikiem pracy wykonanej osobno w innym projekcie oraz
oddzielnej fazy eksperymentalnej. Nie przedstawiamy go jako certyfikację
gotowości produkcyjnej. Przed każdym użyciem produkcyjnym lub związanym z
bezpieczeństwem czekamy na przegląd implementacji i testów przez
wykwalifikowanych profesjonalistów.

## Install

```bash
npm install @ojo190-lang/statekit
```

## Define a machine

```ts
import { Machine } from "@ojo190-lang/statekit";

const machine = new Machine({
  initial: "draft",
  context: { approved: false },
  transitions: [
    {
      from: "draft",
      on: "SUBMIT",
      to: "review",
    },
    {
      from: "review",
      on: "APPROVE",
      to: "approved",
      guard: (context) => context.approved,
      reason: "approval is required",
    },
  ],
});

const result = machine.send("SUBMIT");
const snapshot = machine.snapshot();
```

`send` updates state and context atomically. A failed guard or action leaves
both unchanged and records the denied result in history.

Transitions with the same state and event are evaluated in declaration order.
The first transition whose guard passes is applied; if none pass, `send`
returns a denied result with the last matching transition's reason.

## Design principles

statekit keeps transition calculation predictable:

- **Typed states and events** — state and event unions reject unknown states,
  events, targets, and event payloads at compile time. This provides
  typestate-like safety through a small table-oriented API rather than a
  separate object type for every state.
- **Pure guards** — guards receive a cloned, read-only context and payload.
  Keep guards deterministic: do not perform I/O, mutate shared objects, call
  webhooks, or access a database.
- **Immutable actions** — actions receive a cloned context and return the
  replacement context. Returning a complete replacement avoids partially
  published updates if another callback throws.
- **Effects as data** — a transition may produce declarative effects for later
  execution. The core transition remains state calculation plus an ordered
  outbox.
- **Persistence boundaries** — state, context, history, effects, and
  completed-effect IDs belong to one versioned snapshot. Concurrent writers
  need compare-and-swap or a database transaction.

In short, model a transition as:

```text
(state, context, event, payload) -> { nextState, nextContext, effects }
```

### Compile-time typing

Declare the state union and event-to-payload map once to type every public
transition seam:

```ts
import { Machine, type Definition } from "@ojo190-lang/statekit";

type State = "draft" | "submitted";
type Context = { title: string };
type Events = {
  SUBMIT: { requestId: string };
  RESET: undefined;
};

const definition: Definition<Context, State, Events> = {
  initial: "draft",
  context: { title: "" },
  transitions: [
    {
      from: "draft",
      on: "SUBMIT",
      to: "submitted",
      action: (context, payload) => ({
        ...context,
        title: payload.requestId,
      }),
    },
    {
      from: "submitted",
      on: "RESET",
      to: "draft",
    },
  ],
};

const machine = new Machine(definition);
machine.send("SUBMIT", { requestId: "request-1" });
machine.send("RESET");
```

Unknown events, invalid target states, and mismatched payloads are rejected by
TypeScript. Payloads containing `undefined` may be omitted from `send`.

Guards and actions should not use runtime checks to recover from invalid events.
Reserve runtime validation for untyped boundaries such as HTTP requests and
stored snapshots.

## Declarative effects

Transitions can return declarative effects alongside the new context without
performing I/O. Applied effects are stored in the snapshot outbox and exposed
through `executeEffects`. Give external handlers idempotency semantics based on
the stable effect `id`; completed effect IDs are persisted before publication.

For example, an approval transition should record `SEND_NOTIFICATION` as an
effect instead of contacting the notification service from its guard or
action. The separate executor may then deliver that effect and retry it
safely.

## Neutral benchmark utilities

The package exports small, data-free helpers for evaluating binary and
multi-state predictions without committing to a dataset or model:

```ts
import {
  calculateClassificationMetrics,
  sweepPositiveThreshold,
} from "@ojo190-lang/statekit";

const metrics = calculateClassificationMetrics(
  [
    { predicted: "open", expected: "open" },
    { predicted: "open", expected: "closed" },
  ],
  "open",
);

const sweep = sweepPositiveThreshold(
  [{ score: 0.82, expectedPositive: true }],
  [0.5, 0.7, 0.9],
);
```

These helpers do not contain production datasets, sample observations,
privately fitted weights, or benchmark thresholds. Callers remain responsible
for selecting labels, holdouts, review policy, and release gates.

## Unknown state

`unknown` is explicit. It is never inferred from a missing transition:

```ts
import { Machine, UNKNOWN } from "@ojo190-lang/statekit";

const machine = new Machine({
  initial: UNKNOWN,
  context: {},
  transitions: [{ from: UNKNOWN, on: "OBSERVE", to: "ready" }],
});
```

## Persistence

Use `PersistentMachine` with a custom `SnapshotAdapter`, or the included
`JsonFileAdapter`, to restore state, history, and effects after restart.
Snapshots include `schemaVersion`, `machineVersion`, and a revision number.
Restore rejects malformed, incompatible, or unexpected data unless an
explicit adapter `migrate` callback converts it first.

Use `SqliteSnapshotAdapter` when multiple workers may update the same machine.
It uses a `BEGIN IMMEDIATE` transaction and revision compare-and-swap so that
two workers cannot commit from the same version:

```ts
import {
  PersistentMachine,
  SqliteSnapshotAdapter,
} from "@ojo190-lang/statekit";

const machine = await PersistentMachine.open(
  definition,
  new SqliteSnapshotAdapter("./statekit.sqlite"),
);
```

The adapter publishes the complete snapshot atomically. A failed or stale
write does not replace the in-memory machine.

## Webhook orchestration

`WebhookOrchestrator` atomically stores a machine snapshot and idempotency
receipt. Apply security gates in this order at untrusted boundaries:

1. verify `HMAC-SHA256(timestamp + "." + rawBody)`;
2. reject stale timestamps and previously used request tokens;
3. authorize the event through the machine guard or application RBAC;
4. persist the state transition and receipt under an atomic database lock;
5. execute persisted effects idempotently.

`createWebhookServer` requires:

- `WEBHOOK_SECRET`
- `WEBHOOK_ALLOWED_EVENTS`
- `x-webhook-timestamp`
- `x-webhook-signature`

The signature is `HMAC-SHA256(timestamp + "." + rawBody)`.
`SqliteWebhookStateAdapter` stores snapshot, history, and receipt in one
transaction. On retry, the committed receipt is returned as a duplicate
instead of applying the event again.

| HTTP status | Meaning |
|---|---|
| `200` | Transition was applied |
| `207` | Transition was denied or remained unclear |
| `400` | Request or payload contract is invalid |
| `401` | Signature or timestamp validation failed |
| `403` | Event is outside the allowlist |
| `404` | Webhook path does not match |
| `405` | HTTP method is not allowed |
| `413` | Request body exceeds the configured limit |
| `429` | Per-process rate limit was exceeded |
| `500` | Persistence or server error |
| `503` | Rate-limiter capacity reached |

The `token` field is both the idempotency key and anti-replay nonce. The
HTTP boundary requires 43-128 base64url characters (at least 32 random bytes);
generate it with a cryptographically secure RNG, for example
`randomBytes(32).toString("base64url")`. Do not use timestamps, counters, or
user IDs as tokens. Direct calls to `WebhookOrchestrator.process` must apply
the same validation.

The HTTP server defaults to `POST /webhooks`, a 1 MiB body limit, 120
requests per minute per remote address, and a seven-day receipt TTL. These
limits can be changed with `path`, `method`, `maxBodyBytes`,
`maxRequestsPerMinute`, and `receiptTtlSeconds` options. Rate limiting is
per-process and in-memory; deploy a shared gateway/distributed limiter when
running multiple instances. The audit callback receives structured event
metadata only; never log request bodies, signatures, or secrets.

Use a deployment secret manager to inject `WEBHOOK_SECRET`; it must contain
at least 32 bytes. Never commit it, put it in client-side configuration, or
print it in logs. For rotation, provision a new random secret in the manager,
deploy it as the primary `secret` while temporarily accepting the old value
through `previousSecrets`, update the sender to sign with the new secret,
verify traffic is using the new key, then remove the old value and redeploy.
Keep the overlap short and protect both values during the transition.

Use `SqliteWebhookStateAdapter` (or another transactional, shared adapter)
for concurrent production writers. `JsonWebhookStateAdapter` is suitable
only for single-process development; it does not provide cross-process
transactional concurrency control. Receipt expiry is lazy and occurs during
processing, so schedule operational monitoring of database size and use a
maintenance/compaction policy appropriate to your SQLite deployment. The
seven-day default must be longer than the sender's retry/replay horizon.

Before external effects run, persist the snapshot and outbox. External
executors must also use effect IDs for duplicate delivery protection. A
webhook handler should record an intent and resulting effects, not directly
perform non-replay-safe business I/O.

## Choosing the right model

statekit targets flat TypeScript machines where a small table, strong event
payload typing, persistence, and webhook idempotency are more valuable than a
large runtime framework. For nested states, parallel actors, service
invocation, and complex history, use a full statechart runtime instead.

Persisted history supports auditing and replay inspection. Restore the
current state and context explicitly; statekit does not infer missing states
and does not implement a history-state transition primitive.

See [Choosing statekit or a statechart runtime](docs/statecharts.md) for a
practical comparison with nested states, parallel actors, history, and service
supervision.

## Optional React adapter

React is not required by the core package. Install React separately and import
the optional entry point:

```ts
import { useMachine } from "@ojo190-lang/statekit/react";

const adapter = useMachine(machine);
const current = adapter.snapshot();
```

The hook hides update wiring and provides `send` plus `runAsync` for
load/resolve/reject lifecycles. Async completion is ignored after unmount.

## Examples

- `node examples/approval.ts` — role-based approval workflow.
- `node examples/incident.ts` — incident lifecycle, replay-safe ACK payload,
  version checks, escalation, and postmortem guard.
- `node examples/circuit-breaker.ts` — closed/open/half-open/recovery/unknown
  states plus conflicting signal handling.

Each example has public-seam tests in `test/examples.test.ts`.

## Development

```bash
npm install
npm run check
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports must follow
[SECURITY.md](SECURITY.md).

Questions and broad proposals can be raised in
[Discussions](https://github.com/ojo190-lang/statekit/discussions). See the
[public roadmap](ROADMAP.md) and issues labeled `good first issue`.

## Documentation

The [published documentation](https://ojo190-lang.github.io/statekit/) is
deployed from the `docs` directory on every `main` push. npm releases publish
from GitHub releases after the full CI and package dry-run checks pass.

## License

MIT
