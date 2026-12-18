#!/usr/bin/env python3
"""Собирает zerek-funtech.zip для портала FUNTECH из папки public/ (с подключением SDK)."""
import os, zipfile, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
pub = root / 'public'
html = (pub / 'index.html').read_text(encoding='utf-8')
tag = '<meta name="viewport" content="width=device-width,initial-scale=1">'
assert html.count(tag) == 1
html = html.replace(tag, tag + '\n<script src="/__funtech/sdk-v1.js"></script>')
out = root / 'zerek-funtech.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('index.html', html)
    z.write(root / 'funtech.json', 'funtech.json')
    z.write(pub / 'cover.jpg', 'cover.jpg')
    for p in sorted((pub / 'assets').rglob('*')):
        if p.is_file():
            z.write(p, p.relative_to(pub).as_posix())
print(out)
