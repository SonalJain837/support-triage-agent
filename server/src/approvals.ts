import { refundProblem } from "./policy.js";
import type { Store } from "./store.js";
import type { RefundPayload } from "./types.js";

export type Decision =
  | { outcome: "done" }
  | { outcome: "not_found" }
  | { outcome: "conflict"; reason: string };

export function decide(
  store: Store,
  actionId: string,
  approve: boolean,
  reviewer: string,
  now: Date = new Date(),
): Decision {
  return store.transaction(() => {
    const action = store.action(actionId);
    const ticket = action && store.ticket(action.ticketId);
    if (!action || !ticket) return { outcome: "not_found" };
    if (action.status !== "pending" || ticket.status !== "awaiting_approval") {
      return { outcome: "conflict", reason: "This action has already been decided." };
    }

    if (approve && action.kind === "refund") {
      // The order may have changed since the agent ran, so the policy runs again.
      const refund = action.payload as RefundPayload;
      const order = store.ordersOf(ticket.customerId).find((item) => item.id === refund.orderId);
      const problem = refundProblem(refund, order, now);
      if (problem) return { outcome: "conflict", reason: problem };
      store.recordRefund(refund);
    }

    if (approve && action.kind === "reply") {
      // The reply may promise the refund, so it cannot go out without it.
      const refund = store.actions(ticket.id).find((item) => item.kind === "refund");
      if (refund?.status === "pending") {
        return { outcome: "conflict", reason: "Decide the refund before the reply." };
      }
      if (refund?.status === "rejected") {
        return { outcome: "conflict", reason: "The refund was rejected, so reject this reply too." };
      }
    }

    store.decide(actionId, approve ? "approved" : "rejected", reviewer);
    store.addEvent(ticket.id, "decision", `${approve ? "Approved" : "Rejected"} ${action.kind}`, reviewer);

    const actions = store.actions(ticket.id);
    if (actions.every((item) => item.status !== "pending")) {
      // Anything a reviewer turned down still needs a person.
      const escalated = actions.some(
        (item) => item.kind === "escalate" || item.status === "rejected",
      );
      store.setStatus(ticket.id, escalated ? "escalated" : "resolved");
    }
    return { outcome: "done" };
  });
}
