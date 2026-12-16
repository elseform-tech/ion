const { bindConnections } = await import(process.cwd() + "/dist/api/connection.js");
const { openDb } = await import(process.cwd() + "/dist/store/db.js");
const { EventStore } = await import(process.cwd() + "/dist/store/event-store.js");
const { createClient } = await import(process.cwd() + "/../cli/node_modules/@ion/client/dist/core.js");
import { EventEmitter } from "node:events";
const { ionInstructions: run } = await import(process.cwd() + "/dist/runs/instructions.js");
const { ionInstructions: ion } = await import(process.cwd() + "/dist/ions/instructions.js");
const prompts = [run({ index: true }), ion("chief"), ion("x")];
let db = openDb(":memory:"),
  store = new EventStore(db),
  w = new EventEmitter(),
  ws = new EventEmitter(),
  count = 0,
  received = 0;
Object.assign(ws, {
  OPEN: 1,
  readyState: 1,
  send(m) {
    count++;
    ws.emit("out", m);
  },
});
bindConnections(w, { store }, { callerOf: () => null });
w.emit("connection", ws, {});
const c = createClient({
  send: (m) => ws.emit("message", m),
  onMessage: (f) => ws.on("out", f),
  onClose: (f) => ws.on("close", f),
});
const append = () =>
  store.append({
    chatId: "a",
    runId: "r",
    origin: "adapter",
    type: "message.delta",
    data: { text: "x".repeat(100) },
  });
for (let i = 0; i < 100; i++) (await c.subscribe({ chatId: "a", fromNow: true }, () => received++))();
count = 0;
append();
const stale = count;
ws.emit("close");
const { readBacklog } = await import(process.cwd() + "/dist/api/backlog.js");

const { workerReportEvidence } = await import(process.cwd() + "/dist/ions/report-evidence.js");
for (let i = 1; i < 30000; i++) append();
store.append({
  chatId: "a",
  runId: "r",
  origin: "adapter",
  type: "message.completed",
  data: { text: "DONE" },
});
const samples = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const events = readBacklog(store, { chatId: "a" });
  let wire = 0;
  for (const event of events) wire += JSON.stringify({ sub: "s1", event }).length;
  samples.push({ ms: performance.now() - start, wire });
}
const history = readBacklog(store, { chatId: "a", recent: 500 });
const recentWire = JSON.stringify({
  id: "1",
  ok: true,
  result: { sub: "s1", backlog: history.slice(-500), older: history.length > 500 },
}).length;
console.log(
  JSON.stringify({
    prompts,
    stale,
    received,
    reply: workerReportEvidence(store, "a", "r").reply,
    dbBytes: db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true }),
    samples,
    recentWire,
  }),
);
db.close();
