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
adsk=base['adsk'];adsk.cam.SideTypes=S(AlwaysInsideSideType=1,AlwaysOutsideSideType=2)
adsk.cam.LoopTypes=S(OnlyOutsideLoops=1)
sketch_roots=[]
adapter.pocket_sketch=lambda edges,name,root:sketch_roots.append(root) or S(name=name,edges=edges)
class Circle:
    def __init__(self,d,z):self.radius=d/20;self.center=S(x=2,y=2,z=z)
class Arc(Circle):pass
class Cylinder:
    def __init__(self):self.axis=S(x=0,y=0,z=1)
adsk.core.Circle3D=S(cast=lambda v:v if type(v) is Circle else None)
adsk.core.Arc3D=S(cast=lambda v:v if isinstance(v,Arc) else None)
adsk.core.Cylinder=S(cast=lambda v:v if isinstance(v,Cylinder) else None)
class Cone:
    def __init__(self):self.axis=S(x=0,y=0,z=1)
adsk.core.Cone=S(cast=lambda v:v if isinstance(v,Cone) else None)
adsk.core.Point3D=S(create=lambda x,y,z:S(x=x,y=y,z=z))
adsk.fusion.PointContainment=S(PointOutsidePointContainment=0)
def selection_edge(path,identity):
    return S(assemblyContext=S(fullPathName=path),body=S(name='Body1'),tempId=identity)
source=[selection_edge('Part:1',141),selection_edge('Part:1',142)]
assert adapter.same_edge_selection(source,[selection_edge('CAM:1+Unsaved:1+Part:1',i) for i in (141,142)])
assert not adapter.same_edge_selection(source,[selection_edge('CAM:1+Part:2',i) for i in (141,142)])
assert not adapter.same_edge_selection(source,[selection_edge('Part:1',141)])
assert not adapter.same_edge_selection(source,[selection_edge('Part:1',i) for i in (141,142,143)])
# The opposite offset sign may fail even when the desired side is valid.
adsk.fusion.OffsetCornerTypes=S(CircularOffsetCornerType=1)
shifted=S(marker='shifted')
def signed_offset(normal,distance,corner):
    if distance<0:raise RuntimeError('offset compute failed')
    return shifted
wire=S(offsetPlanarWire=signed_offset)
original_wire=S(wires=Collection([wire]))
NativeKernel=base['NativeFusionKernel']
native_kernel=NativeKernel.__new__(NativeKernel)
native_kernel.normal=None;native_kernel.check_plane=lambda region:None
native_kernel.wire_body=lambda loop:original_wire
native_kernel.manager=S(createFaceFromPlanarWires=lambda wires:S(area=10 if wires[0] is original_wire else 20))
offset_region=S(faces=Collection([S(loops=Collection([S(isOuter=True)]))]))
assert native_kernel.offset(offset_region,1).area==20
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
            serial+=1;e=Edge(serial,parent);wall=S(geometry=Cylinder() if circle else Plane(),boundingBox=bounds(parent.boundingBox.minPoint.z,wall_top),tempId=1000+serial,assemblyContext=parent.assemblyContext,body=parent.body)
            if not circle:wall.geometry.normal.z=0
            faces.append(wall);e.faces=Collection([parent,wall]);e.geometry=(Arc(circle,region.boundingBox.minPoint.z) if split else Circle(circle,region.boundingBox.minPoint.z)) if circle else S()
            e.length=2*math.pi*circle/20/(2 if split else 1) if circle else 1
            edges.append(e)
        return S(edges=Collection(edges),region=region,isOuter=outer)
    bottom=face(0,Region(100,100,0,0),-1)
    outer=loop(bottom,Region(100,100,0,0),True)
    del faces[1:]  # Keep wall adjacency without changing fixture face indexes.
    loops=[outer]
    for region,circle,split in cutouts:loops.append(loop(bottom,region,False,circle,split))
    bottom.loops=Collection(loops)
    for region in floors:
        f=face(region.boundingBox.minPoint.z,region);f.loops=Collection([loop(f,region,True)])
    return S(faces=Collection(faces))
blind=Region(30,12,3.5,.3);through=Region(30,6.45,3.225,0)
body=fixture([blind],[(through,None,False),(Region(7.5,7.5,3.75,0),7.5,True),(Region(8,8,4,0),8,False)])
features=recognizer.recognize_pockets([body],{'t':6},Kernel())
assert len(features)==3 and [f['depth'] for f in features]==[3,6,6]
assert sum(f['through'] for f in features)==2
assert len(recognizer.recognize_pockets([body,body],{'t':6},Kernel()))==6
assert not recognizer.recognize_pockets([fixture()],{'t':6},Kernel())
outside=recognizer.recognize_outside([fixture()],{'t':6},Kernel())
assert len(outside)==1 and outside[0]['outside'] and outside[0]['depth']==6
# The cutting side is explicit, never inferred from the stored edge direction.
assert outside[0]['selection'][0]=='contour-sketch'
assert outside[0]['props']=={'sideType':2,'loopType':1}
# Underside conical opening is attached to a complete through Bore throat.
transition_body=fixture()
throat=S(geometry=Cylinder(),boundingBox=bounds(.3,.6))
throat.geometry.radius=.25;throat.geometry.origin=S(x=2,y=2)
cone=S(tempId=100,geometry=Cone(),boundingBox=bounds(0,.3))
def ring(d,z,adjacent):
    edge=S(geometry=Circle(d,z),length=math.pi*d/10,faces=Collection(adjacent),
           assemblyContext=None,body=S(name='plate'),tempId=int(d*100))
    return S(edges=Collection([edge]),isOuter=False)
lower=ring(10,0,[cone]);upper=ring(5,.3,[cone,throat]);cone.loops=Collection([lower,upper])
transition_body.faces.values[0].loops.values.append(lower)
transition_body.faces.values.extend([cone,throat])
transition_body.pointContainment=lambda point:0
assert recognizer.bore_transition(cone,transition_body,.6,7.5)
assert not recognizer.recognize_pockets([transition_body],{'t':6},Kernel())
throat.boundingBox=bounds(.3,.5)
assert not recognizer.bore_transition(cone,transition_body,.6,7.5)
try:recognizer.recognize_pockets([transition_body],{'t':6},Kernel())
except adapter.GeometryReview:pass
else:raise AssertionError('Cone with blind throat accepted')
island=fixture([blind]);island.faces.values[1].loops.values.append(S(isOuter=False,edges=Collection([S(faces=Collection([S(geometry=Cylinder(),boundingBox=bounds(.3,.6))]))])))
sloped=fixture([blind]);sloped.faces.values[1].geometry.normal.z=.5
reversed_floor=fixture([blind]);reversed_floor.faces.values[1].isParamReversed=True
for bad in (fixture([blind],wall_top=.5),fixture([blind],wall_top=.3),island,sloped,reversed_floor):
    try:recognizer.recognize_pockets([bad],{'t':6},Kernel())
    except adapter.GeometryReview:pass
    else:raise AssertionError('Unsupported pocket geometry accepted')

def stepped_fixture(diameters,levels):
    """Concentric authored shoulders, listed from top opening to bottom throat."""
    body=fixture();bottom=body.faces.item(0);walls=[];floors=[]
    for i,(diameter,lo,hi) in enumerate(zip(diameters,levels,[.6]+levels[:-1])):
        walls.append(S(geometry=Cylinder(),boundingBox=bounds(lo,hi),tempId=200+i,
                       assemblyContext=None,body=S(name='plate')))
    for i,z in enumerate(levels[:-1]):
        region=Region(diameters[i],diameters[i],diameters[i]/2,z)
        f=Face(300+i,region);f.isParamReversed=False;f.boundingBox=bounds(z,z)
        outer=ring(diameters[i],z,[f,walls[i]]);outer.isOuter=True;outer.region=region
        inner=ring(diameters[i+1],z,[f,walls[i+1]]);inner.region=Region(diameters[i+1],diameters[i+1],diameters[i+1]/2,z)
        f.loops=Collection([outer,inner]);floors.append(f)
    lower=ring(diameters[-1],0,[bottom,walls[-1]]);lower.region=Region(diameters[-1],diameters[-1],diameters[-1]/2,0)
    bottom.loops.values.append(lower)
    # Deliberately unsorted: recognition must establish access from above first.
    body.faces.values.extend([*reversed(floors),*walls])
    return body,floors,walls

for dimensions in ([10,5.105],[31.75,28.575],[32,24,12],[7,5.105]):
    levels=[.3,0] if len(dimensions)==2 else [.4,.2,0]
    stepped,floors,walls=stepped_fixture(dimensions,levels)
    found=recognizer.recognize_pockets([stepped],{'t':6},Kernel())
    assert len(found)==len(dimensions)-(1 if dimensions[-1]<=7.5 else 0)
    assert found[0]['boundaryOnly'] and math.isclose(found[0]['depth'],6-levels[0]*10)
    assert math.isclose(Kernel().area(found[0]['region']),math.pi*(dimensions[0]/2)**2)
    for stage in ('pocket-roughing','pocket-finishing'):
        selected=recognizer.stage_feature(found[0],stage)
        assert selected['selection'][0]==('pocket-sketch' if stage=='pocket-roughing' else 'contour-sketch')
    # An island, discontinuous lower wall, or a missing enclosing wall stays rejected.
    for wall,new_bounds in ((walls[-1],bounds(0,.5)),(walls[0],bounds(levels[0],.5))):
        original=wall.boundingBox;wall.boundingBox=new_bounds
        try:recognizer.recognize_pockets([stepped],{'t':6},Kernel())
        except adapter.GeometryReview:pass
        else:raise AssertionError('Unverified stepped opening accepted')
        wall.boundingBox=original
print('PASS: #10 counterbore, narrow bearing shoulder, nested levels, small upper diameter, full opening fit and exact depths; islands and disconnected walls remain rejected.')
Selection,Value,Params=(base[k] for k in ('Selection','Value','Params'))
init=Selection.__init__
def selection_init(self,geometry):init(self,geometry);self.sideType=0;self.loopType=0;self.isOpen=False
Selection.__init__=selection_init
apply=Value.applyCurveSelections
def apply_selections(self,chains):
    for selection in chains.values:selection.value=selection.inputGeometry
    apply(self,chains)
Value.applyCurveSelections=apply_selections
lookup=Params.itemByName
def parameter(self,name):
    if name in ('rampType','minimumRampDiameter','rampTaperAngle'):
        return S(value=S(value={'rampType':'helix','minimumRampDiameter':self.diameter*.5/10,'rampTaperAngle':0}[name]))
    if name in ('useStockContours','topHeight_mode','topHeight_offset','bottomHeight_mode','bottomHeight_offset'):
        if not hasattr(self,'heights'):self.heights={}
        return self.heights.setdefault(name,S(expression='inherited'))
    return lookup(self,name)
Params.itemByName=parameter
profile=copy.deepcopy(base['profile']);profile.update(geometrySelection='plate-brep-v1',boreMaxDiameter=7.5)
profile['operations']=[o for o in profile['operations'] if o['stage']!='internal-contours']
for operation in profile['operations']:
    if operation['stage'] in ('pocket-roughing','pocket-finishing'):
        operation['candidates'].append(base['candidate'](1,4))
frozen=copy.deepcopy(profile);cam=S(operations=[])
for outer,inner,expected_tool in ((10,5.105,6),(31.75,28.575,6),(7,5.105,4),(9.525,5.105,5)):
    stepped,_,_=stepped_fixture([outer,inner],[.3,0])
    native=S(operations=[])
    def generate(operation):
        valid=not (outer==9.525 and operation.spec['tool']['diameter']==6)
        operation.hasToolpath=valid;operation.isToolpathValid=valid;operation.hasError=False
        operation.warning='' if valid else 'Generated toolpath is empty.\n';operation.error=''
    recipe,evidence,_=adapter.expand_recipe(None,native,'unused',b'',profile,{'t':6},models=[stepped],generate_pocket=generate)
    rough=[o for o in recipe['operations'] if o['stage']=='pocket-roughing']
    assert rough[0]['tool']['diameter']==expected_tool
    assert evidence[1]['fit']['depth']==3
    assert native.operations[1].parameters.heights['bottomHeight_offset'].expression=='-3.0 mm'
    assert native.operations[1].value.chains.item(0).sideType==1
    assert evidence[1]['fit']['nativeToolpath']=='counterbore-v1'
    assert evidence[1]['fit']['tests'][-1]['nativeToolpath']=='valid'
    if outer==9.525:
        assert evidence[1]['fit']['tests'][0]['reason']=='native-toolpath-empty'
        assert len([op for op in native.operations if op.spec['stage']=='pocket-roughing'])==1
def unknown_generation(operation):
    operation.hasToolpath=False;operation.isToolpathValid=False;operation.hasError=False
    operation.warning='Unknown geometry warning';operation.error=''
try:adapter.expand_recipe(None,S(operations=[]),'unused',b'',profile,{'t':6},models=[stepped],generate_pocket=unknown_generation)
except adapter.GeometryReview as error:assert 'needs review' in str(error)
else:raise AssertionError('Unknown native failures must not silently try another cutter')
sketch_roots.clear()
job_root=S(name='job document root')
expanded,records,skipped=adapter.expand_recipe(None,cam,'unused',b'',profile,{'t':6},models=[body],root=job_root)
assert len(expanded['operations'])==8 and not skipped
assert sketch_roots and all(r is job_root for r in sketch_roots),'boundary sketches belong to the job document, not the active one'
assert [r['fit']['depth'] for r in records[1:4]]==[3,6,6]
assert [r['geometryDigest'] for r in records[1:4]]==[r['geometryDigest'] for r in records[4:7]]
assert sorted(o['tool']['number'] for o in expanded['operations'] if o['stage']=='pocket-roughing')==[1,2,3]
assert any(t.get('reason')=='helical-entry-clearance' for r in records for t in r['fit'].get('tests',[]))
for op in cam.operations:
    if op.spec['stage'] in ('pocket-roughing','pocket-finishing'):
        assert op.parameters.heights['bottomHeight_mode'].expression=="'from stock top'"
        assert op.parameters.heights['bottomHeight_offset'].expression in ('-3.0 mm','-6.0 mm')
assert cam.operations[4].value.chains.item(0).sideType==1
for op in cam.operations:
    stage=op.spec['stage'];chain=op.value.chains.item(0)
    if stage=='outside-contours':
        assert chain.sideType==2 and chain.loopType==1,'outside contour must be explicitly outside'
    if stage=='pocket-finishing' and hasattr(chain.inputGeometry[0],'edges'):
        assert chain.sideType==1 and chain.loopType==1,'through-cutout finishing must be explicitly inside'
assert any(op.spec['stage']=='outside-contours' for op in cam.operations)
for op in cam.operations:
    if op.spec['stage']=='pocket-roughing' and hasattr(op.value.chains.item(0).inputGeometry[0],'edges'):
        assert op.value.chains.item(0).sideType==1
        assert op.parameters.heights['useStockContours'].expression=='false'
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
# A Fusion readback that loses the explicit side must stop the job.
flipped=apply_selections
def lose_side(self,chains):
    flipped(self,chains)
    for selection in chains.values:
        if getattr(selection,'sideType',0)==2:selection.sideType=0
Value.applyCurveSelections=lose_side
try:adapter.expand_recipe(None,S(operations=[]),'unused',b'',copy.deepcopy(profile),{'t':6},models=[body])
except adapter.GeometryReview as error:assert 'explicit outside machining side' in str(error),error
else:raise AssertionError('Outside contour without a retained outside side accepted')
Value.applyCurveSelections=apply_selections
print('PASS: explicit AlwaysOutside outside contours and AlwaysInside through-cutout finishing with readback; a lost side stops the job.')
print('PASS: automatic blind/through/circular pockets, Bore cutoff, split arcs, repeated parts, geometry review, 6/5 and polycarbonate tools, matching finish boundaries, exact depths and finishing off. Real Fusion remains untested.')
