import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { TOOLS } from "./tools.js";
import type { Order } from "./types.js";

export type Message = Anthropic.MessageParam;
export type Block = Anthropic.ContentBlock;

/** One model turn: the conversation so far in, the next content blocks out. */
export interface Model {
  next(system: string, messages: Message[]): Promise<Block[]>;
}

export class ClaudeModel implements Model {
  constructor(
    private readonly client: Anthropic,
    private readonly model: string,
  ) {}

  async next(system: string, messages: Message[]): Promise<Block[]> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1500,
      system,
      messages,
      tools: TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: z.toJSONSchema(tool.schema) as Anthropic.Tool.InputSchema,
      })),
    });
    if (response.stop_reason === "max_tokens") throw new Error("The model reply was cut off");
    return response.content;
  }
}

/**
 * Offline stand-in used for the demo and tests. It follows fixed rules through
 * the same loop, tools and policy checks that Claude uses.
 */
export class ScriptedModel implements Model {
  private calls = 0;

  async next(_system: string, messages: Message[]): Promise<Block[]> {
    const ticket = String(messages[0]?.content).toLowerCase();
    const results = messages
      .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
      .filter((block) => block.type === "tool_result");
    const last = results.at(-1);

    if (results.length === 0) return [this.use("read_policies", {}), this.use("list_orders", {})];
    if (results.length === 2) {
      if (/password|hacked|legal|lawyer/.test(ticket)) {
        return [this.use("escalate", { reason: "Account security or legal request" })];
      }
      const orders = JSON.parse(String(last?.content)) as Order[];
      const order = orders.find((item) => ticket.includes(item.id.toLowerCase()));
      if (!order) {
        return [
          this.use("propose_reply", {
            message:
              "Thanks for getting in touch. Could you send us your order number so we can look into this?",
          }),
        ];
      }
      return [
        this.use("propose_refund", {
          orderId: order.id,
          amountCents: order.totalCents - order.refundedCents,
          reason: "Customer reported a problem with the item",
        }),
      ];
    }
    if (results.length === 3 && last?.is_error) {
      return [this.use("escalate", { reason: String(last.content) })];
    }
    if (results.length === 3 && JSON.stringify(messages).includes('"name":"propose_refund"')) {
      return [
        this.use("propose_reply", {
          message:
            "I'm sorry about the trouble with your order. We've refunded it in full to your original payment method, and there's no need to send the item back.",
        }),
      ];
    }
    return [{ type: "text", text: "Finished.", citations: null } as Block];
  }

  private use(name: string, input: object): Block {
    this.calls += 1;
    return { type: "tool_use", id: `call_${this.calls}`, name, input } as Block;
  }
}
