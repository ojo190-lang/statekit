import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";

import { Machine, Decisions, type Definition, type Result, type Snapshot } from "./statekit.ts";
import { JsonFileAdapter } from "./persistence.ts";

export type WebhookRequest = {
  token: string;
  event: string;
  payload?: unknown;
};

export type WebhookResponse = {
  duplicate: boolean;
  result: Result;
};

export type WebhookState<C> = {
  snapshot?: Snapshot<C>;
  receipts: Record<string, WebhookResponse>;
};

export interface WebhookStateAdapter<C> {
  load(): Promise<WebhookState<C> | undefined>;
  save(state: WebhookState<C>): Promise<void>;
}

export type WebhookServerOptions = {
  secret?: string;
  allowedEvents?: readonly string[];
  maxAgeSeconds?: number;
  now?: () => Date;
};

export class WebhookOrchestrator<C> {
  readonly #definition: Definition<C>;
  readonly #adapter: WebhookStateAdapter<C>;
  #machine: Machine<C>;
  #receipts: Record<string, WebhookResponse>;
  #queue = Promise.resolve();

  private constructor(
    definition: Definition<C>,
    adapter: WebhookStateAdapter<C>,
    stored: WebhookState<C> | undefined,
  ) {
    this.#definition = definition;
    this.#adapter = adapter;
    this.#machine = stored?.snapshot
      ? Machine.restore(definition, stored.snapshot)
      : new Machine(definition);
    this.#receipts = structuredClone(stored?.receipts ?? {});
  }

  static async open<C>(
    definition: Definition<C>,
    adapter: WebhookStateAdapter<C>,
  ): Promise<WebhookOrchestrator<C>> {
    return new WebhookOrchestrator(definition, adapter, await adapter.load());
  }

  async process(request: unknown): Promise<WebhookResponse> {
    const validated = parseRequest(request);
    const operation = this.#queue.then(async () => {
      const previous = this.#receipts[validated.token];
      if (previous) {
        return { ...previous, duplicate: true };
      }

      const candidate = Machine.restore(this.#definition, this.#machine.snapshot());
      const result = candidate.send(validated.event, validated.payload);
      const response = { duplicate: false, result };
      await this.#adapter.save({
        snapshot: candidate.snapshot(),
        receipts: {
          ...this.#receipts,
          [validated.token]: response,
        },
      });
      this.#machine = candidate;
      this.#receipts[validated.token] = response;
      return response;
    });
    this.#queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return await operation;
  }
}

export class JsonWebhookStateAdapter<C>
  implements WebhookStateAdapter<C>
{
  readonly #file: JsonFileAdapter<WebhookState<C>>;

  constructor(path: string) {
    this.#file = new JsonFileAdapter(path);
  }

  async load(): Promise<WebhookState<C> | undefined> {
    const snapshot = await this.#file.load();
    return snapshot?.context;
  }

  async save(state: WebhookState<C>): Promise<void> {
    await this.#file.save({
      schemaVersion: 1,
      machineVersion: "1",
      revision: 0,
      state: "webhook-state",
      context: state,
      history: [],
      outbox: [],
      completedEffects: [],
    });
  }
}

export class SqliteWebhookStateAdapter<C>
  implements WebhookStateAdapter<C>
{
  readonly #database: DatabaseSync;
  readonly #table: string;

  constructor(path: string, table = "statekit_webhooks") {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
      throw new Error("SQLite table name must be a safe identifier");
    }
    this.#database = new DatabaseSync(path);
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state TEXT NOT NULL
      )
    `);
    this.#table = table;
  }

  load(): Promise<WebhookState<C> | undefined> {
    const row = this.#database
      .prepare(`SELECT state FROM ${this.#table} WHERE id = 1`)
      .get() as { state: string } | undefined;
    return Promise.resolve(
      row ? (JSON.parse(row.state) as WebhookState<C>) : undefined,
    );
  }

  async save(state: WebhookState<C>): Promise<void> {
    await Promise.resolve();
    const database = this.#database;
    database.exec("BEGIN IMMEDIATE");
    try {
      const row = database
        .prepare(`SELECT state FROM ${this.#table} WHERE id = 1`)
        .get() as { state: string } | undefined;
      const stored = row
        ? (JSON.parse(row.state) as WebhookState<C>)
        : undefined;
      const storedRevision = stored?.snapshot?.revision ?? 0;
      if (
        state.snapshot &&
        storedRevision !== state.snapshot.revision - 1
      ) {
        throw new Error("Concurrent webhook snapshot update");
      }
      database
        .prepare(
          `INSERT INTO ${this.#table} (id, state)
           VALUES (1, ?)
           ON CONFLICT(id) DO UPDATE SET state = excluded.state`,
        )
        .run(JSON.stringify(state));
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.#database.close();
  }
}

export function createWebhookServer<C>(
  orchestrator: WebhookOrchestrator<C>,
  options: WebhookServerOptions = {},
) {
  const secret = options.secret ?? process.env.WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("WEBHOOK_SECRET is required");
  }
  const allowedEvents =
    options.allowedEvents ??
    process.env.WEBHOOK_ALLOWED_EVENTS?.split(",")
      .map((event) => event.trim())
      .filter(Boolean);
  if (!allowedEvents?.length) {
    throw new Error("WEBHOOK_ALLOWED_EVENTS is required");
  }
  const eventSet = new Set(allowedEvents);
  return createServer((request, response) => {
    void handleRequest(
      orchestrator,
      request,
      response,
      secret,
      eventSet,
      options,
    );
  });
}

export function webhookSignature(
  secret: string,
  timestamp: string,
  body: string,
): string {
  return `sha256=${createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex")}`;
}

async function handleRequest<C>(
  orchestrator: WebhookOrchestrator<C>,
  request: IncomingMessage,
  response: ServerResponse,
  secret: string,
  allowedEvents: ReadonlySet<string>,
  options: WebhookServerOptions,
): Promise<void> {
  try {
    const timestamp = singleHeader(request, "x-webhook-timestamp");
    const signature = singleHeader(request, "x-webhook-signature");
    const body = await readBody(request);
    verifySignature(secret, timestamp, signature, body, options);
    const input = parseRequest(JSON.parse(body) as unknown);
    if (!allowedEvents.has(input.event)) {
      sendJson(response, 403, { error: "webhook event is not authorized" });
      return;
    }
    const result = await orchestrator.process(input);
    sendJson(response, statusFor(result.result), result);
  } catch (error) {
    const authentication = error instanceof WebhookAuthenticationError;
    const badInput = error instanceof TypeError || error instanceof SyntaxError;
    const status = authentication ? 401 : badInput ? 400 : 500;
    const message =
      authentication ? "invalid webhook authentication" : error instanceof Error
        ? error.message
        : "invalid webhook request";
    sendJson(response, status, { error: message });
  }
}

function verifySignature(
  secret: string,
  timestamp: string,
  signature: string,
  body: string,
  options: WebhookServerOptions,
): void {
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds)) {
    throw new WebhookAuthenticationError();
  }
  const age = Math.abs((options.now?.().getTime() ?? Date.now()) / 1000 - seconds);
  if (age > (options.maxAgeSeconds ?? 300)) {
    throw new WebhookAuthenticationError();
  }

  const expected = Buffer.from(webhookSignature(secret, timestamp, body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new WebhookAuthenticationError();
  }
}

class WebhookAuthenticationError extends Error {}

function singleHeader(request: IncomingMessage, name: string): string {
  const value = request.headers[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new WebhookAuthenticationError();
  }
  return value;
}

export function statusFor(result: Result): number {
  return result.decision === Decisions.Unclear ||
    result.decision === Decisions.Denied
    ? 207
    : 200;
}

function parseRequest(value: unknown): WebhookRequest {
  if (
    typeof value !== "object" ||
    value === null ||
    !("token" in value) ||
    !("event" in value) ||
    typeof value.token !== "string" ||
    typeof value.event !== "string" ||
    value.token.length === 0 ||
    value.event.length === 0
  ) {
    throw new TypeError("Webhook requires non-empty token and event");
  }

  return {
    token: value.token,
    event: value.event,
    ...("payload" in value ? { payload: value.payload } : {}),
  };
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(
      Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk)),
    );
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
