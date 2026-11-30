"""Exercise the real adapter control flow with SDK-shaped selection objects.
Fusion's CAD kernel is not present here; fit geometry has an analytic oracle.
"""
import importlib
import math
import sys
import types
from pathlib import Path

root=Path(__file__).resolve().parents[1]/'fusion/BeanCAM'
package=types.ModuleType('adapter_test');package.__path__=[str(root)];sys.modules['adapter_test']=package
class Collection:
    def __init__(self,values=()):self.values=list(values)
    @property
    def count(self):return len(self.values)
    def item(self,i):return self.values[i]
    def clear(self):self.values=[]
    def create(self):
        selection=Selection([]);self.values.append(selection);return selection
    createNewPocketSelection=create
    createNewFaceContourSelection=create
    createNewChainSelection=create
    createNewSketchSelection=create
class Plane:
    def __init__(self):self.normal=types.SimpleNamespace(z=1)
class Region:
    def __init__(self,w,h,r,z=.3):
        self.w,self.h,self.r=w,h,r;self.boundingBox=types.SimpleNamespace(minPoint=types.SimpleNamespace(z=z))
class Face:
    def __init__(self,index,region):
        self.tempId=index;self.region=region;self.geometry=Plane();self.assemblyContext=types.SimpleNamespace(fullPathName='plate:1');self.body=types.SimpleNamespace(name='solid');self.loops=Collection()
class Edge:
    def __init__(self,index,face):
        self.tempId=index;self.assemblyContext=face.assemblyContext;self.body=face.body;self.faces=Collection([face])
class Loop:
    def __init__(self,edge,region):self.edges=Collection([edge]);self.region=region;self.isOuter=True
class Selection:
    def __init__(self,geometry):self.value=geometry;self.inputGeometry=geometry;self.hasError=False;self.error='';self.isReverted=False
class Value:
    def __init__(self,geometry):self.chains=Collection([Selection(geometry)]);self.applied=None
    def getCurveSelections(self):return self.chains
    def applyCurveSelections(self,chains):self.chains=chains;self.applied=chains.item(0).inputGeometry
class Params:
    def __init__(self,key,value):self.key=key;self.value=value
    def itemByName(self,key):return types.SimpleNamespace(value=self.value) if key==self.key else None
class Operation:
    def __init__(self,spec,geometry,cam):
        self.name='BeanCAM_'+spec['id'].replace('~','_');self.spec=spec;self.cam=cam;self.value=Value(geometry)
        self.parameters=Params('pockets' if spec['stage']=='pocket-roughing' else 'contours',self.value)
        self.parameters.diameter=spec['tool']['diameter']
    def deleteMe(self):self.cam.operations.remove(self);return True
adsk=types.ModuleType('adsk');adsk.core=types.ModuleType('adsk.core');adsk.fusion=types.ModuleType('adsk.fusion');adsk.cam=types.ModuleType('adsk.cam')
adsk.core.Plane=types.SimpleNamespace(cast=lambda obj:obj if isinstance(obj,Plane) else None)
adsk.fusion.BRepFace=types.SimpleNamespace(cast=lambda obj:obj if isinstance(obj,Face) else None)
adsk.fusion.BRepEdge=types.SimpleNamespace(cast=lambda obj:obj if isinstance(obj,Edge) else None)
for name,module in [('adsk',adsk),('adsk.core',adsk.core),('adsk.fusion',adsk.fusion),('adsk.cam',adsk.cam)]:sys.modules[name]=module
adapter=importlib.import_module('adapter_test.feature_adapter')
class Kernel:
    def __init__(self):self.manager=types.SimpleNamespace(copy=lambda face:face.region)
    def check_plane(self,region):
        if region.r<0:raise adapter.GeometryReview('nonplanar')
    def region_from_loop(self,loop):return loop.region
    def area(self,region):return region.w*region.h-(4-math.pi)*region.r*region.r
    def offset(self,region,distance):
        w,h=region.w+2*distance,region.h+2*distance
        return Region(w,h,max(0,region.r+distance)) if min(w,h)>0 else None
NativeFusionKernel=adapter.FusionKernel
adapter.FusionKernel=Kernel
large=Face(1,Region(30,12,3.5));small=Face(2,Region(30,5.6,2.8));outside=Face(3,Region(2,2,0,0));edge=Edge(7,outside);outside.loops=Collection([Loop(edge,outside.region)])
cam=types.SimpleNamespace(operations=[])
geometry={'bores':[],'pocket-roughing':[large,small,large],'pocket-finishing':[large,small],'internal-contours':[],'outside-contours':[outside]}
def create(setup,cam,folder,base_bytes,profile,spec):
    operation=Operation(spec,geometry[spec['stage']],cam);cam.operations.append(operation);return operation
adapter.create_from_source=create
def candidate(number,diameter):return {'tool':{'number':number,'diameter':diameter,'fluteLength':12},'profile':{}}
candidates=[candidate(3,6),candidate(2,5)]
stages=list(geometry)
profile={'recipe':{},'operations':[dict(id=stage,stage=stage,strategy='bore' if stage=='bores' else 'adaptive2d' if stage=='pocket-roughing' else 'contour2d',candidates=[candidate(1,4)] if stage=='bores' else candidates,**(candidate(1,4) if stage=='bores' else candidates[0]),overrides={'stockToLeave':.1 if stage=='pocket-roughing' else 0}) for stage in stages]}
expanded,records,skipped=adapter.expand_recipe(None,cam,'unused',b'',profile,{'t':6})
assert len(expanded['operations'])==6 and len(cam.operations)==6
assert [entry['tool']['number'] for entry in expanded['operations']]==[1,3,2,3,2,3]
assert skipped==[dict(parent='internal-contours',reason='no-selected-features')]
assert records[1]['fit']['depth']==3 and len(records[2]['fit']['tests'])==2
assert records[-1]['fit']['outside'] is True
assert all(op.value.applied is not None for op in cam.operations[1:])
assert all(len(op.value.applied)==1 for op in cam.operations[1:])
assert len(profile['operations'])==5  # frozen request unchanged
invalid=Face(9,Region(10,10,-1));op=Operation(profile['operations'][1],[invalid],cam)
try:adapter.extract_features(op,'pocket-roughing',Kernel())
except adapter.GeometryReview:pass
else:raise AssertionError('Nonplanar source must be flagged')
print('PASS: actual adapter expansion flow, mixed 6/5 features, duplicate face filtering, per-feature source selections, probe removal, stock-to-floor depth, outside contour selection, skipped empty stages and frozen-profile preservation. Fusion kernel remains unexecuted.')

# Native CAM: lengths are centimeters, angles are degrees (Fusion 2706.1.17).
class EntryParams:
    def __init__(self,values):self.values=values
    def itemByName(self,name):
        return types.SimpleNamespace(value=types.SimpleNamespace(value=self.values[name])) if name in self.values else None
entry_op=types.SimpleNamespace(name='test-adaptive',parameters=EntryParams(dict(rampType='helix',minimumRampDiameter=.2,rampTaperAngle=0)))
assert adapter.helical_entry(entry_op)==dict(minimumDiameter=2,taper=0)
entry_op.parameters=EntryParams(dict(rampType='helix',minimumRampDiameter=.2,rampTaperAngle=1))
native_entry=adapter.helical_entry(entry_op)
assert math.isclose(native_entry['taper'],math.pi/180)
# Reproduce the native 1-degree setting across the adapter and fit calculation.
# The former radians assumption demanded 25.78 mm instead of about 6.22 mm.
four=candidate(1,4)
picked,evidence=adapter.select_candidate([four],Region(20,6.45,3.225),Kernel(),
                                       depth=6.35,entries={1:native_entry})
assert picked is four
assert 6.22<evidence['tests'][-1]['entry']['sweptDiameter']<6.23
for values in [dict(rampType='plunge',minimumRampDiameter=.2,rampTaperAngle=0),dict(rampType='helix',minimumRampDiameter=0,rampTaperAngle=0),dict(rampType='helix'),dict(rampType='helix',minimumRampDiameter=.2,rampTaperAngle=90),dict(rampType='helix',minimumRampDiameter=.2,rampTaperAngle=-1),dict(rampType='helix',minimumRampDiameter=.2,rampTaperAngle=math.inf)]:
    entry_op.parameters=EntryParams(values)
    try:adapter.helical_entry(entry_op)
    except adapter.GeometryReview:pass
    else:raise AssertionError('Unknown or invalid entry cannot be accepted')
print('PASS: native CAM degree-to-radian conversion, 1-degree tapered entry on 6.35 mm stock, evaluated length units and fail-closed parameter checks.')

class AppliedParameter:
    def __init__(self,value):self.value=types.SimpleNamespace(value=value);self._expression=''
    @property
    def expression(self):return self._expression
    @expression.setter
    def expression(self,value):
        self._expression=value
        self.value.value=float(value.split()[0])/10
minimum=AppliedParameter(.2)
values={key:AppliedParameter(value) for key,value in dict(rampType='helix',rampTaperAngle=1).items()}
values['minimumRampDiameter']=minimum
entry_op.parameters=types.SimpleNamespace(itemByName=values.get)
retry_fit={'tests':[{'diameter':4,'entry':dict(minimumDiameter=1,taper=math.pi/180,fallback=adapter.ENTRY_FALLBACK)}]}
adapter.apply_entry_fit(entry_op,retry_fit)
assert minimum.expression=='1 mm' and minimum.value.value==.1
values['rampTaperAngle'].value.value=2
try:adapter.apply_entry_fit(entry_op,retry_fit)
except adapter.GeometryReview:pass
else:raise AssertionError('Selected native entry must match the geometry evidence')
print('PASS: verified fallback is applied to the actual CAM operation and native readback refuses mismatched taper.')

# 0.9.0 quarter-helix-v1: the smallest cutter of the stage with a quarter of its diameter, in mm.
taper=math.pi/180
def entry_fit(diameter,minimum,mode):return {'tests':[{'diameter':diameter,'entry':dict(minimumDiameter=minimum,taper=taper,fallback=mode)}]}
def reset_entry():values['rampTaperAngle'].value.value=1;minimum.expression='2 mm'
for stage_candidates,diameter,quarter,expression in (([candidate(3,8),candidate(2,6)],6,1.5,'1.5 mm'),
                                                    ([candidate(2,3.175),candidate(1,6.35)],3.175,0.79375,'0.79375 mm'),
                                                    ([candidate(1,6.35)],6.35,1.5875,'1.5875 mm'),
                                                    ([candidate(2,5),candidate(1,4)],4,1,'1 mm'),
                                                    (None,6.35,1.5875,'1.5875 mm')):
    reset_entry()
    adapter.apply_entry_fit(entry_op,entry_fit(diameter,quarter,adapter.QUARTER_HELIX_FALLBACK),stage_candidates)
    assert minimum.expression==expression and math.isclose(minimum.value.value,quarter/10),(diameter,minimum.expression)
# The old mode still means only: 4 mm with exactly 1 mm.
reset_entry();adapter.apply_entry_fit(entry_op,entry_fit(4,1,adapter.ENTRY_FALLBACK),[candidate(3,6),candidate(2,5),candidate(1,4)])
assert minimum.expression=='1 mm' and minimum.value.value==.1
for fit,stage_candidates in ((entry_fit(6,1,adapter.QUARTER_HELIX_FALLBACK),None),            # not a quarter of 6 mm
                             (entry_fit(6,1.5,adapter.ENTRY_FALLBACK),None),                 # old mode is 4 mm only
                             (entry_fit(4,.5,adapter.ENTRY_FALLBACK),None),
                             (entry_fit(6,1.5,adapter.ENTRY_FALLBACK),[candidate(3,6),candidate(1,4)]),
                             (entry_fit(4,1,adapter.ENTRY_FALLBACK),[candidate(3,6),candidate(2,5)]),  # no 4 mm candidate in the stage
                             (entry_fit(8,2,adapter.QUARTER_HELIX_FALLBACK),[candidate(3,8),candidate(2,6)]),  # not the smallest cutter
                             (entry_fit(6,1.5,adapter.QUARTER_HELIX_FALLBACK),[]),
                             (entry_fit(6,1.5,'half-helix-v1'),None)):
    reset_entry()
    try:adapter.apply_entry_fit(entry_op,fit,stage_candidates)
    except adapter.GeometryReview as error:assert str(error)=='Invalid selected pocket entry fallback',error
    else:raise AssertionError('Unauthorized entry fallback applied')
    assert minimum.expression=='2 mm','a rejected fallback must not touch the operation'
reset_entry();values['rampTaperAngle'].value.value=2
try:adapter.apply_entry_fit(entry_op,entry_fit(6,1.5,adapter.QUARTER_HELIX_FALLBACK),[candidate(2,6)])
except adapter.GeometryReview as error:assert str(error)=='Generated operation differs from verified pocket entry'
else:raise AssertionError('Selected native entry must match the geometry evidence')
print('PASS: quarter-helix-v1 writes the quarter-diameter helix in mm (1.5 mm, 1.5875 mm, 0.79375 mm, 1 mm) and reads it back; wrong cutter, wrong minimum, wrong mode and mismatched readback are refused.')

# Exercise the actual adapter's native-offset failure classification.
wire=types.SimpleNamespace()
def shifted(normal,distance,corner):
    if distance<0:raise RuntimeError('3 : offset compute failed')
    return types.SimpleNamespace(area=120)
wire.offsetPlanarWire=shifted
wire_body=types.SimpleNamespace(wires=Collection([wire]),area=100)
native=NativeFusionKernel.__new__(NativeFusionKernel)
native.normal=object();native.check_plane=lambda region:None;native.wire_body=lambda loop:wire_body
native.manager=types.SimpleNamespace(createFaceFromPlanarWires=lambda bodies:bodies[0])
adsk.fusion.OffsetCornerTypes=types.SimpleNamespace(CircularOffsetCornerType=0)
region=types.SimpleNamespace(faces=Collection([types.SimpleNamespace(loops=Collection([types.SimpleNamespace(isOuter=True)]))]))
try:native.offset(region,-4.5)
except adapter.OffsetFailure as error:assert 'offset compute failed' in str(error)
else:raise AssertionError('Native compute failure must remain distinct from an empty offset')

# Offset curves can exist even when Fusion cannot rebuild them as planar faces.
# This is cutter-dependent geometry, including disconnected center regions that
# touch again during restoration. Source-loop failures must still stop the job.
def shifted_faces(normal,distance,corner):
    return types.SimpleNamespace(area=80 if distance<0 else 120)
wire.offsetPlanarWire=shifted_faces
def face_builder(fail_at,returns_none=False):
    calls=0
    def build(bodies):
        nonlocal calls
        calls+=1
        if calls in fail_at:
            if returns_none:return None
            raise RuntimeError('3 : wires intersect or touch')
        return bodies[0]
    return build
for fail_at,returns_none in [({2},False),({2},True),({4},False),({4},True)]:
    native.manager.createFaceFromPlanarWires=face_builder(fail_at,returns_none)
    try:native.offset(region,-3)
    except adapter.OffsetFailure:pass
    else:raise AssertionError('Failed offset-face measurement/assembly cannot be a fit or an empty region')
# A failed opposite-direction probe must not discard a verified wanted direction.
native.manager.createFaceFromPlanarWires=face_builder({3})
assert native.offset(region,-3).area==80
native.manager.createFaceFromPlanarWires=face_builder({1})
try:native.offset(region,-3)
except RuntimeError as error:assert 'wires intersect or touch' in str(error)
else:raise AssertionError('Invalid original source loop must not become a cutter rejection')
split_region=types.SimpleNamespace(faces=Collection([region.faces.item(0),region.faces.item(0)]))
def touching_faces(bodies):
    if len(bodies)>1:raise RuntimeError('3 : wires intersect or touch')
    return bodies[0]
native.manager.createFaceFromPlanarWires=touching_faces
try:native.offset(split_region,3)
except adapter.OffsetFailure as error:assert 'wires intersect or touch' in str(error)
else:raise AssertionError('Touching restoration wires from two faces must reject only this cutter')
print('PASS: offset face reconstruction failures/null results reject the candidate; valid opposite-direction alternatives survive; original source failures remain fatal.')
