"""Apply the LAN UUID fix to an older desktop checkout, preserving other edits."""
import datetime
import os
from pathlib import Path
import re
import shutil
import sys

app = Path(sys.argv[1]).expanduser().resolve()
src = app / 'src'
if not (app / 'package.json').is_file() or not src.is_dir():
    raise SystemExit('Expected the BeanCAM app directory')
helper = src / 'lib/new-id.ts'
backup = app.parent / 'BeanCAM-source-backups' / datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
pattern = re.compile(r'(?<![\w.])crypto\.randomUUID\(\)')
changed = 0
for path in sorted(src.rglob('*')):
    if path.suffix not in ('.ts', '.tsx') or path == helper or (src / 'app/api') in path.parents:
        continue
    text = path.read_text()
    if not pattern.search(text):
        continue
    saved = backup / path.relative_to(app)
    saved.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, saved)
    text = pattern.sub('newId()', text)
    if not re.search(r'import\s*\{[^}]*\bnewId\b', text):
        relative = os.path.relpath(helper.with_suffix(''), path.parent).replace(os.sep, '/')
        if not relative.startswith('.'):
            relative = './' + relative
        statement = "import {newId} from '" + relative + "';\n"
        directive = re.match(r'''\s*(['"])use client\1\s*;?\s*''', text)
        pos = directive.end() if directive else 0
        text = text[:pos] + '\n' + statement + text[pos:]
    path.write_text(text)
    print('Patched:', path.relative_to(app))
    changed += 1
if not helper.exists():
    helper.write_text('''/** UUIDs for LAN HTTP browsers and workers. */
export function newId():string{
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
''')
print('Patched browser files:', changed)
print('Next: rebuild and restart the desktop BeanCAM server, then reload the browser.')
