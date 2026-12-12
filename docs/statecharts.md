# Choosing statekit or a statechart runtime

## Use statekit

Choose statekit for flat or shallow machines where most behavior fits a table
of `from`, `on`, `to`, guards, and actions:

- HTTP approval and incident workflows;
- circuit breakers and retry lifecycles;
- typed event payloads;
- persistence, history, and transactional receipts;
- small React integrations.

statekit keeps state, context, and effects explicit. It is intentionally not
an actor framework and has no visual editor.

## Use a statechart runtime

Use XState or another mature statechart runtime when you need:

- nested and parallel states;
- actors and service lifecycle supervision;
- history states;
- hierarchy-specific entry and exit actions;
- visual modeling and complex external state synchronization.

These features usually cost more integration complexity, but they are a better
fit for concurrent UI workflows or distributed service orchestration.

## Migration guideline

Start with statekit if the machine can be described as a flat transition table.
Move to a statechart runtime if transitions, entry/exit behavior, or parallel
regions become the majority of domain logic.
