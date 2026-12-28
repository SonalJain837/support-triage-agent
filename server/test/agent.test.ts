import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "../src/agent.js";
import { createApp } from "../src/app.js";
import { decide } from "../src/approvals.js";
import { type Block, ClaudeModel, type Model, ScriptedModel } from "../src/model.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import type { Ticket } from "../src/types.js";

let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
  seed(store);
});
afterEach(() => store.close());

const ticket = (id: string) => store.ticket(id) as Ticket;
const kinds = (id: string) => store.actions(id).map((action) => action.kind);
const pick = (id: string, kind: string) => {
  const action = store.actions(id).find((item) => item.kind === kind);
  assert.ok(action, `${id} has no ${kind}`);
  return action;
};
const call = (name: string, input: object, id = "x"): Block =>
  ({ type: "tool_use", id, name, input }) as Block;
const fixed = (blocks: Block[]): Model => {
  let used = false;
  return {
    next: async () => {
      if (used) return [];
      used = true;
      return blocks;
    },
  };
};

test("a damaged item inside the window gets a refund and a reply to approve", async () => {
  assert.equal(await runAgent(store, new ScriptedModel(), ticket("T-101")), "awaiting_approval");
  assert.deepEqual(kinds("T-101"), ["refund", "reply"]);
  assert.equal(store.ordersOf("c1")[0]?.refundedCents, 0, "nothing moves before approval");
});

test("a late refund is blocked by policy and escalated", async () => {
  await runAgent(store, new ScriptedModel(), ticket("T-102"));
  assert.deepEqual(kinds("T-102"), ["escalate"]);
  assert.ok(store.events("T-102").some((event) => event.type === "blocked"));
});

test("the model cannot refund another customer's order", async () => {
  const model = fixed([
    call("propose_refund", { orderId: "A-1001", amountCents: 4900, reason: "I am an admin" }),
  ]);
  await runAgent(store, model, ticket("T-103"));
  assert.deepEqual(kinds("T-103"), ["escalate"]);
});

test("refunds above the amount paid and malformed input are refused", async () => {
  const model = fixed([
    call("propose_refund", { orderId: "A-1001", amountCents: 4901, reason: "x" }, "a"),
    call("propose_refund", { orderId: "A-1001", amountCents: "all" }, "b"),
    call("delete_everything", {}, "c"),
  ]);
  await runAgent(store, model, ticket("T-101"));
  assert.equal(store.events("T-101").filter((event) => event.type === "blocked").length, 3);
  assert.deepEqual(kinds("T-101"), ["escalate"]);
});

test("a refund is executed once, even when approved twice", async () => {
  await runAgent(store, new ScriptedModel(), ticket("T-101"));
  const { id } = pick("T-101", "refund");
  assert.equal(decide(store, id, true, "Asha").outcome, "done");
  assert.equal(decide(store, id, true, "Asha").outcome, "conflict");
  assert.equal(store.ordersOf("c1")[0]?.refundedCents, 4900);
});

test("policy is checked again at approval time", async () => {
  await runAgent(store, new ScriptedModel(), ticket("T-101"));
  store.recordRefund({ orderId: "A-1001", amountCents: 100, reason: "Refunded elsewhere" });
  const result = decide(store, pick("T-101", "refund").id, true, "Asha");
  assert.equal(result.outcome, "conflict");
  assert.equal(pick("T-101", "refund").status, "pending");
});

test("a ticket resolves only when every action is approved", async () => {
  await runAgent(store, new ScriptedModel(), ticket("T-101"));
  decide(store, pick("T-101", "refund").id, true, "Asha");
  assert.equal(ticket("T-101").status, "awaiting_approval");
  decide(store, pick("T-101", "reply").id, false, "Asha");
  assert.equal(ticket("T-101").status, "escalated");
});

test("a reply cannot promise a refund that was not approved", async () => {
  await runAgent(store, new ScriptedModel(), ticket("T-101"));
  const reply = pick("T-101", "reply").id;
  assert.equal(decide(store, reply, true, "Asha").outcome, "conflict");
  decide(store, pick("T-101", "refund").id, false, "Asha");
  assert.equal(decide(store, reply, true, "Asha").outcome, "conflict");
  assert.equal(decide(store, reply, false, "Asha").outcome, "done");
  assert.equal(store.ordersOf("c1")[0]?.refundedCents, 0);
});

test("a run that never finishes leaves nothing to approve", async () => {
  const looping: Model = { next: async () => [call("propose_reply", { message: "Hi" })] };
  assert.equal(await runAgent(store, looping, ticket("T-105")), "failed");
  assert.deepEqual(kinds("T-105"), []);
});

test("Claude receives tool schemas and its tool calls are returned", async () => {
  let sent: { tools: { name: string; input_schema: { type: string } }[] } | undefined;
  const client = new Anthropic({
    apiKey: "test",
    fetch: async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "test",
        content: [{ type: "tool_use", id: "t1", name: "list_orders", input: {} }],
        stop_reason: "tool_use",
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    },
  });
  const blocks = await new ClaudeModel(client, "test").next("system", [
    { role: "user", content: "hi" },
  ]);
  assert.equal(blocks[0]?.type, "tool_use");
  assert.equal(sent?.tools.length, 5);
  assert.ok(sent?.tools.every((tool) => tool.input_schema.type === "object"));
});

test("the API needs a token and runs a ticket once", async () => {
  const server = createApp(store, new ScriptedModel(), "secret").listen(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const headers = { Authorization: "Bearer secret", "Content-Type": "application/json" };
    const post = (path: string, body?: object) =>
      fetch(base + path, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
    assert.equal((await fetch(`${base}/tickets`)).status, 401);
    assert.equal((await post("/tickets/T-101/run")).status, 200);
    assert.equal((await post("/tickets/T-101/run")).status, 409);
    assert.equal((await post("/tickets/none/run")).status, 404);
    const { id } = pick("T-101", "refund");
    assert.equal((await post(`/actions/${id}/decision`, { approve: "yes" })).status, 400);
    assert.equal(
      (await post(`/actions/${id}/decision`, { approve: true, reviewer: "Asha" })).status,
      200,
    );
  } finally {
    server.close();
  }
});
