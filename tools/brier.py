"""Brier score of PREDICTIONS.md against the outcomes in FAILURES.md (Brier 1950).

Usage: python tools/brier.py [PREDICTIONS.md] [FAILURES.md]

PREDICTIONS.md rows look like:  | 1 `incident-name` ... | **0.85** | ...
FAILURES.md outcome rows:       | 1 `incident-name` | 0.85 | Yes | evidence ... |
Brier = mean over incidents of (probability - outcome)^2, outcome 1 if it happened, else 0.
0.25 is the score of answering 0.5 for everything; lower is better.
"""
import re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
pred_file = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "PREDICTIONS.md"
fail_file = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "FAILURES.md"

preds = {}
for line in pred_file.read_text(encoding="utf-8").splitlines():
    m = re.match(r"\|\s*(\d+)\s+`([^`]+)`.*?\|\s*\*\*([0-9.]+)\*\*\s*\|", line)
    if m:
        preds[m.group(2)] = float(m.group(3))

outcomes = {}
for line in fail_file.read_text(encoding="utf-8").splitlines():
    m = re.match(r"\|\s*(\d+)\s+`([^`]+)`\s*\|\s*([0-9.]+)\s*\|\s*(Yes|No)\b", line)
    if m:
        outcomes[m.group(2)] = 1 if m.group(4) == "Yes" else 0

missing = [k for k in preds if k not in outcomes]
if missing:
    sys.exit(f"FAILURES.md has no outcome for: {', '.join(missing)}")
terms = [(k, preds[k], outcomes[k], (preds[k] - outcomes[k]) ** 2) for k in preds]
for k, p, o, t in terms:
    print(f"{k:32s} p={p:.2f} happened={o} (p-o)^2={t:.4f}")
print(f"Brier score over {len(terms)} predictions: {sum(t for *_, t in terms) / len(terms):.4f} (0.25 = always answering 0.5)")
