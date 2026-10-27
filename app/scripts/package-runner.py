"""Create a Windows/Mac add-in bundle without real credentials or user CAD."""
import ast
import argparse
import html
from urllib.parse import urlsplit
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
parser=argparse.ArgumentParser();parser.add_argument('--server-url');args=parser.parse_args()
if args.server_url:
    url=urlsplit(args.server_url)
    if url.scheme not in ('http','https') or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ('','/'):raise ValueError('Invalid server URL')
app=Path(__file__).resolve().parents[1]
source=app/'fusion/BeanCAM'
output=app/'data/BeanCAM-Windows-Runner.zip'
output.parent.mkdir(parents=True,exist_ok=True)
files=[*sorted(source.glob('*.py')),source/'BeanCAM.manifest',source/'config.example.json']
for file in files:
    if file.suffix=='.py':ast.parse(file.read_bytes(),filename=str(file))  # bytes: decoded as Python itself does, not by locale
manifest=json.loads((source/'BeanCAM.manifest').read_text(encoding='utf-8'));assert 'windows' in manifest['supportedOS']
# Explicit UTF-8: a Windows cp1252 locale would otherwise garble the bundled guide and page.
guide=(app/'fusion/WINDOWS-SETUP.md').read_text(encoding='utf-8')
setup=(app/'fusion/Configure-BeanCAM.html').read_text(encoding='utf-8')
if args.server_url:
    guide=guide.replace('http://YOUR_MAC_IP:3002',args.server_url)
    setup=setup.replace('placeholder="http://YOUR_MAC_IP:3002"','placeholder="http://YOUR_MAC_IP:3002" value="'+html.escape(args.server_url,quote=True)+'"')
texts={'BeanCAM-Windows/README.md':guide.encode('utf-8'),'BeanCAM-Windows/Configure-BeanCAM.html':setup.encode('utf-8')}
# Scan exactly what will be bundled before writing, so a leaking bundle is never created.
contents={'BeanCAM-Windows/BeanCAM/'+file.name:file.read_bytes() for file in files}
contents.update(texts)
assert not any(name.endswith('/config.json') or '/__pycache__/' in name or '.env' in name for name in contents)
private=source/'config.json'
if private.exists():
    key=json.loads(private.read_text(encoding='utf-8-sig')).get('key','')
    if key:assert not any(key.encode('utf-8') in data for data in contents.values())
with ZipFile(output,'w',ZIP_DEFLATED) as bundle:
    for file in files:bundle.write(file,'BeanCAM-Windows/BeanCAM/'+file.name)
    for name,data in texts.items():bundle.writestr(name,data)
print('Created Windows runner bundle; no private config, credentials or CAD included.')
print(output)
