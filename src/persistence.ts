import { rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

import {
  Machine,
  StatekitError,
  type Definition,
  type Event,
  type EventPayloads,
  type Result,
  type Snapshot,
  type State,
  type StatekitErrorCode,
} from "./statekit.ts";

export interface SnapshotAdapter<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> {
  load(): Promise<unknown>;
  save(snapshot: Snapshot<C, S, keyof P & Event>): Promise<void>;
  migrate?(snapshot: unknown): unknown;
}

export class PersistentMachine<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> {
  readonly #definition: Definition<C, S, P>;
  readonly #adapter: SnapshotAdapter<C, S, P>;
  #machine: Machine<C, S, P>;

  private constructor(
    definition: Definition<C, S, P>,
    adapter: SnapshotAdapter<C, S, P>,
    machine: Machine<C, S, P>,
  ) {
    this.#definition = definition;
    this.#adapter = adapter;
    this.#machine = machine;
  }

  static async open<C, S extends State, P extends EventPayloads>(
    definition: Definition<C, S, P>,
    adapter: SnapshotAdapter<C, S, P>,
  ): Promise<PersistentMachine<C, S, P>> {
    let loaded: unknown;
    try {
      loaded = await adapter.load();
    } catch (error) {
      throw asStatekitError(
        "adapter.load",
        "load snapshot",
        error,
      );
    }

    let snapshot = loaded;
    if (adapter.migrate) {
      try {
        snapshot = await adapter.migrate(loaded);
      } catch (error) {
        throw asStatekitError(
          "adapter.migrate",
          "migrate snapshot",
          error,
        );
      }
    }

    try {
      return new PersistentMachine(
        definition,
        adapter,
        snapshot
          ? Machine.restore(definition, snapshot)
          : new Machine(definition),
      );
    } catch (error) {
      throw asStatekitError(
        "snapshot.restore",
        "restore snapshot",
        error,
      );
    }
  }

  async send<E extends keyof P & Event>(
    event: E,
    ...args: undefined extends P[E]
      ? [payload?: P[E]]
      : [payload: P[E]]
  ): Promise<Result<S, E>> {
    const candidate = Machine.restore(
      this.#definition,
      this.#machine.snapshot(),
    );
    const result = candidate.send(event, ...args);
    try {
      await this.#adapter.save(candidate.snapshot());
    } catch (error) {
      throw asStatekitError(
        "adapter.save",
        "save snapshot after send",
        error,
      );
    }
    this.#machine = candidate;
    return result;
  }

  async executeEffects(
    handler: Parameters<Machine<C, S, P>["executeEffects"]>[0],
  ): Promise<void> {
    const candidate = Machine.restore(
      this.#definition,
      this.#machine.snapshot(),
    );
    try {
      await candidate.executeEffects(handler);
    } catch (error) {
      throw asStatekitError(
        "effect.execution",
        "execute persisted effects",
        error,
      );
    }
    try {
      await this.#adapter.save(candidate.snapshot());
    } catch (error) {
      throw asStatekitError(
        "adapter.save",
        "save snapshot after effect execution",
        error,
      );
    }
    this.#machine = candidate;
  }

  snapshot(): Snapshot<C, S, keyof P & Event> {
    return this.#machine.snapshot();
  }
}

export class JsonFileAdapter<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> implements SnapshotAdapter<C, S, P> {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<
    Snapshot<C, S, keyof P & Event> | undefined
  > {
    try {
      const content = await readFile(this.#path, "utf8");
      return JSON.parse(content) as Snapshot<C, S, keyof P & Event>;
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        return undefined;
      }
      throw asStatekitError(
        "adapter.load",
        "load JSON snapshot",
        error,
      );
    }
  }

  async save(snapshot: Snapshot<C, S, keyof P & Event>): Promise<void> {
    await mkdir(dirname(this.#path), { recursive: true });
    const temporaryPath = join(
      dirname(this.#path),
      `.${randomUUID()}.tmp`,
    );

    try {
      await writeFile(
        temporaryPath,
        `${JSON.stringify(snapshot, null, 2)}\n`,
        "utf8",
      );
      await rename(temporaryPath, this.#path);
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw asStatekitError(
        "adapter.save",
        "save JSON snapshot",
        error,
      );
    }
  }
}

export class SqliteSnapshotAdapter<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> implements SnapshotAdapter<C, S, P> {
  readonly #database: DatabaseSync;
  readonly #table: string;

  constructor(path: string, table = "statekit_snapshots") {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
      throw new Error("SQLite table name must be a safe identifier");
    }
    this.#database = new DatabaseSync(path);
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        snapshot TEXT NOT NULL
      )
    `);
    this.#table = table;
  }

  load(): Promise<Snapshot<C, S, keyof P & Event> | undefined> {
    try {
      const row = this.#database
        .prepare(`SELECT snapshot FROM ${this.#table} WHERE id = 1`)
        .get() as { snapshot: string } | undefined;
      return Promise.resolve(
        row
          ? (JSON.parse(row.snapshot) as Snapshot<C, S, keyof P & Event>)
          : undefined,
      );
    } catch (error) {
      throw asStatekitError(
        "adapter.load",
        "load SQLite snapshot",
        error,
      );
    }
  }

  async save(snapshot: Snapshot<C, S, keyof P & Event>): Promise<void> {
    await Promise.resolve();
    const database = this.#database;
    database.exec("BEGIN IMMEDIATE");
    try {
      const current = database
        .prepare(`SELECT revision FROM ${this.#table} WHERE id = 1`)
        .get() as { revision: number } | undefined;
      if ((current?.revision ?? 0) !== snapshot.revision - 1) {
        throw new StatekitError(
          "concurrency",
          "save SQLite snapshot",
          `Concurrent snapshot update: expected revision ${snapshot.revision - 1}`,
        );
      }
      database
        .prepare(
          `INSERT INTO ${this.#table} (id, revision, snapshot)
           VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             revision = excluded.revision,
             snapshot = excluded.snapshot`,
        )
        .run(snapshot.revision, JSON.stringify(snapshot));
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw asStatekitError(
        "adapter.save",
        "save SQLite snapshot",
        error,
      );
    }
  }

  close(): void {
    this.#database.close();
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function asStatekitError(
  code: StatekitErrorCode,
  operation: string,
  error: unknown,
): StatekitError {
  if (error instanceof StatekitError) {
    return error;
  }
  const message =
    error instanceof Error
      ? `${operation} failed: ${error.message}`
      : `${operation} failed`;
  return new StatekitError(code, operation, message, error);
}
