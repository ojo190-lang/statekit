import { Machine } from "../src/index.ts";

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

if (import.meta.url === `file://${process.argv[1]}`) {
  const breaker = createCircuitBreakerMachine();
  breaker.send("FAILURE");
  breaker.send("FAILURE");
  breaker.send("FAILURE");
  breaker.send("TRIP");
  console.log(breaker.snapshot());
}
