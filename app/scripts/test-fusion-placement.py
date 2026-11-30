"""Check arrangement coordinates independently of Fusion's API/runtime."""
import importlib.util
import itertools
import math
from pathlib import Path
import sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('placement', Path(__file__).resolve().parents[1] / 'fusion/BeanCAM/placement.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
for axes in itertools.permutations(range(3)):
    a, b, c = axes
    sign = 1 if (a, b) in [(0, 1), (1, 2), (2, 0)] else -1
    mn = [-80, 15, -5]
    mx = mn.copy()
    mx[a] += 60
    mx[b] += 30
    mx[c] += 3
    triangles = [[0, 0, 60, 0, 0, 30]]  # triangle minimum differs from box at 45 degrees
    geometry = dict(axes=axes, sign=sign, min=mn, max=mx, w=60, h=30, t=3, triangles=triangles)
    for angle in [0, 15, 45, 90, 180, 270, 345]:
        p = dict(x=22, y=41, rot=angle)
        m = module.placement_matrix(p, geometry)
        transformed = []
        for x, y in [(0, 0), (60, 0), (0, 30)]:
            for z in [0, 3]:
                original = mn.copy()
                original[a] += x
                original[b] += y
                original[c] += z
                transformed.append([sum(m[row*4+i]*original[i]/10 for i in range(3)) + m[row*4+3] for row in range(3)])
        assert math.isclose(min(v[0] for v in transformed), 2.2, abs_tol=1e-8)
        assert math.isclose(min(v[1] for v in transformed), 4.1, abs_tol=1e-8)
        assert math.isclose(min(v[2] for v in transformed), 0, abs_tol=1e-8)
        assert math.isclose(max(v[2] for v in transformed), .3, abs_tol=1e-8)
        det = m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8])
        assert math.isclose(det, 1, abs_tol=1e-8), 'Rotation must not mirror the part'
        # STEP imports may carry both rotation and translation. Generate native
        # coordinates independently by undoing that known import transform.
        for angle2 in (0,37,90):
            c2,s2=math.cos(math.radians(angle2)),math.sin(math.radians(angle2))
            imported=[c2,-s2,0,12,s2,c2,0,-8,0,0,1,19,0,0,0,1]
            combined=module.compose_placement(m,imported)
            for world in ([v/10 for v in mn],[v/10 for v in mx]):
                dx,dy,dz=world[0]-12,world[1]+8,world[2]-19
                native=[c2*dx+s2*dy,-s2*dx+c2*dy,dz]
                actual=[sum(combined[r*4+i]*native[i] for i in range(3))+combined[r*4+3] for r in range(3)]
                expected=[sum(m[r*4+i]*world[i] for i in range(3))+m[r*4+3] for r in range(3)]
                assert all(math.isclose(x,y,abs_tol=1e-8) for x,y in zip(actual,expected))
        lower,upper=module.placed_bounds(p,geometry)
        assert all(math.isclose(v,min(q[i] for q in transformed),abs_tol=1e-8) for i,v in enumerate(lower))
        assert all(math.isclose(v,max(q[i] for q in transformed),abs_tol=1e-8) for i,v in enumerate(upper))
        module.validate_bounds(lower,upper,lower,upper,'Valid')
        shifted=[lower[0],lower[1],lower[2]-1]
        try: module.validate_bounds(shifted,upper,lower,upper,'Low part')
        except RuntimeError: pass
        else: raise AssertionError('Part below sheet accepted')
print('PASS: Fusion placement math, 42 axis/rotation combinations; cm conversion, triangle bounds, no reflection.')
print('PASS: 126 imported rotation/translation compositions and actual placement bounds; reject low parts.')

# Exercise the runner's real import helper without requiring the Fusion runtime.
import ast
from types import SimpleNamespace as S
source=Path(__file__).resolve().parents[1]/'fusion/BeanCAM/BeanCAM.py'
function=next(n for n in ast.parse(source.read_text()).body if isinstance(n,ast.FunctionDef) and n.name=='import_plate')
class Matrix:
    def __init__(self): self.values=[1,0,0,12,0,1,0,-8,0,0,1,19,0,0,0,1]
    def asArray(self): return list(self.values)
    def setWithArray(self,values): self.values=list(values)
class Occurrences:
    def __init__(self): self.items=[]
    @property
    def count(self): return len(self.items)
    def item(self,index): return self.items[index]
    def addExistingComponent(self,component,transform):
        occ=S(component=component,transform2=transform,childOccurrences=S(count=0),bRepBodies=S(count=1))
        self.items.append(occ)
        return occ
class Importer:
    def __init__(self): self.calls=[]
    def createSTEPImportOptions(self,path): return path
    def importToTarget(self,path,root):
        self.calls.append(path)
        root.occurrences.addExistingComponent(object(),Matrix())
        return True
importer=Importer()
scope={'APP':S(importManager=importer),'adsk':S(core=S(Matrix3D=S(create=Matrix)))}
exec(compile(ast.Module(body=[function],type_ignores=[]),str(source),'exec'),scope)
load=scope['import_plate']
root=S(occurrences=Occurrences());cache={}
first=load(root,'a.step','a',cache)
original=first.transform2.asArray()
# Moving the first placement must not alter the transform used for later copies.
first.transform2.setWithArray([0]*16)
second=load(root,'a.step','a',cache)
assert first is not second and first.component is second.component
assert second.transform2.asArray()==original
second.transform2.setWithArray([2]*16)
third=load(root,'a.step','a',cache)
assert third.transform2.asArray()==original
other=load(root,'b.step','b',cache)
assert other.component is not first.component
assert importer.calls==['a.step','b.step'] and root.occurrences.count==4
next_sheet=S(occurrences=Occurrences())
new=load(next_sheet,'a.step','a',{})
assert new.component is not first.component and importer.calls==['a.step','b.step','a.step']
class FailedImporter(Importer):
    def importToTarget(self,path,root): return False
scope['APP']=S(importManager=FailedImporter())
try: load(S(occurrences=Occurrences()),'bad.step','bad',{})
except RuntimeError: pass
else: raise AssertionError('Failed STEP import accepted')
print('PASS: unique STEP imports per sheet, distinct occurrences, original transforms after placement, sheet isolation and failed import rejection.')

# Execute the actual import/placement loops with Fusion's observed direct-design
# behavior: moving a sole occurrence can bake its move into shared geometry.
tree=ast.parse(source.read_text())
generate=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='generate_attempt')
sheet=next(n for n in ast.walk(generate) if isinstance(n,ast.For) and isinstance(n.target,ast.Tuple) and any(isinstance(t,ast.Name) and t.id=='sheet_index' for t in n.target.elts))
start=next(i for i,n in enumerate(sheet.body) if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='imported' for t in n.targets))
end=next(i for i,n in enumerate(sheet.body) if isinstance(n,ast.Expr) and isinstance(n.value,ast.Call) and any(isinstance(a,ast.Constant) and a.value=='Creating stock and work origin' for a in n.value.args))
class NativeOccurrence:
    def __init__(self,root):
        self.root=root;self.component=root.component;self.moved=False
        self.bRepBodies=S(item=lambda i:S(preciseBoundingBox=S(minPoint=S(x=0,y=0,z=0),maxPoint=S(x=1,y=1,z=1))))
        self._transform=Matrix()
    @property
    def transform2(self):return self._transform
    @transform2.setter
    def transform2(self,value):
        self._transform=value;self.moved=True
        if len(self.root.instances)==1:self.component.baked=True
root=S(component=S(baked=False),instances=[])
def native_import(root,path,part,cache):
    occ=NativeOccurrence(root);root.instances.append(occ);return occ
def native_bounds(*args):
    assert not root.component.baked,'A sole-instance move corrupted shared geometry before copies existed'
placements=[dict(part='a',rot=r) for r in (0,180,90)]
scope.update(root=root,placements=placements,paths={'a':'a.step'},snapshot={'parts':[dict(id='a',name='plate',geometry=dict(min=[0,0,0],max=[10,10,10]))]},import_plate=native_import,update=lambda *args:None,validate_bounds=native_bounds,placement_matrix=lambda *args:[0]*16,compose_placement=lambda *args:[0]*16,placed_bounds=lambda *args:([0]*3,[1]*3))
scope['adsk'].doEvents=lambda:None
exec(compile(ast.Module(body=sheet.body[start:end],type_ignores=[]),str(source),'exec'),scope)
assert len(root.instances)==3 and all(o.moved for o in root.instances)
print('PASS: actual sheet loops create all instances before moving any; direct-design shared-geometry bake regression.')
