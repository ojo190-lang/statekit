import { rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { mkdir, readFile, unlink } from "node:fs/promises";

import {
  Machine,
  type Definition,
  type Event,
  type Result,
  type Snapshot,
} from "./statekit.ts";

export interface SnapshotAdapter<C> {
  load(): Promise<Snapshot<C> | undefined>;
  save(snapshot: Snapshot<C>): Promise<void>;
}

export class PersistentMachine<C> {
  readonly #definition: Definition<C>;
  readonly #adapter: SnapshotAdapter<C>;
  #machine: Machine<C>;

  private constructor(
    definition: Definition<C>,
    adapter: SnapshotAdapter<C>,
    machine: Machine<C>,
  ) {
    this.#definition = definition;
    this.#adapter = adapter;
    this.#machine = machine;
  }

  static async open<C>(
    definition: Definition<C>,
    adapter: SnapshotAdapter<C>,
  ): Promise<PersistentMachine<C>> {
    const snapshot = await adapter.load();
    return new PersistentMachine(
      definition,
      adapter,
      snapshot
        ? Machine.restore(definition, snapshot)
        : new Machine(definition),
    );
  }

  async send(event: Event, payload: unknown = undefined): Promise<Result> {
    const candidate = Machine.restore(
      this.#definition,
      this.#machine.snapshot(),
    );
    const result = candidate.send(event, payload);
    await this.#adapter.save(candidate.snapshot());
    this.#machine = candidate;
    return result;
  }

  snapshot(): Snapshot<C> {
    return this.#machine.snapshot();
  }
}

export class JsonFileAdapter<C> implements SnapshotAdapter<C> {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<Snapshot<C> | undefined> {
    try {
      const content = await readFile(this.#path, "utf8");
      return JSON.parse(content) as Snapshot<C>;
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  }

  async save(snapshot: Snapshot<C>): Promise<void> {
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
      throw error;
    }
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
