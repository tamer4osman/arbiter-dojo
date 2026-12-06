#!/usr/bin/env bash
# OmniCheck scan harness for arbiter-dojo.
#
# Why a harness: oc's tsconfig alias walk stops at the analysis root, so
# `oc check src e2e scripts` never sees the project tsconfig.json and every
# `@/` import fails to resolve (~13 false findings). Copying src/e2e/scripts
# into a temp root with a paths-adjusted tsconfig makes alias resolution work
# without touching project files. oc ignores node_modules/dist/build dirs.
set -euo pipefail

ROOT=/home/z/my-project
OC="$ROOT/repos/omnicheck/build/default/oc"
PACKS="$ROOT/repos/omnicheck/packs"
RUN=/tmp/oc-run
OUT=${1:-/tmp/oc-report.json}

rm -rf "$RUN"
mkdir -p "$RUN"
cp -r "$ROOT/src" "$ROOT/e2e" "$ROOT/scripts" "$RUN/"
# harness tsconfig: same paths feature, rewritten relative to src/
python3 - "$ROOT" <<'EOF'
import re, sys
root = sys.argv[1]
raw = open(f'{root}/tsconfig.json').read()
raw = re.sub(r'"paths":\s*\{[^}]*\}', '"paths": { "@/*": ["./*"] }', raw, flags=re.S)
open('/tmp/oc-run/src/tsconfig.json', 'w').write(raw)
EOF

cd "$RUN"
OC_PACKS_DIR="$PACKS" "$OC" check src e2e scripts --triage > "$OUT"
python3 - "$OUT" <<'EOF'
import json, sys
from collections import Counter
d = json.load(open(sys.argv[1]))
c = Counter(f"{f['rule']}/{f['severity']}" for f in d['findings'])
print('findings:', len(d['findings']))
for k, v in sorted(c.items()):
    print(f'  {k}: {v}')
for f in d['findings']:
    if f['severity'] != 'info':
        print(f"  {f['rule']} {f['file']}:{f['line']} {f['symbol']} - {f['message'][:80]}")
EOF
