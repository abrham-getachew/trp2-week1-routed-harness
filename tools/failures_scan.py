"""Scan every Harbor job under runs/ for the evidence FAILURES.md needs.

Usage: python tools/failures_scan.py [runs] [--out results/failures_scan.md]

Per trial it reports: the exception Harbor recorded, the reward, provider refusals (429/503)
per model, calls with cached tokens per model (incident 2), and for Best runs: whether the
plugin loaded, which rules fired, plugin errors (fallback_pinned) and calls where the model Pi
reported differs from the model the plugin chose.
"""
import argparse, json, re
from collections import Counter
from pathlib import Path

REFUSAL = re.compile(r"\b(429|503)\b|rate.?limit|high demand|overloaded|resource.?exhausted", re.I)


def find(obj, key):
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        for v in obj.values():
            r = find(v, key)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = find(v, key)
            if r is not None:
                return r
    return None


def jsonl(path):
    out = []
    if path.exists():
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def scan_trial(trial):
    r = {"trial": trial.name, "exception": "", "reward": None, "calls": 0, "refusals": Counter(), "cached_calls": Counter(),
         "calls_by_model": Counter(), "plugin_loaded": None, "rules": Counter(), "fallback_pinned": 0, "model_mismatch": 0}
    rf = trial / "result.json"
    if rf.exists():
        res = json.loads(rf.read_text(encoding="utf-8"))
        r["reward"] = find(res, "reward")
        exc = find(res, "exception_type")
        r["exception"] = str(exc) if exc else ""
    for ev in jsonl(trial / "agent" / "pi.txt"):
        if ev.get("type") != "message_end":
            continue
        m = ev.get("message") or {}
        if m.get("role") != "assistant":
            continue
        key = f"{m.get('provider')}/{m.get('model')}"
        r["calls"] += 1
        r["calls_by_model"][key] += 1
        if REFUSAL.search(m.get("errorMessage") or ""):
            r["refusals"][key] += 1
        if ((m.get("usage") or {}).get("cacheRead") or 0) > 0:
            r["cached_calls"][key] += 1
    decs = jsonl(trial / "agent" / "router-decisions.jsonl")
    if decs:
        r["plugin_loaded"] = any(d.get("record") == "plugin_loaded" for d in decs)
        for d in decs:
            if d.get("record") != "decision":
                continue
            r["rules"][d.get("rule")] += 1
            if d.get("rule") == "fallback_pinned":
                r["fallback_pinned"] += 1
            a = d.get("actual") or {}
            if a and a.get("model_matches_choice") is False:
                r["model_mismatch"] += 1
            err = a.get("error") or ""
            if err and REFUSAL.search(err):
                r["refusals"][f"{a.get('provider')}/{a.get('model')} (trace)"] += 1
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="?", default="runs")
    ap.add_argument("--out", default="results/failures_scan.md")
    a = ap.parse_args()
    lines = ["| Job | Trial | Reward | Harbor exception | LLM calls | Refusals (429/503) | Calls with cached tokens | Plugin loaded | Rules fired | Plugin errors | Model mismatches |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for job in sorted(p for p in Path(a.runs).iterdir() if p.is_dir()):
        for trial in sorted(p for p in job.iterdir() if p.is_dir()):
            r = scan_trial(trial)
            fmt = lambda c: "; ".join(f"{k}: {v}" for k, v in c.items()) or "0"
            cached = "; ".join(f"{k}: {r['cached_calls'][k]}/{n}" for k, n in r["calls_by_model"].items()) or "-"
            lines.append(f"| {job.name} | {r['trial']} | {r['reward']} | {r['exception'] or '-'} | {r['calls']} | {fmt(r['refusals'])} | {cached} | "
                         f"{'-' if r['plugin_loaded'] is None else r['plugin_loaded']} | {fmt(r['rules']) if r['rules'] else '-'} | {r['fallback_pinned']} | {r['model_mismatch']} |")
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
