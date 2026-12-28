import { timingSafeEqual } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { decide } from "./approvals.js";
import type { Model } from "./model.js";
import type { Store } from "./store.js";

const decisionSchema = z.object({
  approve: z.boolean(),
  reviewer: z.string().trim().min(1).max(80),
});

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApp(store: Store, model: Model, reviewerToken: string) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use("/api", (request, response, next) => {
    const token = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
    if (sameToken(token, reviewerToken)) return next();
    response.status(401).json({ error: "Missing or invalid reviewer token" });
  });

  const detail = (id: string) => {
    const ticket = store.ticket(id);
    return ticket && { ticket, actions: store.actions(id), events: store.events(id) };
  };

  app.get("/api/tickets", (_request, response) => {
    response.json(store.tickets());
  });

  app.get("/api/tickets/:id", (request, response) => {
    const result = detail(request.params.id);
    if (!result) return void response.status(404).json({ error: "Ticket not found" });
    response.json(result);
  });

  app.post("/api/tickets/:id/run", async (request, response) => {
    const ticket = store.ticket(request.params.id);
    if (!ticket) return void response.status(404).json({ error: "Ticket not found" });
    if (!store.startRun(ticket.id)) {
      return void response.status(409).json({ error: "This ticket has already been processed" });
    }
    await runAgent(store, model, ticket);
    response.json(detail(ticket.id));
  });

  app.post("/api/actions/:id/decision", (request, response) => {
    const body = decisionSchema.safeParse(request.body);
    if (!body.success) {
      return void response.status(400).json({ error: z.prettifyError(body.error) });
    }
    const result = decide(store, request.params.id, body.data.approve, body.data.reviewer);
    if (result.outcome === "not_found") {
      return void response.status(404).json({ error: "Action not found" });
    }
    if (result.outcome === "conflict") {
      return void response.status(409).json({ error: result.reason });
    }
    response.json({ ok: true });
  });

  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (response.headersSent) return next(error);
    const status = (error as { status?: number }).status ?? 500;
    if (status >= 500) console.error(error);
    response.status(status).json({ error: status >= 500 ? "Internal error" : "Invalid request" });
  });

  return app;
}
