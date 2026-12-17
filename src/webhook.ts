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
  receiptTimestamps?: Record<string, number>;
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
  path?: string;
  method?: string;
  maxBodyBytes?: number;
  maxRequestsPerMinute?: number;
  previousSecrets?: readonly string[];
  receiptTtlSeconds?: number;
  audit?: (entry: { type: string; timestamp: string; remoteAddress?: string; event?: string; status?: number }) => void;
};

export class WebhookOrchestrator<C> {
  readonly #definition: Definition<C>;
  readonly #adapter: WebhookStateAdapter<C>;
  #machine: Machine<C>;
  #receipts: Record<string, WebhookResponse>;
  #receiptTimestamps: Record<string, number>;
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
    this.#receiptTimestamps = structuredClone(stored?.receiptTimestamps ?? {});
    const now = Date.now();
    for (const token of Object.keys(this.#receipts)) {
      this.#receiptTimestamps[token] ??= now;
    }
  }

  static async open<C>(
    definition: Definition<C>,
    adapter: WebhookStateAdapter<C>,
  ): Promise<WebhookOrchestrator<C>> {
    return new WebhookOrchestrator(definition, adapter, await adapter.load());
  }

  async process(request: unknown, receiptTtlSeconds = 7 * 24 * 60 * 60): Promise<WebhookResponse> {
    if (!Number.isSafeInteger(receiptTtlSeconds) || receiptTtlSeconds < 1) throw new RangeError("receiptTtlSeconds must be a positive safe integer");
    const validated = parseRequest(request);
    const operation = this.#queue.then(async () => {
      const now = Date.now();
      for (const [token, createdAt] of Object.entries(this.#receiptTimestamps)) {
        if (now - createdAt > receiptTtlSeconds * 1000) {
          delete this.#receiptTimestamps[token];
          delete this.#receipts[token];
        }
      }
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
        receiptTimestamps: { ...this.#receiptTimestamps, [validated.token]: now },
      });
      this.#machine = candidate;
      this.#receipts[validated.token] = response;
      this.#receiptTimestamps[validated.token] = now;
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
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("WEBHOOK_SECRET must be configured and contain at least 32 bytes");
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
  const path = options.path ?? "/webhooks";
  const method = (options.method ?? "POST").toUpperCase();
  const maxBodyBytes = options.maxBodyBytes ?? 1024 * 1024;
  const maxRequestsPerMinute = options.maxRequestsPerMinute ?? 120;
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 || !Number.isSafeInteger(maxRequestsPerMinute) || maxRequestsPerMinute < 1) {
    throw new Error("Webhook body and rate limits must be positive safe integers");
  }
  const windows = new Map<string, { startedAt: number; count: number }>();
  return createServer((request, response) => {
    void handleRequest(
      orchestrator,
      request,
      response,
      secret,
      eventSet,
      options,
      { path, method, maxBodyBytes, maxRequestsPerMinute, windows },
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
  controls: { path: string; method: string; maxBodyBytes: number; maxRequestsPerMinute: number; windows: Map<string, { startedAt: number; count: number }> },
): Promise<void> {
  const remoteAddress = request.socket.remoteAddress;
  const audit = (type: string, status?: number, event?: string) => {
    try {
      options.audit?.({ type, timestamp: new Date().toISOString(), remoteAddress, ...(event ? { event } : {}), ...(status ? { status } : {}) });
    } catch {
      // Observability failures must not change webhook request handling.
    }
  };
  try {
    if (request.url?.split("?")[0] !== controls.path) {
      sendJson(response, 404, { error: "not found" }); audit("not_found", 404); return;
    }
    if (request.method !== controls.method) {
      response.setHeader("allow", controls.method);
      sendJson(response, 405, { error: "method not allowed" }); audit("method_rejected", 405); return;
    }
    const nowMs = Date.now();
    const key = remoteAddress ?? "unknown";
    for (const [address, entry] of controls.windows) {
      if (nowMs - entry.startedAt >= 60_000) controls.windows.delete(address);
    }
    if (!controls.windows.has(key) && controls.windows.size >= 10_000) {
      sendJson(response, 503, { error: "temporarily unavailable" }); audit("rate_limiter_capacity", 503); return;
    }
    const window = controls.windows.get(key);
    if (!window || nowMs - window.startedAt >= 60_000) controls.windows.set(key, { startedAt: nowMs, count: 1 });
    else if (++window.count > controls.maxRequestsPerMinute) { sendJson(response, 429, { error: "rate limit exceeded" }); audit("rate_limited", 429); return; }
    const timestamp = singleHeader(request, "x-webhook-timestamp");
    const signature = singleHeader(request, "x-webhook-signature");
    const contentLength = request.headers["content-length"];
    if (contentLength !== undefined && (!/^\d+$/.test(contentLength) || Number(contentLength) > controls.maxBodyBytes)) throw new RequestBodyTooLargeError();
    const body = await readBody(request, controls.maxBodyBytes);
    const secrets = [secret, ...(options.previousSecrets ?? [])].filter((value) => Buffer.byteLength(value, "utf8") >= 32);
    if (!verifyAnySignature(secrets, timestamp, signature, body, options)) throw new WebhookAuthenticationError();
    const input = parseRequest(JSON.parse(body) as unknown);
    if (!allowedEvents.has(input.event)) {
      sendJson(response, 403, { error: "webhook event is not authorized" }); audit("event_rejected", 403, input.event);
      return;
    }
    const result = await orchestrator.process(input, options.receiptTtlSeconds ?? 7 * 24 * 60 * 60);
    const status = statusFor(result.result);
    sendJson(response, status, result); audit(result.duplicate ? "duplicate" : "processed", status, input.event);
  } catch (error) {
    const authentication = error instanceof WebhookAuthenticationError;
    const badInput = error instanceof TypeError || error instanceof SyntaxError;
    const tooLarge = error instanceof RequestBodyTooLargeError;
    const status = authentication ? 401 : tooLarge ? 413 : badInput ? 400 : 500;
    const message = authentication ? "invalid webhook authentication" : tooLarge ? "request body too large" : badInput ? "invalid webhook request" : "internal server error";
    audit("request_failed", status);
    sendJson(response, status, { error: message });
  }
}

function verifyAnySignature(secrets: readonly string[], timestamp: string, signature: string, body: string, options: WebhookServerOptions): boolean {
  for (const secret of secrets) {
    try { verifySignature(secret, timestamp, signature, body, options); return true; } catch { /* try the next active rotation key */ }
  }
  return false;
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

class RequestBodyTooLargeError extends Error {}

function parseRequest(value: unknown): WebhookRequest {
  if (
    typeof value !== "object" ||
    value === null ||
    !("token" in value) ||
    !("event" in value) ||
    typeof value.token !== "string" ||
    typeof value.event !== "string" ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(value.token) ||
    value.event.length === 0
  ) {
    throw new TypeError("Webhook requires an event and a 32-byte-random base64url token (43-128 characters)");
  }

  return {
    token: value.token,
    event: value.event,
    ...("payload" in value ? { payload: value.payload } : {}),
  };
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > maxBytes) throw new RequestBodyTooLargeError();
    chunks.push(buffer);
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
