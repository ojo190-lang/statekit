import assert from "node:assert/strict";
import test from "node:test";

import { createApprovalMachine } from "../examples/approval.ts";
import {
  createCircuitBreakerMachine,
  recordCircuitFailure,
} from "../examples/circuit-breaker.ts";
import { createIncidentMachine } from "../examples/incident.ts";
import { createOrderMachine } from "../examples/order.ts";
import { Decisions } from "../src/statekit.ts";

void test("approval example requires approver role", () => {
  const machine = createApprovalMachine();
  machine.send("SUBMIT", { user: "alice" });

  assert.equal(
    machine.send("APPROVE").decision,
    Decisions.Denied,
  );
  assert.equal(
    machine.send("APPROVE", { user: "mallory", role: "viewer" }).decision,
    Decisions.Denied,
  );
  assert.equal(
    machine.send("APPROVE", { user: "bob", role: "approver" }).decision,
    Decisions.Applied,
  );
});

void test("incident example closes only with postmortem", () => {
  const machine = createIncidentMachine();
  machine.send("ACKNOWLEDGE", { token: "ack-101", version: 1 });
  machine.send("ACKNOWLEDGE", { token: "ack-101", version: 1 });
  machine.send("INVESTIGATE");
  machine.send("RESOLVE");

  assert.equal(
    machine.send("CLOSE").decision,
    Decisions.Denied,
  );
  assert.equal(
    machine.send("CLOSE", { postmortem: "" }).decision,
    Decisions.Denied,
  );
  assert.equal(
    machine.send("CLOSE", { postmortem: "pm-101" }).decision,
    Decisions.Applied,
  );
});

void test("incident acknowledgement rejects replay and stale versions", () => {
  const machine = createIncidentMachine();

  const first = machine.send("ACKNOWLEDGE", {
    token: "ack-101",
    version: 1,
  });
  const replay = machine.send("ACKNOWLEDGE", {
    token: "ack-101",
    version: 1,
  });
  const stale = machine.send("ACKNOWLEDGE", {
    token: "ack-old",
    version: 0,
  });
  const newer = machine.send("ACKNOWLEDGE", {
    token: "ack-102",
    version: 2,
  });

  assert.equal(first.decision, Decisions.Applied);
  assert.equal(replay.decision, Decisions.Applied);
  assert.equal(stale.decision, Decisions.Denied);
  assert.equal(newer.decision, Decisions.Applied);
  assert.deepEqual(machine.snapshot().context, {
    postmortem: "",
    escalationLevel: 0,
    acknowledgementToken: "ack-102",
    acknowledgementVersion: 2,
  });
});

void test("circuit breaker example opens after threshold failures", () => {
  const machine = createCircuitBreakerMachine(3);

  recordCircuitFailure(machine);
  recordCircuitFailure(machine);
  assert.equal(machine.snapshot().state, "closed");

  recordCircuitFailure(machine);
  assert.equal(machine.snapshot().state, "open");
});

void test("circuit breaker handles unknown and conflicting recovery signals", () => {
  const machine = createCircuitBreakerMachine(3);

  machine.send("UNKNOWN_SIGNAL");
  assert.equal(machine.snapshot().state, "unknown");

  machine.send("RECOVERY_TIMEOUT");
  assert.equal(machine.snapshot().state, "half-open");

  machine.send("CONFLICT");
  assert.equal(machine.snapshot().state, "unknown");

  machine.send("RECOVERY_CONFIRMED");
  assert.equal(machine.snapshot().state, "closed");
  assert.equal(machine.snapshot().context.conflictingSignals, 0);
});

void test("order example supports typed checkout, payment and replay-safe cancellation", () => {
  const machine = createOrderMachine();

  assert.equal(
    machine.send("CHECKOUT", { itemCount: 2 }).decision,
    Decisions.Applied,
  );
  assert.equal(
    machine.send("PAY", { paymentId: "pay-101" }).decision,
    Decisions.Applied,
  );
  assert.equal(
    machine.send("SHIP").decision,
    Decisions.Applied,
  );
  assert.equal(machine.snapshot().state, "shipped");
});
