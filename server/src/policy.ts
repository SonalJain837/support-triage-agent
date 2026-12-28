import type { Order, RefundPayload } from "./types.js";

export const REFUND_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

export const POLICIES = [
  {
    topic: "refund",
    text: `Orders can be refunded within ${REFUND_WINDOW_DAYS} days of delivery, up to the amount paid.`,
  },
  {
    topic: "damaged",
    text: "Damaged items qualify for a full refund inside the refund window. No return is needed.",
  },
  { topic: "delivery", text: "Undelivered orders cannot be refunded by support. Escalate them." },
  { topic: "account", text: "Account security and legal requests always go to a person." },
] as const;

/** Returns the reason a refund is not allowed, or null when it is. */
export function refundProblem(
  refund: RefundPayload,
  order: Order | undefined,
  now: Date,
): string | null {
  if (!order) return "The order does not belong to this customer.";
  if (!Number.isInteger(refund.amountCents) || refund.amountCents <= 0) {
    return "The refund amount must be a positive whole number of cents.";
  }
  if (!order.deliveredAt) return "The order has not been delivered.";
  const days = (now.getTime() - Date.parse(order.deliveredAt)) / DAY_MS;
  if (days > REFUND_WINDOW_DAYS) return `The ${REFUND_WINDOW_DAYS}-day refund window has passed.`;
  const available = order.totalCents - order.refundedCents;
  if (refund.amountCents > available) {
    return `Only ${available} cents of this order can still be refunded.`;
  }
  return null;
}
