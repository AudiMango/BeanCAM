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

    # The plate strategy must not turn a 4 mm protective stepdown into a full-depth cut.
    adaptive_base=ROOT/'scripts/fixtures/profile-adaptive.f3dhsm-template'  # hand-written synthetic fixture
    adaptive_original=adaptive_base.read_bytes()
    adaptive_ops=ET.fromstring(adaptive_original).findall(q('template'))
    adaptive_index=next(i for i,op in enumerate(adaptive_ops) if op.get('strategy')=='adaptive2d')
    source_params={p.get('name'):p.get('expression') for p in adaptive_ops[adaptive_index].findall(q('parameter'))}
    def patched(spec,recipe=True):
        file.write_bytes(adaptive_original)
        module.patch_template(file,{'recipe':{'version':1} if recipe else None,'operations':[spec]})
        result=ET.parse(file).getroot().find(q('template'))
        return {p.get('name'):p.get('expression') for p in result.findall(q('parameter'))}
    for diameter in (4,5,6):
        rough={**operation,'source':adaptive_index,'strategy':'adaptive2d','stage':'pocket-roughing',
               'tool':{**tool,'diameter':diameter},'overrides':{}}
        result=patched(rough)
        assert result['doMultipleDepths']==('true' if diameter==4 else 'false')
        assert result['maximumStepdown']=='0.6 mm'
        assert result['helicalRampDiameter']==(source_params['helicalRampDiameter'] if diameter==4 else 'tool_diameter * 0.8')
        if diameter in (5,6):
            center_diameter=diameter*float(result['helicalRampDiameter'].split('*')[1])
            assert center_diameter<diameter,'entry must overlap the cutter center, not leave a core'
            assert abs(center_diameter+diameter-1.8*diameter)<1e-9
        assert result['rampType']=="'helix'"
        assert result['retractHeight_offset']==source_params['retractHeight_offset']
        for name in ('minimumRampDiameter','rampAngle','rampTaperAngle'):
            assert result[name]==source_params[name],name
        # Explicit per-operation/material depth limits still enable depth passes on a large tool.
        limited=patched({**rough,'overrides':{'maximumStepdown':.8}})
        assert limited['doMultipleDepths']=='true' and limited['maximumStepdown']=='0.8 mm'
        assert patched(rough,recipe=False)['doMultipleDepths']=='true'
    # 0.9.0: any cutter of 5 mm and larger clears at full depth; smaller ones keep depth passes.
    for diameter,full in ((3.175,False),(4.98,False),(4.995,True),(5.5,True),(6.35,True),(8,True),(12.7,True)):
        rough={**operation,'source':adaptive_index,'strategy':'adaptive2d','stage':'pocket-roughing',
               'tool':{**tool,'diameter':diameter},'overrides':{}}
        result=patched(rough)
        assert result['tool_diameter']==module.fmt(diameter)+' mm'
        assert result['doMultipleDepths']==('false' if full else 'true'),diameter
        assert result['helicalRampDiameter']==('tool_diameter * 0.8' if full else source_params['helicalRampDiameter']),diameter
        assert patched({**rough,'overrides':{'maximumStepdown':.8}})['doMultipleDepths']=='true'
        assert patched(rough,recipe=False)['doMultipleDepths']=='true'
    contour_index=max(i for i,op in enumerate(adaptive_ops) if op.get('strategy')=='contour2d')
    original_outside={p.get('name'):p.get('expression') for p in adaptive_ops[contour_index].findall(q('parameter'))}
    assert original_outside['maximumRampZStepdown']=='100 mm'
    for diameter,depth in ((4,.6),(5,1),(6,1.2)):
        spec={**operation,'source':contour_index,'stage':'outside-contours','tool':{**tool,'diameter':diameter},
              'profile':{**profile,'stepdown':depth},'overrides':{}}
        outside=patched(spec)
        assert outside['doMultipleDepths']=='true'
        # Contours run after screws are installed: retract above the heads and fully retract.
        for stage in ('outside-contours','pocket-finishing'):
            linked=patched({**spec,'stage':stage})
            assert linked['retractHeight_mode']=="'from stock top'"
            assert linked['retractHeight_offset']=='0.5 in'
            assert linked['retractionPolicy']=="'full'"
            assert linked['clearanceHeight_mode']==original_outside['clearanceHeight_mode']
        assert patched(spec,recipe=False)['retractHeight_offset']==original_outside['retractHeight_offset']
        assert 'retractionPolicy' not in patched(spec,recipe=False)
        assert outside['maximumStepdown']==module.fmt(depth)+' mm'
        assert outside['maximumRampZStepdown']=='Math.min((100 mm); '+module.fmt(depth)+' mm)'
        for name in ('doRamp','rampType','rampAngle','alwaysMakeContourRamp'):
            assert outside[name]==original_outside[name],name
        explicit=patched({**spec,'overrides':{'maximumStepdown':.5}})
        assert explicit['maximumStepdown']=='0.5 mm'
        assert explicit['maximumRampZStepdown']=='Math.min((100 mm); 0.5 mm)'
    # Keep tighter uploaded-template limits, including expressions and inch units.
    for expression in ('0.3 mm', '0.01 in', 'tool_diameter > 5 ? 0.2 mm : 0.3 mm'):
        source=ET.fromstring(adaptive_original)
        source_op=source.findall(q('template'))[contour_index]
        parameter=next(p for p in source_op.findall(q('parameter')) if p.get('name')=='maximumRampZStepdown')
        parameter.set('expression',expression)
        ET.ElementTree(source).write(file,encoding='utf-8',xml_declaration=True)
        module.patch_template(file,{'recipe':{'version':1},'operations':[spec]})
        result=ET.parse(file).getroot().find(q('template'))
        params={p.get('name'):p.get('expression') for p in result.findall(q('parameter'))}
        assert params['maximumRampZStepdown']=='Math.min(('+expression+'); 1.2 mm)'
    source_op.remove(parameter)
    ET.ElementTree(source).write(file,encoding='utf-8',xml_declaration=True)
    module.patch_template(file,{'recipe':{'version':1},'operations':[spec]})
    assert 'maximumRampZStepdown' not in {p.get('name') for p in ET.parse(file).getroot().find(q('template')).findall(q('parameter'))}
    assert base.read_bytes()==original
    assert adaptive_base.read_bytes()==adaptive_original
print('PASS: actual Fusion XML, inch-to-mm expressions, tool geometry/number/feed overrides, operation order, depth/allowance overrides, selection/workholding preservation, missing source rejection, original base retained.')
print('PASS: 4 mm Adaptive keeps protective depth passes; 5/6 mm uses full depth and 0.8x center-path helix with no central core; explicit depth limits, minimum entry, other stages and ordinary profiles remain intact.')
print('PASS: cutters of any size: 5 mm and larger (5.5, 6.35, 8, 12.7) clear at full depth, smaller ones (3.175) keep depth passes.')
