import { Machine, type Definition } from "../src/statekit.ts";

type Context = { approved: boolean };
type ReviewState = "draft" | "review" | "approved";
type ReviewEvents = {
  SUBMIT: { requestId: string };
  APPROVE: undefined;
};

const definition: Definition<Context, ReviewState, ReviewEvents> = {
  initial: "draft",
  context: { approved: false },
  transitions: [
    {
      from: "draft",
      on: "SUBMIT",
      to: "review",
      action: (context, payload) => ({
        ...context,
        approved: payload.requestId.length > 0,
      }),
    },
    {
      from: "review",
      on: "APPROVE",
      to: "approved",
      guard: (context) => context.approved,
    },
  ],
};

const machine = new Machine(definition);
machine.send("SUBMIT", { requestId: "request-1" });
machine.send("APPROVE");

// @ts-expect-error unknown events are rejected
machine.send("ARCHIVE");
// @ts-expect-error payload is required and inferred from the event
machine.send("SUBMIT");
// @ts-expect-error payload shape belongs to its event
machine.send("SUBMIT", { approved: true });

const snapshot = machine.snapshot();
const state: ReviewState = snapshot.state;
void state;

const invalidTarget: Definition<Context, ReviewState, ReviewEvents> = {
  initial: "draft",
  context: { approved: false },
  transitions: [
    {
      from: "draft",
      on: "SUBMIT",
      // @ts-expect-error target states are restricted to the declared state union
      to: "missing",
    },
  ],
};
void invalidTarget;
