export interface Ticket {
  id: string;
  customerName: string;
  subject: string;
  body: string;
  status: "new" | "running" | "awaiting_approval" | "resolved" | "escalated" | "failed";
}

interface ActionBase {
  id: string;
  status: "pending" | "approved" | "rejected";
  reviewer: string | null;
}
export type Action = ActionBase &
  (
    | { kind: "refund"; payload: { orderId: string; amountCents: number; reason: string } }
    | { kind: "reply"; payload: { message: string } }
    | { kind: "escalate"; payload: { reason: string } }
  );

export interface TraceEvent {
  id: number;
  type: "tool" | "blocked" | "note" | "decision";
  title: string;
  detail: string;
}

export interface TicketDetail {
  ticket: Ticket;
  actions: Action[];
  events: TraceEvent[];
}

export function createApi(token: string) {
  async function request<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(`/api${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? "The request failed");
    return data;
  }

  return {
    tickets: () => request<Ticket[]>("/tickets"),
    ticket: (id: string) => request<TicketDetail>(`/tickets/${id}`),
    run: (id: string) => request<TicketDetail>(`/tickets/${id}/run`, {}),
    decide: (id: string, approve: boolean, reviewer: string) =>
      request<{ ok: true }>(`/actions/${id}/decision`, { approve, reviewer }),
  };
}

export type Api = ReturnType<typeof createApi>;
