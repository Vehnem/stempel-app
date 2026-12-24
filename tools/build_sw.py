#!/usr/bin/env python3
"""Write the file list and a content hash into public/sw.js so installed apps update.

    python3 tools/build_sw.py          # update sw.js
    python3 tools/build_sw.py --check  # fail if sw.js is out of date
"""
import hashlib
import json
import re
import sys
from pathlib import Path

PUBLIC = Path(__file__).resolve().parent.parent / "public"
SW = PUBLIC / "sw.js"

files = sorted(p for p in PUBLIC.rglob("*") if p.is_file() and p != SW and p.suffix != ".txt" and not p.name.startswith("."))
digest = hashlib.sha256()
for path in files:
    digest.update(path.relative_to(PUBLIC).as_posix().encode() + b"\0" + path.read_bytes())
names = ["./"] + [p.relative_to(PUBLIC).as_posix() for p in files if p.name != "index.html"]

old = SW.read_text()
new = re.sub(r"const VERSION = .*;", f"const VERSION = '{digest.hexdigest()[:12]}';", old, count=1)
new = re.sub(r"const FILES = .*;", lambda _: f"const FILES = {json.dumps(names)};", new, count=1)
if "--check" in sys.argv:
    sys.exit("public/sw.js is out of date, run tools/build_sw.py" if new != old else 0)
SW.write_text(new)
print(f"{len(names)} files, version {digest.hexdigest()[:12]}")
