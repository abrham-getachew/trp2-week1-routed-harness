/**
 * Routed Harness: a model router for the Pi coding agent.
 *
 * Layout of this file (top to bottom):
 *   1. Policy loading      - reads the JSON block in POLICY.md (the only place rules live)
 *   2. Session signals     - features read from the run itself (failed commands, tests, edits)
 *   3. Decision engines    - "rules" and "score"; both give advice only, no LLM is called
 *   4. Switch pricing      - stay vs switch estimate for the next call
 *   5. Policy evaluation   - floors, step up/down, payback, ceilings: decides the route
 *   6. Traces and receipt  - one JSONL record per decision, receipt at the end of the task
 *   7. Pi wiring           - virtual model `router/auto`, events, /route command, sub-task tool
 *
 * Written for @earendil-works/pi-coding-agent 1.5.x (registerVirtualModel API).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

const PLUGIN_VERSION = "1.0.0";
type Tier = "cheap" | "strong";
type Effort = "low" | "medium" | "high";
const TIER_RANK: Record<Tier, number> = { cheap: 0, strong: 1 };
const EFFORT_RANK: Record<Effort, number> = { low: 0, medium: 1, high: 2 };

// ---------------------------------------------------------------------------------------------
// 1. Policy loading
// ---------------------------------------------------------------------------------------------
interface PriceRow { input: number; output: number; cache_read: number; cache_write_multiplier: number }
interface Policy {
  policy_version: string;
  models: Record<Tier, { provider: string; id: string }>;
  pinned_model: Tier;
  start_tier: Tier;
  start_effort: Effort;
  allowed_efforts: Effort[];
  sensitive_paths: string[];
  engine_min_confidence: number;
  cold_switch_min_confidence: number;
  requests_per_minute?: Record<string, number>;
  input_tokens_per_minute?: Record<string, number>;
  step_up: { failed_commands_in_last_6: number; failing_test_results_in_last_6: number; same_file_edits: number; turns_without_progress: number };
  step_up_hold_calls: number;
  prefer_effort_change_first: boolean;
  step_down_ok_streak: number;
  step_up_confidence_override: number;
  payback_calls: number;
  min_calls_between_switches: number;
  max_switches_per_task: number;
  cost_ceiling_usd_per_task: number;
  latency_target_ms: number;
  direct_requests_tier: Tier;
  prices: Record<string, { list: PriceRow; paid: PriceRow; cache_ttl_s: number }>;
}

function here(): string {
  try { return path.dirname(new URL(import.meta.url).pathname); } catch { /* fall through */ }
  // @ts-ignore jiti may provide __dirname
  try { return __dirname; } catch { return process.cwd(); }
}

function policyCandidates(): string[] {
  const c: string[] = [];
  if (process.env.ROUTER_POLICY) c.push(process.env.ROUTER_POLICY);
  c.push(path.join(here(), "POLICY.md"));
  c.push(path.join(here(), "..", "POLICY.md"));
  c.push(path.join(os.homedir(), ".pi", "agent", "router-POLICY.md"));
  return c;
}

function loadPolicy(): { policy: Policy; file: string; sha: string } {
  for (const file of policyCandidates()) {
    try {
      const text = fs.readFileSync(file, "utf8");
      const m = text.match(/```json\s*([\s\S]*?)```/);
      if (!m) continue;
      const policy = JSON.parse(m[1]) as Policy;
      const sha = createHash("sha256").update(m[1]).digest("hex").slice(0, 12);
      return { policy, file, sha };
    } catch { /* try next */ }
  }
  throw new Error("router: POLICY.md not found. Set ROUTER_POLICY to its path.");
}

const modelKey = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;

// ---------------------------------------------------------------------------------------------
// 2. Session signals (read from the run itself, not from the task text)
// ---------------------------------------------------------------------------------------------
interface Signals {
  turn: number;                   // assistant messages so far
  failedCommandsLast6: number;    // tool results that errored or show a failing command
  failingTestsLast6: number;      // tool results that show failing tests
  maxSameFileEdits: number;       // most edits/writes to one path
  turnsWithoutProgress: number;   // assistant turns since the last successful edit (after the first edit)
  okStreak: number;               // tool results in a row without an error
  sensitiveTouched: boolean;      // task text or an edited path matches a sensitive path
  taskChars: number;
  taskText: string;
  newToolChars: number;           // tool result text added since the last assistant message
}

function textOf(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b: any) => b && b.type === "text").map((b: any) => b.text ?? "").join("\n");
}

const FAIL_CMD = /(exit code[: ]+[1-9]|command not found|No such file or directory|Traceback \(most recent call last\)|\bError:|\berror:)/;
const FAIL_TEST = /(\b[1-9]\d* failed\b|\bFAILED\b|AssertionError|\bERROR\b.*test|tests? failed)/;

function readSignals(messages: any[], policy: Policy): Signals {
  let turn = 0;
  const firstUser = messages.find((m) => m?.role === "user");
  const taskText = firstUser ? textOf(firstUser.content) : "";
  const toolResults = messages.filter((m) => m?.role === "toolResult");
  const last6 = toolResults.slice(-6);
  let failedCommandsLast6 = 0, failingTestsLast6 = 0;
  for (const r of last6) {
    const t = textOf(r.content);
    if (r.isError || (r.toolName === "bash" && FAIL_CMD.test(t))) failedCommandsLast6++;
    if (r.toolName === "bash" && FAIL_TEST.test(t) && !/\b0 failed\b/.test(t)) failingTestsLast6++;
  }
  let okStreak = 0;
  for (let i = toolResults.length - 1; i >= 0; i--) {
    const r = toolResults[i];
    if (r.isError || (r.toolName === "bash" && FAIL_CMD.test(textOf(r.content)))) break;
    okStreak++;
  }
  const edits: Record<string, number> = {};
  const editedPaths: string[] = [];
  let sawEdit = false, turnsWithoutProgress = 0;
  const okEditIds = new Set(toolResults.filter((r) => (r.toolName === "edit" || r.toolName === "write") && !r.isError).map((r) => r.toolCallId));
  // A test run that passes with no failures also counts as progress.
  const passIds = new Set(toolResults.filter((r) => r.toolName === "bash" && /\b\d+ passed\b/.test(textOf(r.content)) && !FAIL_TEST.test(textOf(r.content))).map((r) => r.toolCallId));
  for (const m of messages) {
    if (m?.role !== "assistant") continue;
    turn++;
    let progressed = false;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type !== "toolCall") continue;
      if (b.name === "edit" || b.name === "write") {
        const p = String(b.arguments?.path ?? b.arguments?.file_path ?? "");
        if (p) { edits[p] = (edits[p] ?? 0) + 1; editedPaths.push(p); }
        if (okEditIds.has(b.id)) { progressed = true; sawEdit = true; }
      }
      if (b.name === "bash" && passIds.has(b.id)) progressed = true;
    }
    if (progressed) turnsWithoutProgress = 0;
    else if (sawEdit) turnsWithoutProgress++;
  }
  const maxSameFileEdits = Math.max(0, ...Object.values(edits));
  const sens = (s: string) => policy.sensitive_paths.some((p) => s.includes(p));
  const sensitiveTouched = sens(taskText) || editedPaths.some(sens);
  let newToolChars = 0;
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== "assistant"; i--) {
    if (messages[i]?.role === "toolResult") newToolChars += textOf(messages[i].content).length;
  }
  return { turn, failedCommandsLast6, failingTestsLast6, maxSameFileEdits, turnsWithoutProgress, okStreak,
    sensitiveTouched, taskChars: taskText.length, taskText, newToolChars };
}

// ---------------------------------------------------------------------------------------------
// 3. Decision engines: advice only. Swap with ROUTER_ENGINE=rules|score; the policy is untouched.
// ---------------------------------------------------------------------------------------------
interface Advice { engine: string; tier: Tier; effort: Effort; confidence: number; why: string }
interface Engine { name: string; advise(s: Signals): Advice }

const HARD_WORDS = /(race condition|concurren|deadlock|memory leak|performance|regression|refactor|thread|async|segfault|security)/i;
const EASY_WORDS = /(typo|docstring|documentation|rename|readme|spelling|comment)/i;

/** Engine 1: hand-written rules over session features. No LLM. */
const rulesEngine: Engine = {
  name: "rules",
  advise(s) {
    if (s.failedCommandsLast6 >= 2 || s.failingTestsLast6 >= 2 || s.maxSameFileEdits >= 3)
      return { engine: "rules", tier: "strong", effort: "high", confidence: 0.85, why: "the run shows repeated failures" };
    if (s.turnsWithoutProgress >= 4)
      return { engine: "rules", tier: "strong", effort: "medium", confidence: 0.7, why: "several turns without a successful edit" };
    if (s.turn === 0 && (HARD_WORDS.test(s.taskText) || s.taskChars > 6000))
      return { engine: "rules", tier: "strong", effort: "medium", confidence: 0.6, why: "task text looks hard or long" };
    if (EASY_WORDS.test(s.taskText) && s.turn === 0)
      return { engine: "rules", tier: "cheap", effort: "low", confidence: 0.8, why: "task text looks like a small change" };
    return { engine: "rules", tier: "cheap", effort: "medium", confidence: 0.7, why: "no sign of trouble" };
  },
};

/** Engine 2: a fixed logistic score over the same features. No LLM. Weights are in DESIGN.md. */
const W = { bias: -2.2, failedCmd: 0.9, failingTests: 1.0, sameFile: 0.6, noProgress: 0.45, logTask: 0.25, hardWord: 0.8, okStreak: -0.25 };
const scoreEngine: Engine = {
  name: "score",
  advise(s) {
    const z = W.bias + W.failedCmd * s.failedCommandsLast6 + W.failingTests * s.failingTestsLast6
      + W.sameFile * Math.max(0, s.maxSameFileEdits - 1) + W.noProgress * s.turnsWithoutProgress
      + W.logTask * Math.log10(1 + s.taskChars) + W.hardWord * (HARD_WORDS.test(s.taskText) ? 1 : 0)
      + W.okStreak * Math.min(s.okStreak, 6);
    const p = 1 / (1 + Math.exp(-z));
    const tier: Tier = p >= 0.5 ? "strong" : "cheap";
    const effort: Effort = p >= 0.8 ? "high" : p >= 0.35 ? "medium" : "low";
    return { engine: "score", tier, effort, confidence: Math.abs(p - 0.5) * 2, why: `p(strong)=${p.toFixed(2)}` };
  },
};

const ENGINES: Record<string, Engine> = { rules: rulesEngine, score: scoreEngine };

// ---------------------------------------------------------------------------------------------
// 4. Switch pricing: estimate the next call if we stay and if we switch
// ---------------------------------------------------------------------------------------------
interface Estimate {
  prefixTokens: number; newTokens: number; expectedOutput: number; warm: boolean; secondsSinceLastCall: number | null;
  ttlS: number; stayUsd: number; switchUsd: number; perCallSavingUsd: number; paysBackWithinCalls: number | null;
}

function priceOf(policy: Policy, key: string) {
  return policy.prices[key] ?? { list: { input: 0, output: 0, cache_read: 0, cache_write_multiplier: 1 }, paid: { input: 0, output: 0, cache_read: 0, cache_write_multiplier: 1 }, cache_ttl_s: 300 };
}

function estimateSwitch(policy: Policy, curKey: string, newKey: string, last: CallRecord | undefined, s: Signals, avgOut: number, now: number): Estimate {
  const cur = priceOf(policy, curKey), nxt = priceOf(policy, newKey);
  const newTokens = Math.ceil(s.newToolChars / 4);
  const prefix = last ? last.usage.input + last.usage.cacheRead + last.usage.cacheWrite + last.usage.output + newTokens : Math.ceil(s.taskChars / 4) + 3000;
  const secs = last ? (now - last.endedAt) / 1000 : null;
  const warm = secs !== null && secs < cur.cache_ttl_s;
  const out = avgOut || 800;
  const cached = warm ? Math.max(0, prefix - newTokens) : 0;
  const stayUsd = (cached * cur.list.cache_read + (prefix - cached) * cur.list.input + out * cur.list.output) / 1e6;
  const switchUsd = (prefix * nxt.list.input * nxt.list.cache_write_multiplier + out * nxt.list.output) / 1e6;
  // A warm call on each model, to see what every later call saves (or costs) after the switch.
  const warmCur = ((prefix - newTokens) * cur.list.cache_read + newTokens * cur.list.input + out * cur.list.output) / 1e6;
  const warmNew = ((prefix - newTokens) * nxt.list.cache_read + newTokens * nxt.list.input + out * nxt.list.output) / 1e6;
  const perCallSavingUsd = warmCur - warmNew;
  const extraNow = switchUsd - stayUsd;
  let paysBackWithinCalls: number | null = null;
  if (extraNow <= 0) paysBackWithinCalls = 0;
  else if (perCallSavingUsd > 0) paysBackWithinCalls = Math.ceil(extraNow / perCallSavingUsd);
  return { prefixTokens: prefix, newTokens, expectedOutput: out, warm, secondsSinceLastCall: secs, ttlS: cur.cache_ttl_s, stayUsd, switchUsd, perCallSavingUsd, paysBackWithinCalls };
}

// ---------------------------------------------------------------------------------------------
// 5. Policy evaluation: the engine advises, the policy decides
// ---------------------------------------------------------------------------------------------
interface CallRecord {
  decisionId: string; level: "session" | "subtask"; provider: string; model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  listUsd: number; paidUsd: number; latencyMs: number | null; endedAt: number; stopReason?: string; error?: string;
}

interface RouterState {
  tier: Tier; effort: Effort; off: boolean; calls: number; switches: number; lastSwitchCall: number;
  holdStrongUntilCall: number; spentListUsd: number; effortRaisedForTrouble: boolean; troubleAtRaise: number;
}

interface Decision {
  record: "decision"; decision_id: string; level: "session" | "subtask"; ts: string; call_index: number;
  reason: string; engine_input: Omit<Signals, "taskText">; engine_output: Advice | null;
  rule: string; rules_considered: string[]; previous: { tier: Tier; effort: Effort; model: string };
  chosen: { tier: Tier; effort: Effort; provider: string; model: string }; switched: boolean;
  estimate: Estimate | null; policy_version: string; policy_sha: string; plugin_version: string;
  actual?: any; outcome?: any; explain?: string; estimate_check?: any; paced_ms?: number; request_patch?: any;
}

function freshState(policy: Policy): RouterState {
  return { tier: policy.start_tier, effort: policy.start_effort, off: process.env.ROUTER_OFF === "1", calls: 0, switches: 0,
    lastSwitchCall: -999, holdStrongUntilCall: -1, spentListUsd: 0, effortRaisedForTrouble: false, troubleAtRaise: 0 };
}

function clampEffort(policy: Policy, e: Effort): Effort {
  return policy.allowed_efforts.includes(e) ? e : policy.start_effort;
}

const UNAVAILABLE = /(\b429\b|\b503\b|overloaded|high demand|rate.?limit|UNAVAILABLE|quota|Too Many Requests)/i;
// Rule 11c: a refusal that names a daily quota closes that model for every task until the quota
// resets. The state is a small JSON file in a folder shared by all task containers.
const DAILY = /(per.?day|requests per day|free-models-per-day|daily)/i;
type Exhausted = Record<string, { until: number; at: string; error: string }>;
// Harbor mounts only read-only folders, so each task writes its note to its own trace folder
// (/logs/agent, synced to runs/<job>/<trial>/agent/) and later tasks read every earlier note
// through a read-only view of the host's runs/ folder (ROUTER_SHARED_RUNS).
const EXHAUSTED_FILE = "lanes-exhausted.json";
const exhaustedInMemory: Exhausted = {};
let exhaustedShared: Exhausted | null = null;
function readJson(f: string): Exhausted { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } }
function scanSharedRuns(): Exhausted {
  const root = process.env.ROUTER_SHARED_RUNS;
  const out: Exhausted = {};
  if (!root) return out;
  try {
    for (const job of fs.readdirSync(root)) {
      let trials: string[] = [];
      try { trials = fs.readdirSync(path.join(root, job)); } catch { continue; }
      for (const t of trials) {
        const e = readJson(path.join(root, job, t, "agent", EXHAUSTED_FILE));
        for (const [k, v] of Object.entries(e)) if (!out[k] || out[k].until < v.until) out[k] = v;
      }
    }
  } catch { /* no shared view */ }
  return out;
}
function readExhausted(): Exhausted {
  if (exhaustedShared === null) exhaustedShared = scanSharedRuns(); // read once per task: tasks run one after another
  return { ...exhaustedShared, ...readJson(path.join(traceDir(), EXHAUSTED_FILE)), ...exhaustedInMemory };
}
function nextReset(provider: string, now: number): number {
  // OpenRouter free-tier days end at 00:00 UTC; Gemini quotas reset at midnight Pacific (08:00 UTC in winter).
  const d = new Date(now); const hour = provider === "google" ? 8 : 0;
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
  return t > now ? t : t + 24 * 3600 * 1000;
}
function markExhausted(key: string, provider: string, error: string, now: number) {
  const entry = { until: nextReset(provider, now), at: new Date(now).toISOString(), error: error.slice(0, 200) };
  exhaustedInMemory[key] = entry;
  try {
    const f = path.join(traceDir(), EXHAUSTED_FILE);
    const disk = readJson(f); disk[key] = entry;
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(disk, null, 1));
  } catch { /* the in-memory mark still holds for this task */ }
}

// Rule 10b: stay under each provider's per-minute limits. Before a call, if this task's calls to
// that provider in the last 60 s already reach `requests_per_minute`, or their prompt tokens plus
// the expected prompt of this call would pass `input_tokens_per_minute`, wait (a synchronous sleep;
// Pi is idle while it waits for the call anyway) until the oldest call leaves the window.
type Sent = { t: number; tokens: number };
const sentAt: Record<string, Sent[]> = {};
function sleepMs(ms: number) { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function paceProvider(policy: Policy, provider: string, expectedTokens: number): number {
  const rpm = policy.requests_per_minute?.[provider] ?? 0;
  const tpm = policy.input_tokens_per_minute?.[provider] ?? 0;
  const list = (sentAt[provider] ??= []);
  let waited = 0;
  for (let guard = 0; guard < 20 && waited < 180_000; guard++) {
    const now = Date.now();
    while (list.length && now - list[0].t >= 60_000) list.shift();
    const tokens = list.reduce((a, x) => a + x.tokens, 0);
    const overRpm = rpm > 0 && list.length >= rpm;
    const overTpm = tpm > 0 && list.length > 0 && tokens + expectedTokens > tpm;
    if (!overRpm && !overTpm) break;
    const ms = 60_000 - (now - list[0].t) + 250;
    sleepMs(ms); waited += ms;
  }
  list.push({ t: Date.now(), tokens: expectedTokens });
  return waited;
}
function recordSentTokens(provider: string, promptTokens: number) {
  const list = sentAt[provider];
  if (list && list.length) list[list.length - 1].tokens = promptTokens;
}

// Context fix for cross-provider switches: Gemini 3 and later reject a request whose earlier
// function-call parts carry no thought signature (HTTP 400), which is always the case for tool
// calls the cheap model made. Google documents the placeholder below for history "transferred
// from a model that does not include thought signatures". This is the only place the plugin
// changes an outgoing request: it adds that field to the first function-call part of each earlier
// model turn that lacks one. Messages, system prompt and tool list are left as they are.
const SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";
function addMissingThoughtSignatures(payload: any): number {
  const contents = payload?.contents ?? payload?.request?.contents;
  if (!Array.isArray(contents)) return 0;
  let added = 0;
  for (const c of contents) {
    if (!c || c.role !== "model" || !Array.isArray(c.parts)) continue;
    const first = c.parts.find((x: any) => x && x.functionCall);
    if (first && !first.thoughtSignature && !first.thought_signature) { first.thoughtSignature = SKIP_THOUGHT_SIGNATURE; added++; }
  }
  return added;
}

function decide(policy: Policy, engine: Engine, st: RouterState, s: Signals, reason: string, last: CallRecord | undefined,
  avgOut: number, recentLatency: number[], now: number): { tier: Tier; effort: Effort; rule: string; considered: string[]; advice: Advice | null; est: Estimate | null; trouble: boolean } {
  const considered: string[] = [];
  const other: Tier = st.tier === "cheap" ? "strong" : "cheap";
  const est = estimateSwitch(policy, modelKey(policy.models[st.tier]), modelKey(policy.models[other]), last, s, avgOut, now);
  if (st.off) return { tier: policy.pinned_model, effort: policy.start_effort, rule: "off_switch", considered, advice: null, est, trouble: false };
  const ex = readExhausted();
  const closed = (t: Tier) => { const e = ex[modelKey(policy.models[t])]; return !!e && e.until > now; };
  if (reason === "direct") {
    const alt: Tier = policy.direct_requests_tier === "cheap" ? "strong" : "cheap";
    const t: Tier = closed(policy.direct_requests_tier) && !closed(alt) ? alt : policy.direct_requests_tier;
    return { tier: t, effort: "low", rule: t === policy.direct_requests_tier ? "direct_request" : "direct_request_lane_exhausted", considered, advice: null, est, trouble: false };
  }

  // Floors come from the run and the file paths, never from the engine or the task text.
  let floor: Tier = "cheap";
  const su = policy.step_up;
  const troubleScore = s.failedCommandsLast6 + s.failingTestsLast6;
  const trouble = s.failedCommandsLast6 >= su.failed_commands_in_last_6 || s.failingTestsLast6 >= su.failing_test_results_in_last_6
    || s.maxSameFileEdits >= su.same_file_edits || s.turnsWithoutProgress >= su.turns_without_progress;
  if (s.sensitiveTouched) { floor = "strong"; considered.push("sensitive_floor"); }
  if (st.calls < st.holdStrongUntilCall) { floor = "strong"; considered.push("step_up_hold"); }

  // Availability: the last call on this model was refused (429/503). Move to the other model now,
  // unless that would go below the sensitive floor.
  if (last && last.error && UNAVAILABLE.test(last.error) && last.model === policy.models[st.tier].id) {
    if (!(s.sensitiveTouched && other === "cheap") && !closed(other)) {
      return { tier: other, effort: st.effort, rule: "provider_unavailable_fallback", considered, advice: null, est, trouble };
    }
    considered.push("unavailable_but_sensitive_floor");
  }

  const advice = engine.advise(s);
  let target: Tier = st.tier;
  let effort: Effort = st.effort;
  let rule = "stay";
  // Rule 7b: a cold cache (idle gap past the TTL, a compaction, or the first call) makes a switch
  // cost no more than staying, so the engine's advice is taken at a lower confidence.
  const cold = !est.warm;
  if (advice.confidence >= policy.engine_min_confidence) {
    target = advice.tier; effort = clampEffort(policy, advice.effort); rule = "engine_advice";
  } else if (cold && advice.confidence >= (policy.cold_switch_min_confidence ?? policy.engine_min_confidence)) {
    target = advice.tier; effort = clampEffort(policy, advice.effort); rule = "engine_advice_cold_cache";
  } else considered.push("low_confidence_keep");

  // Trouble in the run: first raise effort on the current model (keeps the cache);
  // if failures keep growing after that, step up and hold the strong model.
  if (trouble) {
    const canTryEffort = policy.prefer_effort_change_first && st.tier === "cheap" && floor === "cheap";
    if (canTryEffort && !st.effortRaisedForTrouble) {
      target = st.tier; effort = "high"; rule = "step_up_effort_first"; st.troubleAtRaise = troubleScore;
    } else if (canTryEffort && st.effortRaisedForTrouble && troubleScore <= st.troubleAtRaise && s.maxSameFileEdits < su.same_file_edits) {
      target = st.tier; effort = "high"; rule = "effort_raised_waiting";
    } else {
      floor = "strong"; target = "strong"; effort = "high"; rule = "step_up_on_run_signals";
    }
  } else if (st.effortRaisedForTrouble && s.okStreak >= 2) {
    st.effortRaisedForTrouble = false;
  }
  // Step down after a clean streak, only when no floor holds.
  if (!trouble && st.tier === "strong" && floor === "cheap" && s.okStreak >= policy.step_down_ok_streak && target === "strong") {
    target = "cheap"; effort = policy.start_effort; rule = "step_down_after_ok_streak";
  }
  // Latency target: prefer the other model on the next voluntary decision.
  if (recentLatency.length >= 3) {
    const med = [...recentLatency].sort((a, b) => a - b)[1];
    if (med > policy.latency_target_ms && floor === "cheap") {
      considered.push(`latency_over_target(${Math.round(med)}ms)`);
      if (target === st.tier && !trouble) { target = other; rule = "latency_target"; }
    }
  }
  // Cost ceiling: stay on the cheapest model the floor allows.
  if (st.spentListUsd >= policy.cost_ceiling_usd_per_task && TIER_RANK[target] > TIER_RANK[floor]) { target = floor; rule = "cost_ceiling"; }
  // The floor is applied last, so nothing can end below it.
  if (TIER_RANK[target] < TIER_RANK[floor]) { target = floor; if (!rule.startsWith("step_up")) rule = considered.includes("sensitive_floor") ? "sensitive_floor" : "step_up_hold"; }

  if (target !== st.tier) {
    const forced = TIER_RANK[target] > TIER_RANK[st.tier] && floor === target;
    if (forced) considered.push("floor_overrides_price");
    else {
      const keep = (why: string) => { considered.push(rule); target = st.tier; effort = st.effort; rule = why; };
      if (st.switches >= policy.max_switches_per_task) keep("max_switches_no_switch");
      else if (!cold && st.calls - st.lastSwitchCall < policy.min_calls_between_switches) keep("min_gap_no_switch");
      else if (TIER_RANK[target] < TIER_RANK[st.tier] && rule.startsWith("engine_advice") && s.okStreak < policy.step_down_ok_streak) {
        // Rule 5: the engine may only take the task back down after a clean streak.
        keep("step_down_needs_ok_streak");
      } else if (TIER_RANK[target] < TIER_RANK[st.tier]) {
        // Stepping down to a cheaper model: it must pay back the cache rebuild within payback_calls.
        if (est.paysBackWithinCalls === null || est.paysBackWithinCalls > policy.payback_calls) keep("switch_does_not_pay");
        else if (rule.startsWith("engine_advice")) { considered.push(rule); rule = "step_down_after_ok_streak"; }
      } else if (!cold && (advice?.confidence ?? 0) < policy.step_up_confidence_override) {
        // Voluntary step up to a dearer model: wait for a cold cache unless the engine is very sure.
        keep("wait_for_cold_cache");
      }
      if (target !== st.tier && cold) considered.push("cold_cache_switch");
    }
  }
  // Rule 11c: never send a call to a model whose daily quota is used up, if the other one is open
  // (and moving down would not break the sensitive floor).
  if (closed(target)) {
    const alt: Tier = target === "cheap" ? "strong" : "cheap";
    if (!closed(alt) && !(alt === "cheap" && s.sensitiveTouched)) { considered.push(rule); target = alt; rule = "lane_exhausted_skip"; }
    else considered.push("lane_exhausted_no_alternative");
  }
  return { tier: target, effort: clampEffort(policy, effort), rule, considered, advice, est, trouble };
}

// ---------------------------------------------------------------------------------------------
// 6. Traces and receipt
// ---------------------------------------------------------------------------------------------
function traceDir(): string {
  if (process.env.ROUTER_TRACE_DIR) return process.env.ROUTER_TRACE_DIR;
  if (fs.existsSync("/logs/agent")) return "/logs/agent";
  return path.join(os.homedir(), ".pi", "agent", "router-traces");
}
function appendJsonl(file: string, obj: unknown) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(obj) + "\n"); } catch { /* never break the agent */ }
}
function callCost(row: PriceRow, u: CallRecord["usage"]) {
  return (u.input * row.input + u.cacheRead * row.cache_read + u.cacheWrite * row.input * row.cache_write_multiplier + u.output * row.output) / 1e6;
}

function receiptText(policy: Policy, calls: CallRecord[], st: RouterState): string {
  const by: Record<string, { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number; listUsd: number; paidUsd: number }> = {};
  let pinnedEstimate = 0;
  const pinnedKey = modelKey(policy.models[policy.pinned_model]);
  const pinnedPrice = priceOf(policy, pinnedKey).list;
  for (const c of calls) {
    const k = `${c.provider}/${c.model}`;
    const b = (by[k] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, listUsd: 0, paidUsd: 0 });
    b.calls++; b.input += c.usage.input; b.cacheRead += c.usage.cacheRead; b.cacheWrite += c.usage.cacheWrite; b.output += c.usage.output;
    b.listUsd += c.listUsd; b.paidUsd += c.paidUsd;
    pinnedEstimate += callCost(pinnedPrice, c.usage);
  }
  const tot = Object.values(by).reduce((a, b) => ({ input: a.input + b.input, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, listUsd: a.listUsd + b.listUsd, paidUsd: a.paidUsd + b.paidUsd }), { input: 0, cacheRead: 0, cacheWrite: 0, listUsd: 0, paidUsd: 0 });
  const hit = tot.input + tot.cacheRead + tot.cacheWrite > 0 ? tot.cacheRead / (tot.input + tot.cacheRead + tot.cacheWrite) : 0;
  const lines = ["Routing receipt", "---------------"];
  for (const [k, b] of Object.entries(by)) lines.push(`${k}: ${b.calls} calls, ${b.input} uncached in, ${b.cacheRead} cached in, ${b.output} out, list $${b.listUsd.toFixed(4)}, paid $${b.paidUsd.toFixed(4)}`);
  lines.push(`Switches: ${st.switches}. Cache hit rate: ${(hit * 100).toFixed(1)}%.`);
  lines.push(`Cost at list prices: $${tot.listUsd.toFixed(4)}. Paid: $${tot.paidUsd.toFixed(4)}.`);
  lines.push(`ESTIMATE, not measured: the same tokens pinned to configuration A's model (${pinnedKey}) would cost about $${pinnedEstimate.toFixed(4)} at list prices (same cache split assumed).`);
  lines.push(`Routing was ${st.off ? "OFF (pinned)" : "ON"}. Policy ${policy.policy_version}.`);
  return lines.join("\n");
}

function plainWords(d: Decision): string {
  const est = d.estimate ? ` Staying would cost about $${d.estimate.stayUsd.toFixed(4)}, switching about $${d.estimate.switchUsd.toFixed(4)} (cache ${d.estimate.warm ? "warm" : "cold"}, prefix ${d.estimate.prefixTokens} tokens).` : "";
  const adv = d.engine_output ? ` Engine "${d.engine_output.engine}" advised ${d.engine_output.tier}/${d.engine_output.effort} (confidence ${d.engine_output.confidence.toFixed(2)}: ${d.engine_output.why}).` : "";
  const what = d.switched ? `switched to ${d.chosen.tier} (${d.chosen.model})` : `stayed on ${d.chosen.tier} (${d.chosen.model})`;
  return `Call ${d.call_index}${d.level === "subtask" ? " [sub-task]" : ""}: ${what} at ${d.chosen.effort} effort, rule "${d.rule}".${adv}${est}`;
}

// ---------------------------------------------------------------------------------------------
// 7. Pi wiring
// ---------------------------------------------------------------------------------------------
export default async function routedHarness(pi: any) {
  const isChild = process.env.ROUTER_CHILD === "1";
  const { policy, file: policyFile, sha: policySha } = loadPolicy();
  const engine = ENGINES[process.env.ROUTER_ENGINE ?? "rules"] ?? rulesEngine;
  const dir = traceDir();
  const decisionsFile = path.join(dir, isChild ? "router-subtask-decisions.jsonl" : "router-decisions.jsonl");
  const receiptFile = path.join(dir, "router-receipt.txt");
  let st = freshState(policy);
  const calls: CallRecord[] = [];
  const decisions: Decision[] = [];
  let pending: Decision | null = null;
  let callStartedAt = 0;
  let cacheResetAt = 0;

  let piVersion = "unknown";
  try {
    let d = path.dirname(fs.realpathSync(process.argv[1] ?? ""));
    for (let i = 0; i < 6; i++) {
      const pj = path.join(d, "package.json");
      if (fs.existsSync(pj)) { const j = JSON.parse(fs.readFileSync(pj, "utf8")); if (String(j.name).includes("pi-coding-agent")) { piVersion = j.version; break; } }
      d = path.dirname(d);
    }
  } catch { /* unknown */ }
  appendJsonl(decisionsFile, { record: "plugin_loaded", ts: new Date().toISOString(), plugin_version: PLUGIN_VERSION, pi_version: piVersion,
    policy_file: policyFile, policy_version: policy.policy_version, policy_sha: policySha, engine: engine.name, child: isChild, off: st.off, trace_dir: dir });

  const findModel = (ctx: any, tier: Tier) => {
    const m = policy.models[tier];
    const found = ctx?.modelRegistry?.find?.(m.provider, m.id);
    if (!found) throw new Error(`router: model ${m.provider}/${m.id} not found in Pi's registry`);
    return found;
  };

  pi.registerVirtualModel({
    provider: "router",
    id: "auto",
    name: "Routed (cheap/strong)",
    thinkingLevels: ["low", "medium", "high"],
    contextWindow: 128_000,
    maxTokens: 32_000,
    route: (request: any, ctx: any) => {
      const now = Date.now();
      const prevTier = st.tier, prevEffort = st.effort;
      let tier: Tier = st.tier, effort: Effort = st.effort, rule = "fallback_pinned", considered: string[] = [];
      let advice: Advice | null = null, est: Estimate | null = null, sig: Signals | null = null;
      try {
        sig = readSignals(request.messages ?? [], policy);
        const sessionCalls = calls.filter((c) => c.level === "session");
        const last = sessionCalls[sessionCalls.length - 1];
        const lastForEstimate = last && last.endedAt > cacheResetAt ? last : undefined;
        const avgOut = sessionCalls.length ? sessionCalls.reduce((a, c) => a + c.usage.output, 0) / sessionCalls.length : 0;
        const recentLatency = sessionCalls.filter((c) => c.provider === policy.models[st.tier].provider && c.latencyMs != null).slice(-3).map((c) => c.latencyMs as number);
        const forceTest = Number(process.env.ROUTER_TEST_SWITCH_EVERY ?? "0");
        if (forceTest > 0 && !st.off && request.reason !== "direct") {
          tier = Math.floor(st.calls / forceTest) % 2 === 0 ? policy.start_tier : (policy.start_tier === "cheap" ? "strong" : "cheap");
          rule = "test_forced_switch"; effort = st.effort;
        } else {
          const r = decide(policy, engine, st, sig, String(request.reason ?? "turn"), lastForEstimate, avgOut, recentLatency, now);
          tier = r.tier; effort = r.effort; rule = r.rule; considered = r.considered; advice = r.advice; est = r.est;
          if (rule === "step_up_effort_first") st.effortRaisedForTrouble = true;
          if (rule === "step_up_on_run_signals") st.holdStrongUntilCall = st.calls + policy.step_up_hold_calls;
        }
      } catch (e: any) {
        tier = policy.pinned_model; effort = policy.start_effort; rule = "fallback_pinned"; considered = [String(e?.message ?? e)];
      }
      const switched = tier !== prevTier && request.reason !== "direct";
      if (switched) { st.switches++; st.lastSwitchCall = st.calls; }
      if (request.reason !== "direct") { st.tier = tier; st.effort = effort; }
      const m = policy.models[tier];
      const { taskText, ...engineInput } = sig ?? ({} as any);
      pending = {
        record: "decision", decision_id: `${process.pid}-${st.calls}-${now}`, level: "session", ts: new Date(now).toISOString(), call_index: st.calls,
        reason: String(request.reason ?? "turn"), engine_input: engineInput, engine_output: advice, rule, rules_considered: considered,
        previous: { tier: prevTier, effort: prevEffort, model: request.previous?.model ? `${request.previous.model.provider}/${request.previous.model.id}` : "none" },
        chosen: { tier, effort, provider: m.provider, model: m.id }, switched, estimate: est,
        policy_version: policy.policy_version, policy_sha: policySha, plugin_version: PLUGIN_VERSION,
      };
      pending.explain = plainWords(pending);
      const pacedMs = paceProvider(policy, m.provider, est?.prefixTokens ?? 0);
      if (pacedMs > 0) pending.paced_ms = pacedMs;
      st.calls++;
      callStartedAt = Date.now();
      return { model: findModel(ctx, tier), thinkingLevel: effort, state: { ...st } };
    },
  });

  // Before each provider request: add Google's placeholder thought signature where earlier tool
  // calls (made by the other model) have none. Synchronous on purpose: the returned value replaces
  // the payload, and undefined keeps it unchanged.
  pi.on("before_provider_request", (event: any) => {
    try {
      const added = addMissingThoughtSignatures(event?.payload);
      if (!added) return undefined;
      if (pending) pending.request_patch = { thought_signatures_added: added, value: SKIP_THOUGHT_SIGNATURE };
      return event.payload;
    } catch { return undefined; }
  });

  // After each LLM call: log what the provider actually reported, next to the estimate.
  pi.on("message_end", async (event: any) => {
    const msg = event?.message;
    if (!msg || msg.role !== "assistant" || !pending) return;
    const u = msg.usage ?? {};
    const usage = { input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0 };
    const prov = msg.provider && msg.provider !== "router" ? msg.provider : pending.chosen.provider;
    const mod = msg.model && msg.model !== "auto" ? msg.model : pending.chosen.model;
    const pr = policy.prices[`${prov}/${mod}`] ?? priceOf(policy, `${pending.chosen.provider}/${pending.chosen.model}`);
    const rec: CallRecord = { decisionId: pending.decision_id, level: "session", provider: prov, model: mod,
      usage, listUsd: callCost(pr.list, usage), paidUsd: callCost(pr.paid, usage), latencyMs: msg.durationMs ?? (Date.now() - callStartedAt),
      endedAt: Date.now(), stopReason: msg.stopReason, error: msg.errorMessage ? String(msg.errorMessage).slice(0, 300) : undefined };
    calls.push(rec);
    recordSentTokens(prov, usage.input + usage.cacheRead + usage.cacheWrite);
    if (rec.error && UNAVAILABLE.test(rec.error) && DAILY.test(rec.error)) markExhausted(`${prov}/${mod}`, prov, rec.error, Date.now());
    st.spentListUsd += rec.listUsd;
    pending.actual = { provider: rec.provider, model: rec.model, usage, provider_cost_total: u.cost?.total ?? null, list_usd: rec.listUsd, paid_usd: rec.paidUsd,
      latency_ms: rec.latencyMs, stop_reason: rec.stopReason, error: rec.error,
      reported_provider: msg.provider ?? null, reported_model: msg.model ?? null, model_matches_choice: !msg.model || msg.model === "auto" ? null : msg.model === pending.chosen.model };
    if (pending.estimate) {
      const e = pending.estimate;
      const predicted = pending.switched ? e.switchUsd : e.stayUsd;
      const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
      pending.estimate_check = {
        predicted_prompt_tokens: e.prefixTokens, reported_prompt_tokens: promptTokens,
        prompt_token_error_pct: promptTokens ? Math.round(((e.prefixTokens - promptTokens) / promptTokens) * 1000) / 10 : null,
        predicted_cache: pending.switched ? "cold (switch)" : e.warm ? "warm" : "cold", reported_cached_tokens: usage.cacheRead,
        predicted_list_usd: predicted, reported_list_usd: rec.listUsd,
        note: "predicted = estimate for the option taken (stay or switch); reported = provider usage priced at POLICY.md list prices",
      };
    }
    decisions.push(pending);
    appendJsonl(decisionsFile, pending);
    pending = null;
  });

  // A compaction rebuilds the prompt: treat it as a cache reset.
  pi.on("session_compact", async (event: any) => {
    cacheResetAt = Date.now();
    appendJsonl(decisionsFile, { record: "cache_reset", ts: new Date().toISOString(), cause: "compaction", reason: event?.reason ?? null });
  });

  const writeReceipt = () => {
    const text = receiptText(policy, calls, st);
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(receiptFile, text + "\n"); } catch { /* ignore */ }
    appendJsonl(decisionsFile, { record: "receipt", ts: new Date().toISOString(), text });
    return text;
  };
  pi.on("agent_settled", async (_e: any, ctx: any) => {
    if (isChild) return;
    const text = writeReceipt();
    try { if (ctx?.hasUI) ctx.ui.notify(text, "info"); else process.stderr.write(text + "\n"); } catch { /* ignore */ }
  });

  // /route            explain the latest decisions in plain words
  // /route off | on   switch routing off (pin to configuration A's model) or back on
  pi.registerCommand("route", {
    description: "Explain the router's latest decisions; '/route off' pins one model, '/route on' resumes routing",
    handler: async (args: string, ctx: any) => {
      const a = String(args ?? "").trim().toLowerCase();
      let text: string;
      if (a === "off") { st.off = true; st.tier = policy.pinned_model; text = `Routing is OFF. Pinned to ${modelKey(policy.models[policy.pinned_model])}.`; appendJsonl(decisionsFile, { record: "off_switch", ts: new Date().toISOString(), off: true }); }
      else if (a === "on") { st.off = false; text = "Routing is ON."; appendJsonl(decisionsFile, { record: "off_switch", ts: new Date().toISOString(), off: false }); }
      else if (a === "receipt") text = writeReceipt();
      else text = decisions.length ? decisions.slice(-5).map(plainWords).join("\n") : "No routing decisions yet.";
      try { ctx?.ui?.notify ? ctx.ui.notify(text, "info") : process.stdout.write(text + "\n"); } catch { process.stdout.write(text + "\n"); }
    },
  });

  // Second level of routing: a sub-task in a fresh context, given a written spec, not the history.
  if (!isChild && typeof pi.registerTool === "function") {
    try {
      let parameters: any = {
        type: "object",
        properties: {
          goal: { type: "string", description: "What the sub-agent must achieve, in one or two sentences." },
          known: { type: "string", description: "Everything the sub-agent needs from this session: file paths, function names, error messages, findings." },
          done_when: { type: "string", description: "How the sub-agent knows it is finished." },
        },
        required: ["goal", "known", "done_when"],
      };
      try {
        // @ts-ignore typebox ships with Pi
        const tb: any = await import("typebox");
        const T = tb.Type ?? tb.default?.Type;
        if (T) parameters = T.Object({
          goal: T.String({ description: "What the sub-agent must achieve, in one or two sentences." }),
          known: T.String({ description: "Everything the sub-agent needs from this session: file paths, function names, error messages, findings." }),
          done_when: T.String({ description: "How the sub-agent knows it is finished." }),
        });
      } catch { /* plain JSON schema */ }
      pi.registerTool({
        name: "delegate_subtask",
        label: "Delegate sub-task",
        description: "Hand a self-contained sub-task (for example: find where something is defined, write a focused test, explain a failing test) to a fresh agent that does NOT see this conversation. Write a complete spec: the goal, what you already know (files, functions, findings), and when it is done. Returns the sub-agent's final answer.",
        parameters,
        execute: async (_id: string, params: any, signal?: AbortSignal) => {
          const spec = `# Sub-task\n\n## Goal\n${params.goal}\n\n## What is already known\n${params.known}\n\n## Done when\n${params.done_when}\n\nWork in the current directory. Finish with a short report of what you found or changed.`;
          const s = readSignals([{ role: "user", content: spec }], policy);
          const advice = engine.advise(s);
          // A sub-task starts in a fresh context, so its cache is cold: rule 7b's lower bar applies.
          const bar = policy.cold_switch_min_confidence ?? policy.engine_min_confidence;
          let tier: Tier = advice.confidence >= bar ? advice.tier : policy.start_tier;
          let rule = advice.confidence >= bar ? "subtask_engine_advice_cold_cache" : "subtask_start_tier";
          if (s.sensitiveTouched && tier !== "strong") { tier = "strong"; rule = "sensitive_floor"; }
          if (st.off) { tier = policy.pinned_model; rule = "off_switch"; }
          const m = policy.models[tier];
          const pr = priceOf(policy, modelKey(m));
          const specTokens = Math.ceil(spec.length / 4);
          const d: Decision = {
            record: "decision", decision_id: `${process.pid}-sub-${Date.now()}`, level: "subtask", ts: new Date().toISOString(), call_index: st.calls,
            reason: "subtask", engine_input: (({ taskText, ...rest }) => rest)(s), engine_output: advice, rule, rules_considered: [],
            previous: { tier: st.tier, effort: st.effort, model: modelKey(policy.models[st.tier]) }, chosen: { tier, effort: advice.effort, provider: m.provider, model: m.id },
            switched: tier !== st.tier,
            estimate: { prefixTokens: specTokens, newTokens: specTokens, expectedOutput: 800, warm: false, secondsSinceLastCall: null, ttlS: pr.cache_ttl_s,
              stayUsd: 0, switchUsd: (specTokens * pr.list.input + 800 * pr.list.output) / 1e6, perCallSavingUsd: 0, paysBackWithinCalls: 0 },
            policy_version: policy.policy_version, policy_sha: policySha, plugin_version: PLUGIN_VERSION,
          };
          const t0 = Date.now();
          const result = await runChild(m.provider, m.id, spec, signal);
          const usage = result.usage;
          const listUsd = callCost(pr.list, usage), paidUsd = callCost(pr.paid, usage);
          calls.push({ decisionId: d.decision_id, level: "subtask", provider: m.provider, model: m.id, usage, listUsd, paidUsd, latencyMs: Date.now() - t0, endedAt: Date.now() });
          st.spentListUsd += listUsd;
          d.actual = { provider: m.provider, model: m.id, usage, list_usd: listUsd, paid_usd: paidUsd, latency_ms: Date.now() - t0, child_calls: result.calls, exit_code: result.code,
            context_given: `spec only, ${spec.length} chars (no parent history)` };
          decisions.push(d);
          appendJsonl(decisionsFile, d);
          return { content: [{ type: "text", text: result.answer || `(sub-agent produced no answer; exit code ${result.code})` }], details: { model: modelKey(m), rule } };
        },
      });
    } catch (e: any) {
      appendJsonl(decisionsFile, { record: "warning", ts: new Date().toISOString(), message: `delegate_subtask not registered: ${e?.message ?? e}` });
    }
  }
}

/** Runs `pi --print --mode json` as a child process with only the spec as input. */
function runChild(provider: string, model: string, spec: string, signal?: AbortSignal): Promise<{ answer: string; usage: CallRecord["usage"]; calls: number; code: number | null }> {
  return new Promise((resolve) => {
    const sessDir = path.join(os.tmpdir(), "router-subtask-sessions");
    const args = [process.argv[1], "--print", "--mode", "json", "--session-dir", sessDir, "--provider", provider, "--model", model];
    const child = spawn(process.execPath, args, { cwd: process.cwd(), env: { ...process.env, ROUTER_CHILD: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let answer = "", calls = 0, buf = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), Number(process.env.ROUTER_SUBTASK_TIMEOUT_MS ?? 600_000));
    signal?.addEventListener?.("abort", () => child.kill("SIGTERM"));
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try {
          const ev = JSON.parse(line);
          if (ev.type === "message_end" && ev.message?.role === "assistant") {
            calls++;
            const u = ev.message.usage ?? {};
            usage.input += u.input ?? 0; usage.output += u.output ?? 0; usage.cacheRead += u.cacheRead ?? 0; usage.cacheWrite += u.cacheWrite ?? 0;
            const t = textOf(ev.message.content);
            if (t.trim()) answer = t;
          }
        } catch { /* not JSON */ }
      }
    });
    child.on("close", (code) => { clearTimeout(timer); resolve({ answer: answer.slice(0, 6000), usage, calls, code }); });
    child.on("error", () => { clearTimeout(timer); resolve({ answer: "", usage, calls, code: -1 }); });
    child.stdin.write(spec);
    child.stdin.end();
  });
}
