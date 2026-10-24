"""Check actual base XML conversions without pretending to generate toolpaths."""
import importlib.util
import pathlib
import tempfile
import xml.etree.ElementTree as ET

ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('profiles', ROOT/'fusion/BeanCAM/profiles.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
q=module.q
base=ROOT/'scripts/fixtures/profile-base.f3dhsm-template'
original=base.read_bytes()
tree=ET.fromstring(original)
ops=tree.findall(q('template'))
index=next(i for i,op in enumerate(ops) if op.get('strategy')=='contour2d')
tool=dict(id='tool',name='4 mm mill',number=2,diameter=4,flutes=1,fluteLength=12,overallLength=45,shaftDiameter=4,bodyLength=25.4,shoulderLength=22.225,gaugeLength=25.4)
profile=dict(id='profile',material='6061',rpm=20000,feed=540,plunge=125,ramp=300,stepdown=.6,stepover=1.25,coolant='disabled')
operation=dict(source=index,strategy='contour2d',tool=tool,profile=profile,overrides={'maximumStepdown':.5,'stockToLeave':0})
with tempfile.TemporaryDirectory() as folder:
    file=pathlib.Path(folder)/'job.f3dhsm-template';file.write_bytes(original)
    # Duplicated source operations are explicit, ordered operations, not all base operations.
    second={**operation,'tool':{**tool,'number':3},'profile':{**profile,'feed':800}}
    module.patch_template(file,{'operations':[operation,second]})
    result=ET.parse(file).getroot().findall(q('template'))
    assert len(result)==2
    for op,number,feed in zip(result,(2,3),(540,800)):
        params={p.get('name'):p.get('expression') for p in op.findall(q('parameter'))}
        assert params['tool_number']==str(number)
        assert params['tool_diameter']=='4 mm'
        assert params['tool_feedCutting']==str(feed)+' mm/min'
        assert params['tool_spindleSpeed']=='20000 rpm'
        assert params['maximumStepdown']=='0.5 mm'
        assert params['stockToLeave']=='0 mm'
        assert params['doMultipleDepths']=='true'
        assert params['useStockToLeave']=='true'
        assert op.find(q('tool')).get('unit')=='millimeters'
        assert op.find(q('tool')).find(q('body')).get('flute-length')=='12'
        assert op.find(q('tool')).find(q('nc')).get('number')==str(number)
        old={p.get('name'):p.get('expression') for p in ops[index].findall(q('parameter'))}
        for key in ('contours','bottomHeight_mode','topHeight_mode','group_tabs'):
            if key in old: assert params[key]==old[key], key
    file.write_bytes(original)
    try: module.patch_template(file,{'operations':[{**operation,'source':999}]})
    except ValueError: pass
    else: raise AssertionError('Missing operation must fail')
    assert base.read_bytes()==original
print('PASS: actual Fusion XML, inch-to-mm expressions, tool geometry/number/feed overrides, operation order, depth/allowance overrides, selection/workholding preservation, missing source rejection, original base retained.')
