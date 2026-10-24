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
    if file.suffix=='.py':ast.parse(file.read_text(),filename=str(file))
manifest=json.loads((source/'BeanCAM.manifest').read_text());assert 'windows' in manifest['supportedOS']
with ZipFile(output,'w',ZIP_DEFLATED) as bundle:
    for file in files:bundle.write(file,'BeanCAM-Windows/BeanCAM/'+file.name)
    guide=(app/'fusion/WINDOWS-SETUP.md').read_text()
    setup=(app/'fusion/Configure-BeanCAM.html').read_text()
    if args.server_url:
        guide=guide.replace('http://YOUR_MAC_IP:3002',args.server_url)
        setup=setup.replace('placeholder="http://YOUR_MAC_IP:3002"','placeholder="http://YOUR_MAC_IP:3002" value="'+html.escape(args.server_url,quote=True)+'"')
    bundle.writestr('BeanCAM-Windows/README.md',guide)
    bundle.writestr('BeanCAM-Windows/Configure-BeanCAM.html',setup)
with ZipFile(output) as bundle:
    assert not any(name.endswith('/config.json') or '/__pycache__/' in name or '.env' in name for name in bundle.namelist())
    private=source/'config.json'
    if private.exists():
        key=json.loads(private.read_text()).get('key','')
        if key:assert not any(key.encode() in bundle.read(name) for name in bundle.namelist())
print('Created Windows runner bundle; no private config, credentials or CAD included.')
print(output)
