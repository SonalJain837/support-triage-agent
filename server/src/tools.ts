import { z } from "zod";
import { POLICIES, refundProblem } from "./policy.js";
import type { Store } from "./store.js";
import type { Ticket } from "./types.js";

export interface ToolContext {
  store: Store;
  ticket: Ticket;
  now: () => Date;
}

export interface ToolResult {
  content: string;
  isError: boolean;
}

interface Tool<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>, context: ToolContext) => ToolResult;
}

const ok = (value: unknown): ToolResult => ({ content: JSON.stringify(value), isError: false });
const refuse = (reason: string): ToolResult => ({ content: reason, isError: true });
const define = <S extends z.ZodType>(tool: Tool<S>): Tool<z.ZodType> =>
  tool as unknown as Tool<z.ZodType>;

const hasPending = ({ store, ticket }: ToolContext, kind: string) =>
  store.actions(ticket.id).some((action) => action.kind === kind && action.status === "pending");

export const TOOLS: Tool<z.ZodType>[] = [
  define({
    name: "list_orders",
    description: "List the orders of the customer who opened this ticket.",
    schema: z.object({}),
    // The customer comes from the ticket, never from the model, so text inside
    // a ticket cannot be used to read someone else's orders.
    run: (_input, { store, ticket }) => ok(store.ordersOf(ticket.customerId)),
  }),
  define({
    name: "read_policies",
    description: "Read the support policies. Check these before proposing a refund.",
    schema: z.object({}),
    run: () => ok(POLICIES),
  }),
  define({
    name: "propose_refund",
    description: "Propose a refund. A person must approve it before any money moves.",
    schema: z.object({
      orderId: z.string(),
      amountCents: z.number().int().positive(),
      reason: z.string().min(1).max(300),
    }),
    run: (input, context) => {
      const { store, ticket, now } = context;
      const order = store.ordersOf(ticket.customerId).find((item) => item.id === input.orderId);
      const problem = refundProblem(input, order, now());
      if (problem) return refuse(problem);
      if (hasPending(context, "refund")) return refuse("A refund is already waiting for approval.");
      store.addAction(ticket.id, "refund", input);
      return ok({ status: "waiting for approval" });
    },
  }),
  define({
    name: "propose_reply",
    description: "Propose the reply to send to the customer. A person must approve it.",
    schema: z.object({ message: z.string().min(1).max(2000) }),
    run: (input, context) => {
      if (hasPending(context, "reply")) return refuse("A reply is already waiting for approval.");
      context.store.addAction(context.ticket.id, "reply", input);
      return ok({ status: "waiting for approval" });
    },
  }),
  define({
    name: "escalate",
    description: "Hand the ticket to a person when policy does not allow you to resolve it.",
    schema: z.object({ reason: z.string().min(1).max(300) }),
    run: (input, context) => {
      if (hasPending(context, "escalate")) return refuse("The ticket is already escalated.");
      context.store.addAction(context.ticket.id, "escalate", input);
      return ok({ status: "escalated" });
    },
  }),
];

export function runTool(name: string, input: unknown, context: ToolContext): ToolResult {
  const tool = TOOLS.find((item) => item.name === name);
  if (!tool) return refuse(`Unknown tool: ${name}`);
  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) return refuse(z.prettifyError(parsed.error));
  return tool.run(parsed.data, context);
}
