"""Real recognizer/adapter control flow with SDK-shaped CAD and analytic regions.
This does not exercise Autodesk's CAD kernel or generate real toolpaths.
"""
import copy
import importlib
import math
from pathlib import Path
import runpy
from types import SimpleNamespace as S
base=runpy.run_path(str(Path(__file__).with_name('test-feature-adapter.py')))
adapter=base['adapter'];recognizer=importlib.import_module('adapter_test.pocket_recognition')
Collection,Face,Edge,Plane,Region,Kernel=(base[k] for k in ('Collection','Face','Edge','Plane','Region','Kernel'))
adsk=base['adsk'];adsk.cam.SideTypes=S(AlwaysInsideSideType=1)
class Circle:
    def __init__(self,d,z):self.radius=d/20;self.center=S(x=2,y=2,z=z)
class Arc(Circle):pass
class Cylinder:
    def __init__(self):self.axis=S(x=0,y=0,z=1)
adsk.core.Circle3D=S(cast=lambda v:v if type(v) is Circle else None)
adsk.core.Arc3D=S(cast=lambda v:v if isinstance(v,Arc) else None)
adsk.core.Cylinder=S(cast=lambda v:v if isinstance(v,Cylinder) else None)
def bounds(lo,hi):return S(minPoint=S(z=lo),maxPoint=S(z=hi))
def fixture(floors=(),cutouts=(),wall_top=.6):
    faces=[];serial=0
    def face(z,region,normal=1):
        nonlocal serial
        serial+=1;f=Face(serial,region);f.geometry.normal.z=normal;f.isParamReversed=False;f.boundingBox=bounds(z,z);faces.append(f);return f
    def loop(parent,region,outer,circle=None,split=False):
        nonlocal serial
        edges=[]
        for _ in range((2 if split else 1) if circle else 4):
            serial+=1;e=Edge(serial,parent);wall=S(geometry=Cylinder() if circle else Plane(),boundingBox=bounds(parent.boundingBox.minPoint.z,wall_top))
            if not circle:wall.geometry.normal.z=0
            faces.append(wall);e.faces=Collection([parent,wall]);e.geometry=(Arc(circle,region.boundingBox.minPoint.z) if split else Circle(circle,region.boundingBox.minPoint.z)) if circle else S()
            e.length=2*math.pi*circle/20/(2 if split else 1) if circle else 1
            edges.append(e)
        return S(edges=Collection(edges),region=region,isOuter=outer)
    bottom=face(0,Region(100,100,0,0),-1);loops=[S(isOuter=True)]
    for region,circle,split in cutouts:loops.append(loop(bottom,region,False,circle,split))
    bottom.loops=Collection(loops)
    for region in floors:
        f=face(region.boundingBox.minPoint.z,region);f.loops=Collection([loop(f,region,True)])
    return S(faces=Collection(faces))
blind=Region(30,12,3.5,.3);through=Region(30,5.6,2.8,0)
body=fixture([blind],[(through,None,False),(Region(7.5,7.5,3.75,0),7.5,True),(Region(8,8,4,0),8,False)])
features=recognizer.recognize_pockets([body],{'t':6},Kernel())
assert len(features)==3 and [f['depth'] for f in features]==[3,6,6]
assert sum(f['through'] for f in features)==2
assert len(recognizer.recognize_pockets([body,body],{'t':6},Kernel()))==6
assert not recognizer.recognize_pockets([fixture()],{'t':6},Kernel())
island=fixture([blind]);island.faces.values[1].loops.values.append(S(isOuter=False))
sloped=fixture([blind]);sloped.faces.values[1].geometry.normal.z=.5
reversed_floor=fixture([blind]);reversed_floor.faces.values[1].isParamReversed=True
for bad in (fixture([blind],wall_top=.5),fixture([blind],wall_top=.3),island,sloped,reversed_floor):
    try:recognizer.recognize_pockets([bad],{'t':6},Kernel())
    except adapter.GeometryReview:pass
    else:raise AssertionError('Unsupported pocket geometry accepted')
Selection,Value,Params=(base[k] for k in ('Selection','Value','Params'))
init=Selection.__init__
def selection_init(self,geometry):init(self,geometry);self.sideType=0;self.isOpen=False
Selection.__init__=selection_init
apply=Value.applyCurveSelections
def apply_selections(self,chains):
    for selection in chains.values:selection.value=selection.inputGeometry
    apply(self,chains)
Value.applyCurveSelections=apply_selections
lookup=Params.itemByName
def parameter(self,name):
    if name in ('topHeight_mode','topHeight_offset','bottomHeight_mode','bottomHeight_offset'):
        if not hasattr(self,'heights'):self.heights={}
        return self.heights.setdefault(name,S(expression='inherited'))
    return lookup(self,name)
Params.itemByName=parameter
profile=copy.deepcopy(base['profile']);profile.update(geometrySelection='plate-brep-v1',boreMaxDiameter=7.5)
profile['operations']=[o for o in profile['operations'] if o['stage']!='internal-contours']
frozen=copy.deepcopy(profile);cam=S(operations=[])
expanded,records,skipped=adapter.expand_recipe(None,cam,'unused',b'',profile,{'t':6},models=[body])
assert len(expanded['operations'])==8 and not skipped
assert [r['fit']['depth'] for r in records[1:4]]==[3,6,6]
assert [r['geometryDigest'] for r in records[1:4]]==[r['geometryDigest'] for r in records[4:7]]
assert sorted(o['tool']['number'] for o in expanded['operations'] if o['stage']=='pocket-roughing')==[2,3,3]
for op in cam.operations:
    if op.spec['stage'] in ('pocket-roughing','pocket-finishing'):
        assert op.parameters.heights['bottomHeight_mode'].expression=="'from stock top'"
        assert op.parameters.heights['bottomHeight_offset'].expression in ('-3.0 mm','-6.0 mm')
assert cam.operations[4].value.chains.item(0).sideType==1
assert profile==frozen
no_finish=copy.deepcopy(profile);no_finish['operations']=[o for o in no_finish['operations'] if o['stage']!='pocket-finishing']
for op in no_finish['operations']:
    if op['stage']=='pocket-roughing':op['overrides']['stockToLeave']=0
cam=S(operations=[]);off,_,_=adapter.expand_recipe(None,cam,'unused',b'',no_finish,{'t':6},models=[body])
assert not any(o['stage']=='pocket-finishing' for o in off['operations'])
pc=copy.deepcopy(profile)
for op in pc['operations']:
    candidate=base['candidate'](1,4);op.update(candidate,candidates=[candidate])
cam=S(operations=[]);plastic,_,_=adapter.expand_recipe(None,cam,'unused',b'',pc,{'t':6},models=[body])
assert all(op['tool']['diameter']==4 for op in plastic['operations'])
try:recognizer.set_pocket_depth(S(parameters=S(itemByName=lambda name:None)),3)
except adapter.GeometryReview:pass
else:raise AssertionError('Source without depth controls accepted')
print('PASS: automatic blind/through/circular pockets, Bore cutoff, split arcs, repeated parts, geometry review, 6/5 and polycarbonate tools, matching finish boundaries, exact depths and finishing off. Real Fusion remains untested.')
