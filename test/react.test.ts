import assert from "node:assert/strict";
import { createElement } from "react";
import test from "node:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { useMachine, type ReactMachine } from "../src/react.ts";
import { Machine, type Definition } from "../src/statekit.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

type State = "idle" | "loading" | "data" | "error";
type Events = {
  LOAD: undefined;
  RESOLVE: undefined;
  REJECT: undefined;
};

const definition: Definition<Record<string, never>, State, Events> = {
  initial: "idle",
  context: {},
  transitions: [
    { from: "idle", on: "LOAD", to: "loading" },
    { from: "loading", on: "RESOLVE", to: "data" },
    { from: "loading", on: "REJECT", to: "error" },
  ],
};

void test("react adapter covers resolve, reject and unmount", async () => {
  const machine = new Machine(definition);
  let adapter: ReactMachine<
    Record<string, never>,
    State,
    Events
  > | undefined;
  let renderer: ReactTestRenderer | undefined;
  const component = () => {
    adapter = useMachine(machine);
    return null;
  };

  await act(() => {
    renderer = create(createElement(component));
  });
  await act(async () => {
    await adapter?.runAsync(Promise.resolve("value"), {
      start: "LOAD",
      resolve: "RESOLVE",
      reject: "REJECT",
    });
  });
  assert.equal(adapter?.snapshot().state, "data");

  await act(() => {
    renderer?.unmount();
  });
  const rejectedMachine = new Machine(definition);
  let rejectedAdapter:
    | ReactMachine<Record<string, never>, State, Events>
    | undefined;
  const rejectedComponent = () => {
    rejectedAdapter = useMachine(rejectedMachine);
    return null;
  };
  await act(() => {
    renderer = create(createElement(rejectedComponent));
  });
  assert.ok(rejectedAdapter);
  const activeRejectedAdapter = rejectedAdapter;
  await act(async () => {
    await assert.rejects(
      activeRejectedAdapter.runAsync(Promise.reject(new Error("failed")), {
        start: "LOAD",
        resolve: "RESOLVE",
        reject: "REJECT",
      }),
      /failed/,
    );
  });
  assert.equal(activeRejectedAdapter.snapshot().state, "error");

  await act(() => {
    renderer?.unmount();
  });
  const afterUnmount = new Machine(definition);
  let unmounted: ReactMachine<Record<string, never>, State, Events> | undefined;
  const unmountedComponent = () => {
    unmounted = useMachine(afterUnmount);
    return null;
  };
  await act(() => {
    renderer = create(createElement(unmountedComponent));
  });
  let rejectOperation: (reason?: unknown) => void = () => undefined;
  const operation = new Promise<never>((_resolve, reject) => {
    rejectOperation = reject;
  });
  assert.ok(unmounted);
  const activeUnmounted = unmounted;
  let running: Promise<unknown> | undefined;
  await act(() => {
    running = activeUnmounted.runAsync(operation, {
      start: "LOAD",
      resolve: "RESOLVE",
      reject: "REJECT",
    });
  });
  assert.ok(running);
  const rejected = assert.rejects(running);
  await act(() => {
    renderer?.unmount();
    rejectOperation(new Error("failed"));
  });
  await rejected;
  assert.equal(afterUnmount.snapshot().state, "loading");
});
