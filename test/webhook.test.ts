import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Decisions } from "../src/statekit.ts";
import {
  WebhookOrchestrator,
  SqliteWebhookStateAdapter,
  type WebhookState,
  type WebhookStateAdapter,
  type WebhookResponse,
  createWebhookServer,
  webhookSignature,
} from "../src/webhook.ts";

const definition = {
  initial: "ready",
  context: { count: 0 },
  transitions: [{ from: "ready", on: "STEP", to: "ready" }],
};

void test("webhook processes a valid event once and returns duplicate receipt", async () => {
  const { orchestrator, adapter } = await setup();

  const first = await orchestrator.process({ token: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", event: "STEP" });
  const duplicate = await orchestrator.process({
    token: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    event: "STEP",
  });

  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(adapter.writes, 1);
});

void test("denied decisions map to partial success", async () => {
  const { orchestrator } = await setup();
  const denied = await orchestrator.process({
    token: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    event: "MISSING",
  });
  assert.equal(denied.result.decision, Decisions.Denied);
});

void test("invalid request is rejected before persistence", async () => {
  const { orchestrator, adapter } = await setup();
  await assert.rejects(orchestrator.process({ event: "" }), /token and event/);
  assert.equal(adapter.writes, 0);
});

void test("failed atomic write does not publish state or receipt", async () => {
  const { orchestrator, adapter } = await setup();
  adapter.fail = true;

  await assert.rejects(
    orchestrator.process({ token: "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", event: "STEP" }),
    /storage unavailable/,
  );

  adapter.fail = false;
  const retried = await orchestrator.process({
    token: "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
    event: "STEP",
  });
  assert.equal(retried.duplicate, false);
  assert.equal(adapter.writes, 1);
  assert.equal(adapter.state?.snapshot?.history.length, 1);
});

void test("sqlite webhook retry restores committed state and receipt", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "statekit-webhook-"));
  const path = join(directory, "webhook.sqlite");
  const firstAdapter = new SqliteWebhookStateAdapter<{ count: number }>(path);
  const first = await WebhookOrchestrator.open(definition, firstAdapter);

  const original = await first.process({ token: "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD", event: "STEP" });
  firstAdapter.close();

  const secondAdapter = new SqliteWebhookStateAdapter<{ count: number }>(path);
  const second = await WebhookOrchestrator.open(definition, secondAdapter);
  t.after(() => secondAdapter.close());
  t.after(() => rm(directory, { recursive: true, force: true }));
  const retry = await second.process({ token: "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD", event: "STEP" });

  assert.equal(original.duplicate, false);
  assert.equal(retry.duplicate, true);
  assert.equal((await secondAdapter.load())?.snapshot?.history.length, 1);
});

void test("http seam requires a valid HMAC signature", async (t) => {
  const { orchestrator } = await setup();
  const server = createWebhookServer(orchestrator, {
    secret: "test-secret-test-secret-test-secret",
    allowedEvents: ["STEP"],
    now: () => new Date(1_000_000),
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const body = JSON.stringify({ token: "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE", event: "STEP" });
  const timestamp = "1000";

  const unsigned = await fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: "POST",
    body,
  });
  assert.equal(unsigned.status, 401);

  const signed = await fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: "POST",
    headers: {
      "x-webhook-timestamp": timestamp,
      "x-webhook-signature": webhookSignature(
        "test-secret-test-secret-test-secret",
        timestamp,
        body,
      ),
    },
    body,
  });
  assert.equal(signed.status, 200);
  assert.equal(
    ((await signed.json()) as WebhookResponse).result.decision,
    Decisions.Applied,
  );
});

void test("http seam rejects stale signatures", async (t) => {
  const { orchestrator } = await setup();
  const server = createWebhookServer(orchestrator, {
    secret: "test-secret-test-secret-test-secret",
    allowedEvents: ["STEP"],
    now: () => new Date(1_000_000),
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const body = JSON.stringify({ token: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", event: "STEP" });
  const timestamp = "1";

  const response = await fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: "POST",
    headers: {
      "x-webhook-timestamp": timestamp,
      "x-webhook-signature": webhookSignature(
        "test-secret-test-secret-test-secret",
        timestamp,
        body,
      ),
    },
    body,
  });
  assert.equal(response.status, 401);
});

void test("http seam rejects an authenticated but unauthorized event", async (t) => {
  const { orchestrator, adapter } = await setup();
  const server = createWebhookServer(orchestrator, {
    secret: "test-secret-test-secret-test-secret",
    allowedEvents: ["STEP"],
    now: () => new Date(1_000_000),
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const body = JSON.stringify({ token: "GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG", event: "CANCEL" });
  const timestamp = "1000";

  const response = await fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: "POST",
    headers: {
      "x-webhook-timestamp": timestamp,
      "x-webhook-signature": webhookSignature(
        "test-secret-test-secret-test-secret",
        timestamp,
        body,
      ),
    },
    body,
  });

  assert.equal(response.status, 403);
  assert.equal(adapter.writes, 0);
});

async function setup() {
  const adapter = new MemoryWebhookStateAdapter<{ count: number }>();
  return {
    adapter,
    orchestrator: await WebhookOrchestrator.open(definition, adapter),
  };
}

class MemoryWebhookStateAdapter<C> implements WebhookStateAdapter<C> {
  state: WebhookState<C> | undefined;
  writes = 0;
  fail = false;

  load(): Promise<WebhookState<C> | undefined> {
    return Promise.resolve(
      this.state ? structuredClone(this.state) : undefined,
    );
  }

  save(state: WebhookState<C>): Promise<void> {
    if (this.fail) {
      return Promise.reject(new Error("storage unavailable"));
    }
    this.state = structuredClone(state);
    this.writes++;
    return Promise.resolve();
  }
}
