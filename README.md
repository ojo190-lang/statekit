# statekit

[![CI](https://github.com/ojo190-lang/statekit/actions/workflows/ci.yml/badge.svg)](https://github.com/ojo190-lang/statekit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@ojo190-lang/statekit.svg)](https://www.npmjs.com/package/@ojo190-lang/statekit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg)](package.json)

Typed state machines for TypeScript, with guards, atomic context updates,
persistence, history, and authenticated webhook orchestration.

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
`JsonFileAdapter`, to restore state and history after restart.

## Webhook orchestration

`WebhookOrchestrator` atomically stores a machine snapshot and idempotency
receipt. `createWebhookServer` requires:

- `WEBHOOK_SECRET`
- `WEBHOOK_ALLOWED_EVENTS`
- `x-webhook-timestamp`
- `x-webhook-signature`

The signature is `HMAC-SHA256(timestamp + "." + rawBody)`.

## Examples

- `node examples/approval.ts` — role-based approval workflow.
- `node examples/incident.ts` — incident lifecycle with postmortem guard.
- `node examples/circuit-breaker.ts` — closed/open/half-open circuit breaker.

Each example has public-seam tests in `test/examples.test.ts`.

## Development

```bash
npm install
npm run check
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports must follow
[SECURITY.md](SECURITY.md).

## License

MIT
