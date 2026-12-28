import Anthropic from "@anthropic-ai/sdk";
import { createApp } from "./app.js";
import { ClaudeModel, ScriptedModel } from "./model.js";
import { seed } from "./seed.js";
import { Store } from "./store.js";

const { ANTHROPIC_API_KEY, REVIEWER_TOKEN } = process.env;
if (!REVIEWER_TOKEN) throw new Error("Set REVIEWER_TOKEN");
const modelName = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-6";
const port = Number(process.env.PORT || 8000);

const store = new Store(process.env.DATABASE_PATH || "support.db");
store.releaseInterruptedRuns();
seed(store);

const model = ANTHROPIC_API_KEY
  ? new ClaudeModel(new Anthropic({ apiKey: ANTHROPIC_API_KEY, timeout: 60_000 }), modelName)
  : new ScriptedModel();

const server = createApp(store, model, REVIEWER_TOKEN).listen(port, () => {
  console.log(`Listening on ${port} using ${ANTHROPIC_API_KEY ? modelName : "the scripted demo model"}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => store.close()));
}
