import importlib.util
from pathlib import Path
file=Path(__file__).resolve().parents[1]/'fusion/BeanCAM/output.py'
spec=importlib.util.spec_from_file_location('output',file);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
entries=[dict(id='out',stage='outside-contours',tool=3),dict(id='rough6',stage='pocket-roughing',tool=3),dict(id='bore',stage='bores',tool=1),dict(id='rough5',stage='pocket-roughing',tool=2),dict(id='finish',stage='pocket-finishing',tool=3)]
run=module.group_outputs(2,entries,True)
assert [g['stage'] for g in run['groups']]==['bores','pocket-roughing','pocket-roughing','pocket-finishing','outside-contours']
assert [g['tool'] for g in run['groups']]==[1,2,3,3,3]
assert run['groups'][0]['file']=='sheet-2-01-bores-t1.nc'
assert run['groups'][0]['installScrewsAfter'] is True
assert all(not g['installScrewsAfter'] for g in run['groups'][1:])
pc=module.group_outputs(1,[dict(id=str(i),stage=stage,tool=1) for i,stage in enumerate(module.STAGES)],True)
assert len(pc['groups'])==5  # Same cutter does not merge different operations.
print('PASS: split filenames, operation/tool groups, same-tool separate stages, bore-first/outside-last and screw stop.')
