export type TicketStatus = "new" | "running" | "awaiting_approval" | "resolved" | "escalated" | "failed";
export type ActionKind = "refund" | "reply" | "escalate";
export type ActionStatus = "pending" | "approved" | "rejected";

export interface Ticket {
  id: string;
  customerId: string;
  customerName: string;
  subject: string;
  body: string;
  status: TicketStatus;
  createdAt: string;
}

export interface Order {
  id: string;
  customerId: string;
  item: string;
  totalCents: number;
  refundedCents: number;
  deliveredAt: string | null;
}

export interface Action {
  id: string;
  ticketId: string;
  kind: ActionKind;
  payload: RefundPayload | ReplyPayload | EscalatePayload;
  status: ActionStatus;
  reviewer: string | null;
  decidedAt: string | null;
}

export interface RefundPayload {
  orderId: string;
  amountCents: number;
  reason: string;
}
export interface ReplyPayload {
  message: string;
}
export interface EscalatePayload {
  reason: string;
}

export interface TraceEvent {
  id: number;
  ticketId: string;
  type: "tool" | "blocked" | "note" | "decision";
  title: string;
  detail: string;
  createdAt: string;
}
