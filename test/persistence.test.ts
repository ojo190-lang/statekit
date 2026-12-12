import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  JsonFileAdapter,
  PersistentMachine,
  SqliteSnapshotAdapter,
  type SnapshotAdapter,
} from "../src/persistence.ts";
import { StatekitError, type Snapshot } from "../src/statekit.ts";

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

  await assert.rejects(
    machine.send("INCREMENT"),
    (error: unknown) =>
      error instanceof StatekitError &&
      error.code === "adapter.save" &&
      error.operation === "save snapshot after send" &&
      /storage unavailable/.test(error.message),
  );

  assert.equal(machine.snapshot().context.count, 0);
  assert.equal(machine.snapshot().history.length, 0);
});

void test("restored snapshot rejects an unknown state", async () => {
  const invalid: Snapshot<{ count: number }> = {
    schemaVersion: 1,
    machineVersion: "1",
    revision: 0,
    state: "missing",
    context: { count: 2 },
    history: [],
    outbox: [],
    completedEffects: [],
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

void test("persistent effect execution is ordered and idempotent", async () => {
  const saved: Snapshot<{ count: number }>[] = [];
  const adapter: SnapshotAdapter<{ count: number }> = {
    load: () => Promise.resolve(undefined),
    save: (snapshot) => {
      saved.push(structuredClone(snapshot));
      return Promise.resolve();
    },
  };
  const machine = await PersistentMachine.open(
    {
      initial: "ready",
      context: { count: 0 },
      transitions: [
        {
          from: "ready",
          on: "INCREMENT",
          to: "ready",
          effects: (context) => [
            { type: "audit", payload: { count: context.count } },
            { type: "notify", payload: { count: context.count } },
          ],
        },
      ],
    },
    adapter,
  );
  const executed: string[] = [];

  await machine.send("INCREMENT");
  await machine.executeEffects((effect) => {
    executed.push(effect.type);
  });
  await machine.executeEffects((effect) => {
    executed.push(effect.type);
  });

  assert.deepEqual(executed, ["audit", "notify"]);
  assert.equal(machine.snapshot().outbox.length, 2);
  assert.equal(machine.snapshot().completedEffects.length, 2);
  assert.equal(saved.length, 3);
});

void test("restore rejects incompatible snapshots unless migrated explicitly", async () => {
  const legacy = {
    state: "ready",
    context: { count: 2 },
    history: [],
    outbox: [],
    completedEffects: [],
    schemaVersion: 0,
    machineVersion: "1",
    revision: 1,
  };
  const adapter: SnapshotAdapter<{ count: number }> = {
    load: () => Promise.resolve(legacy),
    save: () => Promise.resolve(),
  };

  await assert.rejects(
    PersistentMachine.open(definition, adapter),
    /Unsupported snapshot schema version "0"/,
  );

  const migrated = await PersistentMachine.open(definition, {
    ...adapter,
    migrate: (snapshot) => ({
      ...(snapshot as typeof legacy),
      schemaVersion: 1,
    }),
  });

  assert.equal(migrated.snapshot().context.count, 2);
});

void test("restore validates context and history before publication", async () => {
  const invalidHistory = {
    schemaVersion: 1,
    machineVersion: "1",
    revision: 1,
    state: "ready",
    context: { count: "wrong" },
    history: [{ invalid: true }],
    outbox: [],
    completedEffects: [],
  };
  const typedDefinition = {
    ...definition,
    validateContext: (
      context: unknown,
    ): context is { count: number } =>
      typeof context === "object" &&
      context !== null &&
      "count" in context &&
      typeof context.count === "number",
  };

  await assert.rejects(
    PersistentMachine.open(typedDefinition, {
      load: () => Promise.resolve(invalidHistory),
      save: () => Promise.resolve(),
    }),
    /Snapshot context is invalid/,
  );
});

void test("sqlite adapter rejects concurrent commits from one revision", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "statekit-sqlite-"));
  const path = join(directory, "machine.sqlite");
  const firstAdapter = new SqliteSnapshotAdapter<{ count: number }>(path);
  const secondAdapter = new SqliteSnapshotAdapter<{ count: number }>(path);
  t.after(() => {
    firstAdapter.close();
    secondAdapter.close();
  });
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = await PersistentMachine.open(definition, firstAdapter);
  const second = await PersistentMachine.open(definition, secondAdapter);

  const outcomes = await Promise.allSettled([
    first.send("INCREMENT"),
    second.send("INCREMENT"),
  ]);

  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  const failure = outcomes.find(
    (outcome): outcome is PromiseRejectedResult => outcome.status === "rejected",
  );
  assert.match(String(failure?.reason), /Concurrent snapshot update/);
  assert.equal((await firstAdapter.load())?.revision, 1);
  assert.equal((await firstAdapter.load())?.context.count, 1);
});

void test("crash recovery restores committed snapshot and ignores orphan temp files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "statekit-crash-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "snapshot.json");
  const orphan = join(directory, ".crash.tmp");
  await writeFile(orphan, '{"partial":true}', "utf8");

  const machine = await PersistentMachine.open(
    definition,
    new JsonFileAdapter(path),
  );
  await machine.send("INCREMENT");

  const restarted = await PersistentMachine.open(
    definition,
    new JsonFileAdapter(path),
  );
  assert.equal(restarted.snapshot().context.count, 1);
  assert.equal(restarted.snapshot().revision, 1);
  assert.equal(restarted.snapshot().history.length, 1);
});

