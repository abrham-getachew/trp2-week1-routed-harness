"""Remove API keys from run files before they are committed.

Usage:  python tools/scrub_secrets.py runs
Reads the key values from GEMINI_API_KEY, GOOGLE_API_KEY and OPENROUTER_API_KEY in this window's
environment and replaces every occurrence in files under the given folder with "***".
Also masks anything that looks like an OpenRouter key (sk-or-...) or a Google key (AIza... / AQ....),
including public keys that a task's own source code contains (an agent that reads such a file
copies it into its log). Works on raw bytes, so files that are not valid UTF-8 are handled too.
"""
import os, re, sys
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else "runs")
secrets = [v.encode() for k in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY") if (v := os.environ.get(k)) and len(v) > 8]
patterns = [re.compile(rb"sk-or-v1-[A-Za-z0-9]{20,}"), re.compile(rb"AIza[0-9A-Za-z_\-]{30,}"), re.compile(rb"\bAQ\.[0-9A-Za-z_\-]{20,}")]
changed = 0
for f in root.rglob("*"):
    if not f.is_file() or f.stat().st_size > 200_000_000:
        continue
    try:
        data = f.read_bytes()
    except OSError:
        continue
    new = data
    for s in secrets:
        new = new.replace(s, b"***")
    for p in patterns:
        new = p.sub(b"***", new)
    if new != data:
        f.write_bytes(new)
        changed += 1
        print("scrubbed", f)
print(f"done: {changed} file(s) changed; {len(secrets)} key value(s) from the environment checked")
