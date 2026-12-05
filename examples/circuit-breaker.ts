import { Machine } from "../src/index.ts";

type CircuitBreakerContext = {
  failures: number;
  successes: number;
  failureThreshold: number;
};

export function createCircuitBreakerMachine(
  failureThreshold = 3,
) {
  return new Machine({
    initial: "closed",
    context: { failures: 0, successes: 0, failureThreshold },
    transitions: [
      {
        from: "closed",
        on: "FAILURE",
        to: "closed",
        action: (context) => ({ ...context, failures: context.failures + 1 }),
      },
      {
        from: "closed",
        on: "TRIP",
        to: "open",
        guard: (context) => context.failures >= context.failureThreshold,
        reason: "failure threshold has not been reached",
      },
      {
        from: "open",
        on: "RESET_TIMEOUT",
        to: "half-open",
      },
      {
        from: "half-open",
        on: "SUCCESS",
        to: "closed",
        action: (context) => ({ ...context, failures: 0, successes: 0 }),
      },
      {
        from: "half-open",
        on: "FAILURE",
        to: "open",
      },
    ],
  });
}

export function recordCircuitFailure(
  breaker: Machine<CircuitBreakerContext>,
) {
  const failure = breaker.send("FAILURE");
  const snapshot = breaker.snapshot();
  if (
    failure.decision === "applied" &&
    snapshot.context.failures >= snapshot.context.failureThreshold
  ) {
    return breaker.send("TRIP");
  }
  return failure;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const breaker = createCircuitBreakerMachine();
  recordCircuitFailure(breaker);
  recordCircuitFailure(breaker);
  recordCircuitFailure(breaker);
  console.log(breaker.snapshot());
}
