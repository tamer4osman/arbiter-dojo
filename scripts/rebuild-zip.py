#!/usr/bin/env python3
"""Rebuild download/arbiter-dojo.zip from the live working tree.

Structure: every included file lands under arbiter-dojo/ exactly as in the
project tree, plus the README and docs/screenshots overlay (stored in
game-docs/, which exists only for packaging - it is not part of the repo).

Included: src, public (game assets + WASM kernel), e2e, scripts (tooling),
configs, package.json, lockfile, .gitignore, next-env.d.ts.
Excluded: node_modules/.next/.git, template + harness residue (repos,
download, skills, tool-results, test-results, tests, examples, mini-services,
.zscripts, db, prisma, game-docs, Caddyfile, dev/server logs, build info).
"""
import os, shutil, zipfile

ROOT = '/home/z/my-project'
OUT = f'{ROOT}/download/arbiter-dojo.zip'
TMP = OUT + '.new'

EXCLUDE_DIRS = {
    'node_modules', '.next', '.git', 'repos', 'download', 'skills',
    'tool-results', 'test-results', 'tests', 'examples', 'mini-services',
    '.zscripts', 'db', 'prisma', 'game-docs', 'out',
}
EXCLUDE_FILES = {
    '.env', 'Caddyfile', 'dev.log', 'server.log', 'tsconfig.tsbuildinfo',
    '.gitignore.bak', '.dev.pid', 'dev.pid',
}

def included(path: str) -> bool:
    rel = os.path.relpath(path, ROOT)
    parts = rel.split(os.sep)
    if any(p in EXCLUDE_DIRS for p in parts[:-1]):
        return False
    if parts[-1] in EXCLUDE_FILES:
        return False
    return True

files = []
for base, dirs, names in os.walk(ROOT):
    dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
    for n in names:
        p = os.path.join(base, n)
        if included(p):
            files.append(p)
files.sort()

with zipfile.ZipFile(TMP, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in files:
        z.write(p, 'arbiter-dojo/' + os.path.relpath(p, ROOT))
    z.write(f'{ROOT}/game-docs/README.md', 'arbiter-dojo/README.md')
    for n in sorted(os.listdir(f'{ROOT}/game-docs/docs/screenshots')):
        z.write(f'{ROOT}/game-docs/docs/screenshots/{n}',
                f'arbiter-dojo/docs/screenshots/{n}')

shutil.move(TMP, OUT)
z = zipfile.ZipFile(OUT)
bad = z.testzip()
names = z.namelist()
print('entries:', len(names), '| integrity:', 'OK' if bad is None else f'BAD: {bad}')
print('size: %.2f MB' % (os.path.getsize(OUT) / 1e6))
leftover = [n for n in names if n.endswith(('.png', '.prisma'))]
print('stale ext leftovers:', leftover or 'none')
print('webp entries:', sum(1 for n in names if n.endswith('.webp')))
