# Public roadmap

statekit prioritizes a small TypeScript state-machine module with predictable
state, context, effects, persistence, and webhook behavior.

## Current

- compile-time state, event, and payload typing,
- ordered guarded transitions,
- declarative effects and outbox execution,
- versioned snapshots and migrations,
- SQLite transaction and compare-and-swap persistence,
- optional React adapter.

## Next

1. Added typed approval, incident, circuit-breaker, and order examples.
2. Added structured `StatekitError` diagnostics for adapters, migration,
   restore, concurrency, and effect execution.
3. Added JSON crash-recovery and orphan-temporary-file coverage.
4. Added `npm run api:check` and CI public-export compatibility coverage.
5. Added documentation for choosing statekit versus a full statechart runtime.

## Later

- PostgreSQL persistence adapter,
- hosted example service,
- opt-in Open Code Review workflow,
- community examples and integrations.

## Contribution model

Look for issues labeled `good first issue` or `help wanted`. Small pull
requests that focus on one behavior are preferred. Nested statecharts,
parallel actors, and visual debugging are intentionally outside the core.

The roadmap changes based on evidence from real workflows. Open a discussion
before proposing a large interface or persistence-design change.
