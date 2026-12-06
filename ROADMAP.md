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

1. Typed examples for approval, incident, circuit-breaker, and order flows.
2. Better adapter diagnostics and structured errors.
3. Persistence test fixtures for crash recovery.
4. Package API compatibility checks across minor releases.
5. Documentation for choosing statekit versus a full statechart runtime.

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
