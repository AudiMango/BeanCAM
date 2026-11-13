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
holes=module.screw_holes([dict(model=1,x=10.123456,y=5,diameter=4.2),dict(model=0,x=1,y=2,diameter=5.1)],[dict(id='a'),dict(id='b')])
assert module.screw_holes([dict(model=0,x=1,y=2,diameter=5.1,counterbored=True)],[dict(id='a')])[0]['counterbored'] is True
assert holes==[dict(placement='b',x=10.1235,y=5,diameter=4.2),dict(placement='a',x=1,y=2,diameter=5.1)]
try:module.screw_holes([dict(model=2,x=0,y=0,diameter=5)],[dict(id='a')])
except RuntimeError:pass
else:raise AssertionError('Hole without a placed part accepted')
print('PASS: screw-candidate holes keep work-mm centres, diameters and placed part ids.')
print('PASS: split filenames, operation/tool groups, same-tool separate stages, bore-first/outside-last and screw stop.')
# Workholding 'none': the runner calls group_outputs with screws off.
plain=module.group_outputs(2,entries,False)
assert [(g['stage'],g['tool'],g['file']) for g in plain['groups']]==[(g['stage'],g['tool'],g['file']) for g in run['groups']]
assert not any(g['installScrewsAfter'] for g in plain['groups'])
assert plain['instructions']==['Run the numbered operation/tool files in sequence.']
no_bores=[e for e in entries if e['stage']!='bores']
assert [g['stage'] for g in module.group_outputs(2,no_bores,False)['groups']]==['pocket-roughing','pocket-roughing','pocket-finishing','outside-contours']
try:module.group_outputs(2,no_bores,True)
except ValueError:pass
else:raise AssertionError('Screw workholding without bores accepted')
print('PASS: without screw workholding there is no screw stop, generic instructions and a sheet may have no bore file; screw workholding still requires bores.')
