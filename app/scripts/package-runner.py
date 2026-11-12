"""Package the credential-free BeanCAM Fusion runner for Windows and Mac.

Writes the ignored data/BeanCAM-Runner.zip. The ZIP is reproducible: the same
source gives the same bytes on any computer. --check verifies an existing ZIP
against current source without writing anything.
"""
import argparse
import ast
import html
import io
import json
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZIP_STORED, ZipFile, ZipInfo

# A local .py/config/log dropped beside the add-in must never enter distribution.
MODULES = (
    'BeanCAM.py', 'bore_recognition.py', 'combined.py',
    'feature_adapter.py', 'feature_fit.py', 'output.py', 'placement.py',
    'pocket_recognition.py', 'plate_geometry.py', 'profiles.py',
)
PREFIX = 'BeanCAM-Runner/'
OUTPUT = Path('data/BeanCAM-Runner.zip')
PLACEHOLDER = 'http://BEANCAM_HOST_IP:3002'


def text_bytes(path):
    if path.is_symlink():
        raise ValueError('Runner distribution input must not be a symbolic link')
    # Git checkouts use CRLF on Windows and LF on Linux; ship the same bytes.
    return path.read_text(encoding='utf-8-sig').encode('utf-8')


def bundle_bytes(root, server_url=None):
    source = root / 'fusion/BeanCAM'
    files = (*MODULES, 'BeanCAM.manifest', 'config.example.json')
    contents = {PREFIX + 'BeanCAM/' + name: text_bytes(source / name) for name in files}
    for name in MODULES:
        ast.parse(contents[PREFIX + 'BeanCAM/' + name], filename=name)
    manifest = json.loads(contents[PREFIX + 'BeanCAM/BeanCAM.manifest'])
    if not all(os in manifest['supportedOS'] for os in ('windows', 'mac')):
        raise ValueError('Runner manifest must support Windows and Mac')
    # The setup guide is the bundle's README; fusion/README.md is developer documentation.
    guide = text_bytes(root / 'fusion/WINDOWS-SETUP.md').decode('utf-8')
    setup = text_bytes(root / 'fusion/Configure-BeanCAM.html').decode('utf-8')
    if server_url:
        url = urlsplit(server_url)
        if (url.scheme not in ('http', 'https') or not url.hostname or url.username or url.password
                or url.query or url.fragment or url.path not in ('', '/')):
            raise ValueError('Invalid server URL')
        server_url = server_url.rstrip('/')
        field = 'placeholder="' + PLACEHOLDER + '"'
        if field not in setup:
            raise ValueError('Configuration page has no address field to prefill')
        guide = guide.replace(PLACEHOLDER, server_url)
        setup = setup.replace(field, field + ' value="' + html.escape(server_url, quote=True) + '"')
    contents[PREFIX + 'README.md'] = guide.encode('utf-8')
    contents[PREFIX + 'Configure-BeanCAM.html'] = setup.encode('utf-8')
    if any(name.endswith('/config.json') or '/__pycache__/' in name or '.env' in name for name in contents):
        raise ValueError('Private configuration is not a distribution input')
    private = source / 'config.json'
    if private.exists():
        key = json.loads(private.read_text(encoding='utf-8-sig')).get('key', '')
        if key and any(key.encode('utf-8') in data for data in contents.values()):
            raise ValueError('Private runner credential found in distribution input')
    output = io.BytesIO()
    # Stored text is small and avoids compressor-version differences between computers.
    with ZipFile(output, 'w', compression=ZIP_STORED) as bundle:
        for name, data in sorted(contents.items()):
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_STORED
            bundle.writestr(info, data)
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server-url', help='Prefill the BeanCAM address in the setup page and guide')
    parser.add_argument('--check', action='store_true', help='Verify data/BeanCAM-Runner.zip matches current source')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    output = root / OUTPUT
    contents = bundle_bytes(root, args.server_url)
    if args.check:
        if not output.exists() or output.read_bytes() != contents:
            parser.exit(1, 'Runner ZIP is missing or stale; run scripts/package-runner.py\n')
        print('Runner ZIP matches current source; no private config, credentials or CAD included.')
        return
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(contents)
    print('Created the Fusion runner bundle; no private config, credentials or CAD included.')
    print(output)


if __name__ == '__main__':
    main()
