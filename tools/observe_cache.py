"""Observe prompt-cache behaviour on OpenRouter and Gemini (no installs needed).

Sends the same long prefix several times and records, per call: the upstream provider
(OpenRouter), prompt tokens, cached tokens and the full usage block. Every raw response
is saved to interim/observed/ so it can be cited in SOURCES.md.

Usage (PowerShell):
  $env:OPENROUTER_API_KEY="..."
  python tools/observe_cache.py openrouter <model-id> --calls 6 --gap 20
  python tools/observe_cache.py openrouter <model-id> --calls 6 --gap 20 --session
  python tools/observe_cache.py openrouter <model-id> --calls 2 --gap 660   # 11-minute idle gap

  $env:GEMINI_API_KEY="..."
  python tools/observe_cache.py gemini <model-id> --calls 6 --gap 20
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent.parent / "interim" / "observed"

# About 12,000 tokens of stable text, so it is above every provider's caching minimum.
PREFIX = (
    "You are reviewing a Python payments service. Below is a long, stable reference "
    "section that stays identical on every request so the provider can cache it.\n"
    + "\n".join(
        f"Rule {i}: amounts are stored as integer cents; never use float for money; "
        f"round half-even only at the ledger boundary; log every adjustment with its reason."
        for i in range(1, 301)
    )
)


def post(url, headers, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, {"error": exc.read().decode(errors="replace")}


def call_openrouter(model, question, session_id):
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        sys.exit("Set OPENROUTER_API_KEY first.")
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": PREFIX},
            {"role": "user", "content": question},
        ],
        "max_tokens": 20,
        "usage": {"include": True},
    }
    if session_id:
        body["session_id"] = session_id
    status, data = post(
        "https://openrouter.ai/api/v1/chat/completions",
        {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        body,
    )
    usage = data.get("usage", {}) if isinstance(data, dict) else {}
    details = usage.get("prompt_tokens_details") or {}
    return status, data, {
        "provider": data.get("provider") if isinstance(data, dict) else None,
        "prompt_tokens": usage.get("prompt_tokens"),
        "cached_tokens": details.get("cached_tokens"),
        "cache_write_tokens": details.get("cache_write_tokens"),
    }


def call_gemini(model, question, _session_id):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        sys.exit("Set GEMINI_API_KEY first.")
    body = {
        "systemInstruction": {"parts": [{"text": PREFIX}]},
        "contents": [{"role": "user", "parts": [{"text": question}]}],
        "generationConfig": {"maxOutputTokens": 20},
    }
    status, data = post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        {"x-goog-api-key": key, "Content-Type": "application/json"},
        body,
    )
    usage = data.get("usageMetadata", {}) if isinstance(data, dict) else {}
    return status, data, {
        "provider": "google",
        "prompt_tokens": usage.get("promptTokenCount"),
        "cached_tokens": usage.get("cachedContentTokenCount"),
        "cache_write_tokens": None,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("target", choices=["openrouter", "gemini"])
    ap.add_argument("model")
    ap.add_argument("--calls", type=int, default=6)
    ap.add_argument("--gap", type=float, default=20, help="seconds between calls")
    ap.add_argument("--session", action="store_true", help="send a fixed session_id (OpenRouter)")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    tag = "session" if args.session else "nosession"
    out = OUT_DIR / f"{args.target}_{args.model.replace('/', '_').replace(':', '_')}_{tag}_{stamp}.jsonl"
    session_id = str(uuid.uuid4()) if args.session else None
    fn = call_openrouter if args.target == "openrouter" else call_gemini

    print(f"Writing raw responses to {out}")
    print(f"{'call':>4} {'time (UTC)':>20} {'status':>6} {'provider':>20} {'prompt':>8} {'cached':>8}")
    with out.open("w", encoding="utf-8") as fh:
        for i in range(1, args.calls + 1):
            t0 = time.time()
            status, data, row = fn(args.model, f"Question {i}: reply with the word OK.", session_id)
            row.update({
                "call": i,
                "utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "status": status,
                "latency_s": round(time.time() - t0, 2),
                "gap_s": args.gap,
                "session_id": session_id,
            })
            fh.write(json.dumps({"summary": row, "raw": data}) + "\n")
            print(f"{i:>4} {row['utc'][11:19]:>20} {status:>6} {str(row['provider']):>20} "
                  f"{str(row['prompt_tokens']):>8} {str(row['cached_tokens']):>8}")
            if i < args.calls:
                time.sleep(args.gap)


if __name__ == "__main__":
    main()
