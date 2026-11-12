"""Distribution confidentiality and cross-platform reproducibility of the runner ZIP."""
import importlib.util
import io
import os
import pathlib
import shutil
import tempfile
from zipfile import ZipFile

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('runner_package', ROOT / 'scripts/package-runner.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)

# Every add-in module is listed explicitly; a new module must be added to the allowlist.
assert sorted(package.MODULES) == sorted(p.name for p in (ROOT / 'fusion/BeanCAM').glob('*.py')), 'Update MODULES in scripts/package-runner.py'

with tempfile.TemporaryDirectory() as folder:
    root = pathlib.Path(folder)
    paths = [*(pathlib.Path('fusion/BeanCAM') / name for name in (*package.MODULES, 'BeanCAM.manifest', 'config.example.json')),
             pathlib.Path('fusion/WINDOWS-SETUP.md'), pathlib.Path('fusion/Configure-BeanCAM.html')]
    for path in paths:
        destination = root / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / path, destination)
    source = root / 'fusion/BeanCAM'
    marker = 'example-local-only-runner'
    (source / 'config.json').write_text('{"key":"' + marker + '"}', encoding='utf-8')
    (source / 'local-helper.py').write_text(marker, encoding='utf-8')
    (source / 'BeanCAM-runner.log').write_text(marker, encoding='utf-8')
    original = package.bundle_bytes(root)
    assert package.bundle_bytes(root) == original, 'Packaging must be reproducible'
    hosted = package.bundle_bytes(root, 'https://cam.example.test/')
    with ZipFile(io.BytesIO(hosted)) as bundle:
        assert b'value="https://cam.example.test"' in bundle.read(package.PREFIX + 'Configure-BeanCAM.html')
        guide = bundle.read(package.PREFIX + 'README.md')
        assert b'https://cam.example.test' in guide and package.PLACEHOLDER.encode() not in guide
    for address in ('ftp://cam.example.test', 'https://cam.example.test/other', 'https://cam.example.test/?key=secret',
                    'https://user:secret@cam.example.test', 'https://cam.example.test/#part', 'cam.example.test:3002'):
        try:
            package.bundle_bytes(root, address)
        except ValueError:
            pass
        else:
            raise AssertionError('Unsupported runner address accepted: ' + address)
    assert marker.encode() not in original
    with ZipFile(io.BytesIO(original)) as bundle:
        names = bundle.namelist()
        assert names == sorted(names) and all(name.startswith(package.PREFIX) for name in names)
        assert package.PREFIX + 'BeanCAM/config.example.json' in names
        assert package.PREFIX + 'BeanCAM/plate_geometry.py' in names
        assert not any(name.endswith(('/config.json', '/local-helper.py', '.log')) for name in names)
        assert all(info.date_time == (1980, 1, 1, 0, 0, 0) for info in bundle.infolist())
        assert package.PLACEHOLDER.encode() in bundle.read(package.PREFIX + 'Configure-BeanCAM.html')
        assert bundle.testzip() is None
    # Checkout line endings must not change the ZIP on another OS.
    for path in paths:
        data = (root / path).read_bytes().replace(b'\r\n', b'\n')
        (root / path).write_bytes(data.replace(b'\n', b'\r\n'))
    assert package.bundle_bytes(root) == original
    # A symbolic link could pull a file from outside the add-in into the ZIP.
    target = source / 'output.py'
    moved = source / 'output-real.txt'
    target.rename(moved)
    try:
        os.symlink(moved, target)
    except (OSError, NotImplementedError):
        linked = False  # Windows without the symlink privilege
    else:
        linked = True
        try:
            package.bundle_bytes(root)
        except ValueError as error:
            assert 'symbolic link' in str(error)
        else:
            raise AssertionError('Symbolic link was packaged')
        target.unlink()
    moved.rename(target)
    assert package.bundle_bytes(root) == original
    # An accidentally copied live credential in a whitelisted source is refused.
    with (source / 'profiles.py').open('a', encoding='utf-8') as output:
        output.write('\n# ' + marker + '\n')
    try:
        package.bundle_bytes(root)
    except ValueError as error:
        assert 'Private runner credential' in str(error)
    else:
        raise AssertionError('Private credential in source was packaged')

# The real source packages cleanly; nothing is written (the ZIP under data/ is built on request).
with ZipFile(io.BytesIO(package.bundle_bytes(ROOT))) as bundle:
    assert bundle.testzip() is None
print('PASS: runner ZIP is reproducible across CRLF/LF checkouts, lists modules explicitly, excludes private/local files and refuses embedded credentials'
      + (', symbolic links' if linked else ' (symbolic-link refusal not exercised: links unavailable here)') + ' and unsupported addresses.')
