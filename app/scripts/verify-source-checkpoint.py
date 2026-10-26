"""Verify named source checkpoint without inspecting user data."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
checkpoint = json.loads((root / 'SOURCE-CHECKPOINT.json').read_text())
failures = []
for name, expected in checkpoint['sha256'].items():
    source = root / name
    if not source.is_file():
        failures.append(name + ': missing')
    elif hashlib.sha256(source.read_bytes()).hexdigest() != expected:
        failures.append(name + ': differs')
print(checkpoint['title'])
for failure in failures:
    print(failure)
print(f"{len(checkpoint['sha256'])} checkpoint files checked; {len(failures)} mismatches")
sys.exit(bool(failures))
