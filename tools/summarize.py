"""Build the RESULTS figures from Harbor job folders.

Usage:
  python tools/summarize.py --A runs/A-... --B runs/B-... --Best runs/Best-... [--heldout HELDOUT.md] [--out results]

For each configuration and each held-out task it reads, from the committed run files only:
  <job>/<trial>/result.json                      pass/fail (verifier reward) and timings
  <job>/<trial>/agent/pi.txt                     every LLM call Pi made (usage, model, latency)
  <job>/<trial>/agent/router-decisions.jsonl     plugin decisions (Best only; also sub-task calls)
and writes results/per_task.csv, results/per_call.csv, results/summary.json and a Markdown table.
It also writes router-decisions.outcome.jsonl next to each decision file: the same records with the
task outcome attached (requirement 8).
"""
import argparse, csv, json, re, statistics, sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_prices():
    text = (ROOT / "POLICY.md").read_text(encoding="utf-8")
    m = re.search(r"```json\s*(.*?)```", text, re.S)
    return json.loads(m.group(1))["prices"]


PRICES = load_prices()


def price(provider, model, kind):
    row = PRICES.get(f"{provider}/{model}")
    return row[kind] if row else None


def heldout_ids(path):
    text = Path(path).read_text(encoding="utf-8")
    return sorted(set(re.findall(r"tasks/swe-rebench/([A-Za-z0-9_.-]+)", text)))


def find(obj, key):
    """First value for `key` anywhere in a nested JSON object."""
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


def parse_time(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None


def task_of(trial_dir, ids):
    """Task id of a trial folder. Harbor cuts long task names in folder names
    (pyinfra-dev__pyinfra-1679_interf__AuCD5EB), so read the name from the trial's own files first."""
    for fname in ("result.json", "config.json"):
        f = trial_dir / fname
        if f.exists():
            try:
                obj = json.loads(f.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                continue
            for key in ("task_name", "task_id", "name"):
                v = find(obj, key)
                if isinstance(v, str):
                    v = v.split("/")[-1]
                    if v in ids:
                        return v
            text = json.dumps(obj)
            hits = [t for t in ids if t in text]
            if len(hits) == 1:
                return hits[0]
    name = trial_dir.name
    prefix = name.rsplit("__", 1)[0] if name.count("__") >= 2 else name
    hits = [t for t in ids if t.startswith(prefix) or name.startswith(t + "__")]
    return hits[0] if len(hits) == 1 else None


def calls_from_pi(pi_txt):
    calls = []
    if not pi_txt.exists():
        return calls
    for line in pi_txt.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        if ev.get("type") != "message_end":
            continue
        msg = ev.get("message") or {}
        if msg.get("role") != "assistant":
            continue
        u = msg.get("usage") or {}
        calls.append({
            "provider": msg.get("provider"), "model": msg.get("model"),
            "input": u.get("input", 0) or 0, "cache_read": u.get("cacheRead", 0) or 0,
            "cache_write": u.get("cacheWrite", 0) or 0, "output": u.get("output", 0) or 0,
            "latency_ms": msg.get("durationMs"), "stop_reason": msg.get("stopReason"),
            "error": (msg.get("errorMessage") or "")[:200], "level": "session",
        })
    return calls


def decisions(trial_dir):
    f = trial_dir / "agent" / "router-decisions.jsonl"
    out = []
    if f.exists():
        for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def cost(call, kind):
    p = price(call["provider"], call["model"], kind)
    if p is None:
        return None
    return {
        "uncached_input": call["input"] * p["input"] / 1e6 + call["cache_write"] * p["input"] * p["cache_write_multiplier"] / 1e6,
        "cached_input": call["cache_read"] * p["cache_read"] / 1e6,
        "output": call["output"] * p["output"] / 1e6,
    }


ESTIMATES = []


def summarize_config(label, job_dirs, ids, rows_task, rows_call, traces_dir=None):
    per_task = {}
    for job in job_dirs:
        for trial in sorted(p for p in Path(job).iterdir() if p.is_dir()):
            t = task_of(trial, ids)
            if not t:
                continue
            res = {}
            rf = trial / "result.json"
            if rf.exists():
                res = json.loads(rf.read_text(encoding="utf-8"))
            reward = find(res, "reward")
            exc = find(res, "exception_type") or find(res, "exception_info")
            passed = reward is not None and float(reward) >= 1.0
            ae = find(res, "agent_execution") or {}
            start, end = parse_time(find(ae, "started_at")), parse_time(find(ae, "finished_at"))
            if not (start and end):
                start, end = parse_time(find(res, "started_at")), parse_time(find(res, "finished_at"))
            wall = (end - start).total_seconds() if start and end else None
            calls = calls_from_pi(trial / "agent" / "pi.txt")
            decs = decisions(trial)
            # Router runs: Pi may report the virtual model; take the real one from the decision record.
            acts = [d for d in decs if d.get("record") == "decision" and d.get("level") == "session" and d.get("actual")]
            if acts and len(acts) == len(calls):
                for c, d in zip(calls, acts):
                    c["provider"], c["model"] = d["actual"]["provider"], d["actual"]["model"]
            for d in decs:
                if d.get("record") == "decision" and d.get("level") == "subtask" and d.get("actual"):
                    u = d["actual"]["usage"]
                    calls.append({"provider": d["actual"]["provider"], "model": d["actual"]["model"], "input": u["input"],
                                  "cache_read": u["cacheRead"], "cache_write": u["cacheWrite"], "output": u["output"],
                                  "latency_ms": d["actual"].get("latency_ms"), "stop_reason": "subtask", "error": "", "level": "subtask"})
            for d in decs:
                ec = d.get("estimate_check")
                if d.get("record") == "decision" and ec:
                    ESTIMATES.append({"config": label, "task": t, "call_index": d.get("call_index"), "rule": d.get("rule"),
                                      "switched": d.get("switched"), "chosen": d.get("chosen", {}).get("tier"), **ec})
            models = [f"{c['provider']}/{c['model']}" for c in calls if c["level"] == "session"]
            switches = sum(1 for a, b in zip(models, models[1:]) if a != b)
            # Decisions the plugin marked as a switch; unlike `switches`, this includes moving off
            # the start tier before the first call (no cache is lost there).
            switch_decisions = sum(1 for d in decs if d.get("record") == "decision" and d.get("level") == "session" and d.get("switched"))
            # Attach the outcome to every decision record (requirement 8).
            if decs:
                outcome_file = trial / "agent" / "router-decisions.outcome.jsonl"
                with open(outcome_file, "w", encoding="utf-8") as fh:
                    for d in decs:
                        if d.get("record") == "decision":
                            d["outcome"] = {"task": t, "passed": passed, "reward": reward, "config": label}
                        fh.write(json.dumps(d) + "\n")
                if traces_dir is not None and label == "Best":
                    traces_dir.mkdir(parents=True, exist_ok=True)
                    (traces_dir / f"{trial.name}.jsonl").write_text(outcome_file.read_text(encoding="utf-8"), encoding="utf-8")
            entry = {"config": label, "task": t, "trial": trial.name, "job": Path(job).name, "passed": passed, "reward": reward,
                     "exception": str(exc)[:120] if exc else "", "wall_s": wall, "calls": len(calls), "switches": switches, "switch_decisions": switch_decisions}
            for kind in ("paid", "list"):
                tot = {"uncached_input": 0.0, "cached_input": 0.0, "output": 0.0}
                for c in calls:
                    cc = cost(c, kind)
                    if cc:
                        for k in tot:
                            tot[k] += cc[k]
                for k, v in tot.items():
                    entry[f"{kind}_{k}"] = v
            entry["tok_input"] = sum(c["input"] + c["cache_write"] for c in calls)
            entry["tok_cached"] = sum(c["cache_read"] for c in calls)
            entry["tok_output"] = sum(c["output"] for c in calls)
            entry["latencies"] = [c["latency_ms"] for c in calls if c.get("latency_ms")]
            entry["errors_429_503"] = sum(1 for c in calls if re.search(r"\b(429|503)\b|rate.?limit|high demand", c["error"] or "", re.I))
            # Keep the last attempt per task (retries are separate trials).
            if t not in per_task or (trial.stat().st_mtime > per_task[t]["_mtime"]):
                entry["_mtime"] = trial.stat().st_mtime
                per_task[t] = entry
            for c in calls:
                rows_call.append({"config": label, "task": t, "trial": trial.name, **{k: c[k] for k in ("level", "provider", "model", "input", "cache_read", "cache_write", "output", "latency_ms", "stop_reason", "error")}})
    for t in ids:
        if t not in per_task:
            per_task[t] = {"config": label, "task": t, "trial": "", "job": "", "passed": False, "reward": None, "exception": "not run",
                           "wall_s": None, "calls": 0, "switches": 0, "switch_decisions": 0, "latencies": [], "tok_input": 0, "tok_cached": 0, "tok_output": 0, "errors_429_503": 0,
                           **{f"{k}_{c}": 0.0 for k in ("paid", "list") for c in ("uncached_input", "cached_input", "output")}}
    tasks = [per_task[t] for t in ids]
    for e in tasks:
        r = {k: v for k, v in e.items() if k not in ("latencies", "_mtime")}
        rows_task.append(r)
    passed = sum(1 for e in tasks if e["passed"])
    lat = [x for e in tasks for x in e["latencies"]]
    walls = [e["wall_s"] for e in tasks if e["wall_s"]]
    tin, tcache = sum(e["tok_input"] for e in tasks), sum(e["tok_cached"] for e in tasks)
    s = {"config": label, "passed": passed, "total": len(ids),
         "cache_hit_rate": tcache / (tin + tcache) if tin + tcache else None,
         "median_call_latency_s": statistics.median(lat) / 1000 if lat else None,
         "median_wall_clock_min": statistics.median(walls) / 60 if walls else None,
         "switches": sum(e["switches"] for e in tasks), "switch_decisions": sum(e["switch_decisions"] for e in tasks),
         "calls": sum(e["calls"] for e in tasks),
         "errors_429_503": sum(e["errors_429_503"] for e in tasks),
         "tok_input_total": tin, "tok_cached_total": tcache, "tok_output_total": sum(e["tok_output"] for e in tasks)}
    for kind in ("paid", "list"):
        for c in ("uncached_input", "cached_input", "output"):
            total = sum(e[f"{kind}_{c}"] for e in tasks)
            s[f"{kind}_{c}_per_passed"] = total / passed if passed else None
            s[f"{kind}_{c}_total"] = total
    return s


def fmt(v, kind="usd"):
    if v is None:
        return "n/a"
    if kind == "usd":
        return f"${v:.4f}"
    if kind == "pct":
        return f"{v * 100:.1f}%"
    return f"{v:.1f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--A", nargs="*", default=[])
    ap.add_argument("--B", nargs="*", default=[])
    ap.add_argument("--Best", nargs="*", default=[])
    ap.add_argument("--heldout", default=str(ROOT / "HELDOUT.md"))
    ap.add_argument("--out", default=str(ROOT / "results"))
    ap.add_argument("--traces", default=str(ROOT / "traces"), help="where the Best decision records (with outcomes) are copied")
    a = ap.parse_args()
    ids = heldout_ids(a.heldout)
    rows_task, rows_call, summary = [], [], []
    for label, dirs in (("A", a.A), ("B", a.B), ("Best", a.Best)):
        if dirs:
            summary.append(summarize_config(label, dirs, ids, rows_task, rows_call, Path(a.traces)))
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, rows in (("per_task.csv", rows_task), ("per_call.csv", rows_call)):
        if rows:
            with open(out / name, "w", newline="", encoding="utf-8") as fh:
                w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
                w.writeheader()
                w.writerows(rows)
    est_summary = {}
    if ESTIMATES:
        with open(out / "estimates.csv", "w", newline="", encoding="utf-8") as fh:
            keys = [k for k in ESTIMATES[0].keys() if k != "note"]
            w = csv.DictWriter(fh, fieldnames=keys, extrasaction="ignore")
            w.writeheader()
            w.writerows(ESTIMATES)
        errs = [abs(e["prompt_token_error_pct"]) for e in ESTIMATES if e.get("prompt_token_error_pct") is not None]
        ratios = [e["predicted_list_usd"] / e["reported_list_usd"] for e in ESTIMATES if e.get("reported_list_usd")]
        sw = [e for e in ESTIMATES if e.get("switched")]
        est_summary = {
            "decisions_checked": len(ESTIMATES),
            "median_abs_prompt_token_error_pct": statistics.median(errs) if errs else None,
            "median_predicted_over_reported_cost": statistics.median(ratios) if ratios else None,
            "predicted_warm_but_no_cached_tokens": sum(1 for e in ESTIMATES if e.get("predicted_cache") == "warm" and not e.get("reported_cached_tokens")),
            "predicted_cold_but_cached_tokens": sum(1 for e in ESTIMATES if e.get("predicted_cache") != "warm" and (e.get("reported_cached_tokens") or 0) > 0),
            "switches": [{k: e.get(k) for k in ("task", "call_index", "rule", "chosen", "predicted_prompt_tokens", "reported_prompt_tokens",
                                                "predicted_cache", "reported_cached_tokens", "predicted_list_usd", "reported_list_usd")} for e in sw],
        }
    (out / "summary.json").write_text(json.dumps({"configs": summary, "estimates": est_summary}, indent=2), encoding="utf-8")
    lines = ["| Config | Passed | Paid $/passed: uncached in | cached in | output | List $/passed: uncached in | cached in | output | Cache hit rate | Median latency per call (s) | Median wall-clock per task (min) | Switches (model changes between calls) | Switch decisions (incl. before call 1) | LLM calls | 429/503 errors |",
             "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for s in summary:
        lines.append(f"| {s['config']} | {s['passed']}/{s['total']} | {fmt(s['paid_uncached_input_per_passed'])} | {fmt(s['paid_cached_input_per_passed'])} | {fmt(s['paid_output_per_passed'])} | "
                     f"{fmt(s['list_uncached_input_per_passed'])} | {fmt(s['list_cached_input_per_passed'])} | {fmt(s['list_output_per_passed'])} | {fmt(s['cache_hit_rate'], 'pct')} | "
                     f"{fmt(s['median_call_latency_s'], 'n')} | {fmt(s['median_wall_clock_min'], 'n')} | {s['switches']} | {s['switch_decisions']} | {s['calls']} | {s['errors_429_503']} |")
    lines += ["", "Totals behind the per-passed figures (cost per passed task = total / passed):", "",
              "| Config | Passed | Paid total | List total: uncached in | cached in | output | Total tokens: uncached in | cached in | output |",
              "|---|---|---|---|---|---|---|---|---|"]
    for s_ in summary:
        paid = s_["paid_uncached_input_total"] + s_["paid_cached_input_total"] + s_["paid_output_total"]
        lines.append(f"| {s_['config']} | {s_['passed']} | {fmt(paid)} | {fmt(s_['list_uncached_input_total'])} | {fmt(s_['list_cached_input_total'])} | {fmt(s_['list_output_total'])} | "
                     f"{s_['tok_input_total']:,} | {s_['tok_cached_total']:,} | {s_['tok_output_total']:,} |")
    if est_summary:
        lines += ["", f"Switch estimates checked against reported usage: {est_summary['decisions_checked']} decisions; "
                      f"median prompt-token error {fmt(est_summary['median_abs_prompt_token_error_pct'], 'n')}%; "
                      f"median predicted/reported cost {fmt(est_summary['median_predicted_over_reported_cost'], 'n')}; "
                      f"predicted warm but 0 cached tokens: {est_summary['predicted_warm_but_no_cached_tokens']}; "
                      f"predicted cold but cached tokens reported: {est_summary['predicted_cold_but_cached_tokens']}."]
    table = "\n".join(lines)
    (out / "summary.md").write_text(table + "\n", encoding="utf-8")
    print(table)


if __name__ == "__main__":
    sys.exit(main())
