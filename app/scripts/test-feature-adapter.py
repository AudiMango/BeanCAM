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
