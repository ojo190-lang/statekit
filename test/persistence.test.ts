import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  JsonFileAdapter,
  PersistentMachine,
  type SnapshotAdapter,
} from "../src/persistence.ts";
import type { Snapshot } from "../src/statekit.ts";

const definition = {
  initial: "ready",
  context: { count: 0 },
  transitions: [
    {
      from: "ready",
      on: "INCREMENT",
      to: "ready",
      action: (context: { count: number }) => ({
        count: context.count + 1,
      }),
    },
  ],
};

void test("json adapter persists and restores state and history", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "state-machine-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "snapshot.json");

  const first = await PersistentMachine.open(
    definition,
    new JsonFileAdapter(path),
  );
  await first.send("INCREMENT");

  const restored = await PersistentMachine.open(
    definition,
    new JsonFileAdapter(path),
  );

  assert.equal(restored.snapshot().context.count, 1);
  assert.equal(restored.snapshot().history.length, 1);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")) as unknown, restored.snapshot());
});

void test("failed save does not publish partial state", async () => {
  const adapter: SnapshotAdapter<{ count: number }> = {
    load: () => Promise.resolve(undefined),
    save: () => Promise.reject(new Error("storage unavailable")),
  };
  const machine = await PersistentMachine.open(definition, adapter);

  await assert.rejects(machine.send("INCREMENT"), /storage unavailable/);

  assert.equal(machine.snapshot().context.count, 0);
  assert.equal(machine.snapshot().history.length, 0);
});

void test("restored snapshot rejects an unknown state", async () => {
  const invalid: Snapshot<{ count: number }> = {
    state: "missing",
    context: { count: 2 },
    history: [],
  };
  const adapter: SnapshotAdapter<{ count: number }> = {
    load: () => Promise.resolve(invalid),
    save: () => Promise.resolve(),
  };

  await assert.rejects(
    PersistentMachine.open(definition, adapter),
    /unknown state "missing"/,
  );
});

