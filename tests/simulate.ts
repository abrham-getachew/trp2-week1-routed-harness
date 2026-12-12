// Offline simulation of the router: a fake Pi that calls route() and message_end like Pi does.
// Run: ROUTER_POLICY=../POLICY.md ROUTER_TRACE_DIR=/tmp/rt bun tests/simulate.ts
import routed from "../router/index.ts";

// Fake clock: every call takes 5 s, so the cache stays warm unless a test adds an idle gap.
let clock = 1_800_000_000_000;
Date.now = () => clock;

const handlers: Record<string, Function[]> = {};
let vm: any = null; const commands: Record<string, any> = {}; const tools: Record<string, any> = {};
const pi = {
  registerVirtualModel: (cfg: any) => { vm = cfg; },
  on: (name: string, fn: Function) => { (handlers[name] ??= []).push(fn); },
  registerCommand: (name: string, cfg: any) => { commands[name] = cfg; },
  registerTool: (cfg: any) => { tools[cfg.name] = cfg; },
};
const ctx = { modelRegistry: { find: (p: string, id: string) => ({ provider: p, id }) }, hasUI: false, ui: { notify: (t: string) => console.log("[notify]\n" + t) } };

await routed(pi);
const msgs: any[] = [{ role: "user", content: "Fix the bug where parse_date() returns the wrong year for ISO weeks." }];
let n = 0;
async function call(opts: { error?: string; usage?: any } = {}) {
  const r = vm.route({ reason: "turn", messages: msgs, previous: n ? { model: { provider: "x", id: "y" } } : undefined, thinkingLevel: "medium" }, ctx);
  const usage = opts.usage ?? { input: 500, output: 300, cacheRead: 9000 + n * 800, cacheWrite: 0, cost: { total: 0 } };
  const msg = { role: "assistant", provider: r.model.provider, model: r.model.id, usage, durationMs: 4000, stopReason: opts.error ? "error" : "toolUse", errorMessage: opts.error, content: [] as any[] };
  clock += 5000;
  for (const h of handlers["message_end"] ?? []) await h({ message: msg }, ctx);
  n++;
  return `${r.model.provider}/${r.model.id} @${r.thinkingLevel}`;
}
function tool(name: string, text: string, isError = false, args: any = {}) {
  const id = "t" + Math.random();
  msgs.push({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
  msgs.push({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError });
}
const log = (label: string, r: string) => console.log(label.padEnd(44), r);

log("1 first call (plain task)", await call());
tool("bash", "src/x.py\nsrc/y.py"); log("2 after ls", await call());
tool("edit", "ok", false, { path: "src/x.py" }); log("3 after edit", await call());
tool("bash", "===== 2 failed, 10 passed =====\nAssertionError"); log("4 tests fail once", await call());
tool("bash", "FAILED tests/test_x.py::test_a - AssertionError"); log("5 tests fail twice -> effort first", await call());
tool("bash", "Traceback (most recent call last):\nError: boom", true); log("6 failures grow -> step up", await call());
tool("edit", "ok", false, { path: "src/x.py" }); log("7 hold strong", await call());
for (let i = 0; i < 6; i++) tool("bash", "ok " + i);
log("8 long ok streak (hold still on)", await call());
for (let i = 9; i <= 13; i++) { tool("bash", i === 9 ? "===== 12 passed in 1.2s =====" : "fine"); log(`${i} ok`, await call()); }
log("14 strong model refused (503)", await call({ error: '{"code":503,"message":"high demand"}' }));
log("15 next call after 503", await call());
msgs.push({ role: "user", content: "also touch payments/ledger.py" });
tool("edit", "ok", false, { path: "payments/ledger.py" }); log("16 sensitive path edited", await call());
await commands.route.handler("", ctx);
await commands.route.handler("off", ctx);
log("17 after /route off", await call());
for (const h of handlers["agent_settled"] ?? []) await h({}, ctx);
console.log("tools registered:", Object.keys(tools), "| virtual model:", vm.provider + "/" + vm.id);

// Session 2: rule 7b, switching when the cache is cold (first call, idle gap, compaction).
console.log("\n--- session 2: cold cache ---");
for (const k of Object.keys(handlers)) delete handlers[k];
await routed(pi);
msgs.length = 0; n = 0;
msgs.push({ role: "user", content: "Fix a race condition in the async worker pool shutdown." });
log("1 first call, hard task, cache cold", await call());
for (let i = 2; i <= 6; i++) { tool("bash", "fine " + i); log(`${i} ok`, await call()); }
clock += 400_000; // idle gap longer than both cache lifetimes
tool("bash", "fine after a pause"); log("7 after a 400 s idle gap", await call());
for (const h of handlers["session_compact"] ?? []) await h({ reason: "threshold" }, ctx);
tool("bash", "fine after compaction"); log("8 first call after compaction", await call());

// Session 3: rule 11c, a daily quota refusal closes the cheap model for this task and the next one.
console.log("\n--- session 3: daily quota used up ---");
for (const k of Object.keys(handlers)) delete handlers[k];
await routed(pi);
msgs.length = 0; n = 0;
msgs.push({ role: "user", content: "Fix the off-by-one in the pager." });
log("1 cheap refused: per-day quota", await call({ error: '{"error":{"message":"Rate limit exceeded: free-models-per-day","code":429}}' }));
tool("bash", "fine"); log("2 next call", await call());
for (const k of Object.keys(handlers)) delete handlers[k];
await routed(pi); // a new task in another container: reads the note through the shared runs/ view
msgs.length = 0; n = 0;
msgs.push({ role: "user", content: "Another task." });
log("1 new task, first call", await call());

// Context fix: earlier tool calls made by the cheap model carry no Gemini thought signature.
console.log("\n--- request patch: missing thought signatures ---");
const payload = { contents: [
  { role: "user", parts: [{ text: "fix it" }] },
  { role: "model", parts: [{ functionCall: { name: "bash", args: { command: "ls" } } }, { functionCall: { name: "read", args: {} } }] },
  { role: "user", parts: [{ functionResponse: { name: "bash", response: {} } }] },
  { role: "model", parts: [{ functionCall: { name: "edit", args: {} }, thoughtSignature: "real-sig" }] },
] };
const out = (handlers["before_provider_request"] ?? []).map((h) => h({ payload }, ctx))[0];
console.log("patched:", JSON.stringify(out.contents[1].parts.map((p: any) => p.thoughtSignature ?? null)), "| kept:", out.contents[3].parts[0].thoughtSignature);
const untouched = (handlers["before_provider_request"] ?? []).map((h) => h({ payload: { messages: [{ role: "user", content: "hi" }] } }, ctx))[0];
console.log("OpenAI-style payload left alone:", untouched === undefined);
