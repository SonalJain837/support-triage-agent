import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { type Action, type Api, createApi, type Ticket, type TicketDetail } from "./api";

const STATUS: Record<Ticket["status"], string> = {
  new: "New",
  running: "Running",
  awaiting_approval: "Needs approval",
  resolved: "Resolved",
  escalated: "With a person",
  failed: "Failed",
};
const KIND: Record<Action["kind"], string> = {
  refund: "Refund",
  reply: "Reply to customer",
  escalate: "Hand to a person",
};
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const message = (error: unknown) => (error instanceof Error ? error.message : "Something failed");

interface Session {
  api: Api;
  reviewer: string;
}

export function App() {
  const [session, setSession] = useState<Session>();
  return session ? <Desk {...session} /> : <SignIn onSignIn={setSession} />;
}

function SignIn({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const api = createApi(String(form.get("token")));
    try {
      await api.tickets();
      onSignIn({ api, reviewer: String(form.get("reviewer")).trim() });
    } catch (reason) {
      setError(message(reason));
    }
  }

  return (
    <form className="sign-in" onSubmit={(event) => void submit(event)}>
      <h1>Support Desk</h1>
      <label>
        Your name
        <input name="reviewer" required maxLength={80} pattern=".*\S.*" />
      </label>
      <label>
        Reviewer token
        <input name="token" type="password" required autoComplete="off" />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary">Open desk</button>
    </form>
  );
}

function Desk({ api, reviewer }: Session) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<TicketDetail>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef("");

  const open = useCallback(
    async (id: string) => {
      latest.current = id;
      setSelected(id);
      setError("");
      try {
        const [list, next] = await Promise.all([api.tickets(), api.ticket(id)]);
        // A slower response for a ticket the user has left is ignored.
        if (latest.current !== id) return;
        setTickets(list);
        setDetail(next);
      } catch (reason) {
        if (latest.current === id) setError(message(reason));
      }
    },
    [api],
  );

  useEffect(() => {
    api
      .tickets()
      .then((list) => {
        setTickets(list);
        if (list[0]) void open(list[0].id);
      })
      .catch((reason: unknown) => setError(message(reason)));
  }, [api, open]);

  async function act(work: () => Promise<unknown>) {
    const id = selected;
    setBusy(true);
    let failure = "";
    try {
      await work();
    } catch (reason) {
      failure = message(reason);
    }
    if (latest.current === id) {
      await open(id);
      if (failure) setError(failure);
    }
    setBusy(false);
  }

  const current = detail?.ticket.id === selected ? detail : undefined;
  const canRun = current?.ticket.status === "new" || current?.ticket.status === "failed";

  return (
    <div className="desk">
      <nav aria-label="Tickets">
        <h1>Support Desk</h1>
        <ul>
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <button
                type="button"
                aria-current={ticket.id === selected}
                onClick={() => void open(ticket.id)}
              >
                <strong>{ticket.subject}</strong>
                <span>{ticket.customerName}</span>
                <Status value={ticket.status} />
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <main>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {current && (
          <>
            <header>
              <div>
                <h2>{current.ticket.subject}</h2>
                <p className="muted">
                  {current.ticket.id}, {current.ticket.customerName}
                </p>
              </div>
              {canRun && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void act(() => api.run(selected))}
                >
                  {busy ? "Working..." : "Run agent"}
                </button>
              )}
            </header>
            <blockquote>{current.ticket.body}</blockquote>

            {current.actions.length > 0 && <h3>Proposed actions</h3>}
            {current.actions.map((action) => (
              <section key={action.id} className="action">
                <div>
                  <h4>{KIND[action.kind]}</h4>
                  <ActionBody action={action} />
                </div>
                {action.status === "pending" ? (
                  <div className="buttons">
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void act(() => api.decide(action.id, true, reviewer))}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act(() => api.decide(action.id, false, reviewer))}
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  <p className={`decided ${action.status}`}>
                    {action.status === "approved" ? "Approved" : "Rejected"} by {action.reviewer}
                  </p>
                )}
              </section>
            ))}

            {current.events.length > 0 && <h3>What the agent did</h3>}
            <ol className="trace">
              {current.events.map((event) => (
                <li key={event.id} className={event.type}>
                  <strong>{event.type === "blocked" ? `Blocked: ${event.title}` : event.title}</strong>
                  {event.detail !== "{}" && <span>{event.detail}</span>}
                </li>
              ))}
            </ol>
          </>
        )}
      </main>
    </div>
  );
}

function Status({ value }: { value: Ticket["status"] }) {
  return <span className={`status ${value}`}>{STATUS[value]}</span>;
}

function ActionBody({ action }: { action: Action }) {
  switch (action.kind) {
    case "refund":
      return (
        <p>
          <b>{money.format(action.payload.amountCents / 100)}</b> on order {action.payload.orderId}.{" "}
          {action.payload.reason}.
        </p>
      );
    case "reply":
      return <p>{action.payload.message}</p>;
    case "escalate":
      return <p>{action.payload.reason}</p>;
  }
}
