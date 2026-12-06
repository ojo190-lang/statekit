import assert from "node:assert/strict";
import test from "node:test";

import { Decisions, Machine, UNKNOWN } from "../src/statekit.ts";

type Context = {
  role: string;
  postmortemId: string;
  escalationStep: number;
};

const cases = [
  {
    name: "investigation starts",
    initial: "triggered",
    context: { role: "", postmortemId: "", escalationStep: 0 },
    event: "INVESTIGATE",
    state: "investigating",
    decision: Decisions.Applied,
  },
  {
    name: "incident resolves",
    initial: "investigating",
    context: { role: "", postmortemId: "", escalationStep: 0 },
    event: "RESOLVE",
    state: "resolved",
    decision: Decisions.Applied,
  },
  {
    name: "commander closes with postmortem",
    initial: "resolved",
    context: { role: "commander", postmortemId: "pm-1", escalationStep: 0 },
    event: "CLOSE",
    state: "closed",
    decision: Decisions.Applied,
  },
  {
    name: "closing without postmortem is denied",
    initial: "resolved",
    context: { role: "commander", postmortemId: "", escalationStep: 0 },
    event: "CLOSE",
    state: "resolved",
    decision: Decisions.Denied,
  },
  {
    name: "viewer cannot close incident",
    initial: "resolved",
    context: { role: "viewer", postmortemId: "pm-1", escalationStep: 0 },
    event: "CLOSE",
    state: "resolved",
    decision: Decisions.Denied,
  },
  {
    name: "unknown state stays uncertain",
    initial: UNKNOWN,
    context: { role: "", postmortemId: "", escalationStep: 0 },
    event: "CLOSE",
    state: UNKNOWN,
    decision: Decisions.Unclear,
  },
] as const;

for (const item of cases) {
  void test(item.name, () => {
    const machine = incidentMachine(item.initial, item.context);
    const result = machine.send(item.event);

    assert.equal(result.decision, item.decision);
    assert.equal(machine.snapshot().state, item.state);
  });
}

void test("escalation action updates context", () => {
  const machine = incidentMachine("triggered");

  const result = machine.send("ESCALATE");

  assert.equal(result.decision, Decisions.Applied);
  assert.equal(machine.snapshot().context.escalationStep, 1);
  assert.equal(machine.snapshot().state, "triggered");
});

void test("failed action leaves state and context unchanged", () => {
  const initial = { role: "", postmortemId: "", escalationStep: 4 };
  const machine = new Machine({
    initial: "triggered",
    context: initial,
    transitions: [
      {
        from: "triggered",
        on: "ESCALATE",
        to: "escalated",
        action: (context: Context) => {
          context.escalationStep += 1;
          throw new Error("notification unavailable");
        },
      },
    ],
  });

  const result = machine.send("ESCALATE");
  const snapshot = machine.snapshot();

  assert.equal(result.decision, Decisions.Denied);
  assert.equal(snapshot.state, "triggered");
  assert.deepEqual(snapshot.context, initial);
});

void test("unknown is collapsed only by explicit observation", () => {
  const machine = new Machine({
    context: { observed: false },
    transitions: [
      {
        from: UNKNOWN,
        on: "OBSERVE",
        to: "triggered",
        action: (context) => ({ ...context, observed: true }),
      },
    ],
  });

  const result = machine.send("OBSERVE");

  assert.equal(result.decision, Decisions.Applied);
  assert.equal(machine.snapshot().state, "triggered");
  assert.equal(machine.snapshot().context.observed, true);
});

for (const item of [
  {
    failures: 2,
    threshold: 3,
    expected: "closed",
  },
  {
    failures: 3,
    threshold: 3,
    expected: "open",
  },
  {
    failures: 4,
    threshold: 3,
    expected: "open",
  },
] as const) {
  void test(`ordered guard selects expected circuit state at ${item.failures} failures`, () => {
    const order: string[] = [];
    const machine = new Machine({
      initial: "closed",
      context: {},
      transitions: [
        {
          from: "closed",
          on: "FAIL",
          to: "closed",
          guard: () => {
            order.push("below-threshold");
            return item.failures < item.threshold;
          },
        },
        {
          from: "closed",
          on: "FAIL",
          to: "open",
          guard: () => {
            order.push("at-threshold");
            return item.failures >= item.threshold;
          },
        },
      ],
    });

    const result = machine.send("FAIL");

    assert.equal(result.to, item.expected);
    assert.deepEqual(
      order,
      item.failures < item.threshold
        ? ["below-threshold"]
        : ["below-threshold", "at-threshold"],
    );
  });
}

void test("ordered guards deny when none pass", () => {
  const machine = new Machine({
    initial: "idle",
    context: { enabled: false },
    transitions: [
      {
        from: "idle",
        on: "START",
        to: "running",
        guard: (context) => context.enabled,
        reason: "start is disabled",
      },
      {
        from: "idle",
        on: "START",
        to: "queued",
        guard: (context) => context.enabled,
        reason: "queue is disabled",
      },
    ],
  });

  const result = machine.send("START");

  assert.equal(result.decision, Decisions.Denied);
  assert.equal(result.to, "idle");
  assert.equal(result.reason, "queue is disabled");
});

function incidentMachine(
  initial: string,
  context: Context = {
    role: "",
    postmortemId: "",
    escalationStep: 0,
  },
): Machine<Context> {
  return new Machine({
    initial,
    context,
    transitions: [
      {
        from: "triggered",
        on: "INVESTIGATE",
        to: "investigating",
      },
      {
        from: "investigating",
        on: "RESOLVE",
        to: "resolved",
      },
      {
        from: "resolved",
        on: "CLOSE",
        to: "closed",
        guard: (current) =>
          current.role === "commander" && current.postmortemId !== "",
        reason: "commander role and postmortem are required",
      },
      {
        from: "triggered",
        on: "ESCALATE",
        to: "triggered",
        action: (current) => ({
          ...current,
          escalationStep: current.escalationStep + 1,
        }),
      },
    ],
  });
}
