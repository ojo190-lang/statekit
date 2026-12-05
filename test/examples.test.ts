import assert from "node:assert/strict";
import test from "node:test";

import { createApprovalMachine } from "../examples/approval.ts";
import { createCircuitBreakerMachine } from "../examples/circuit-breaker.ts";
import { createIncidentMachine } from "../examples/incident.ts";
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
  machine.send("ACKNOWLEDGE");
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

void test("circuit breaker example opens after threshold failures", () => {
  const machine = createCircuitBreakerMachine(3);

  machine.send("FAILURE");
  machine.send("FAILURE");
  assert.equal(machine.send("TRIP").decision, Decisions.Denied);

  machine.send("FAILURE");
  assert.equal(machine.send("TRIP").decision, Decisions.Applied);
  assert.equal(machine.snapshot().state, "open");
});
