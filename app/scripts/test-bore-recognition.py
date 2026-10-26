"""Exercise the production recognizer with SDK-shaped cylindrical CAD fixtures."""
import importlib.util
import math
from pathlib import Path
import sys
from types import ModuleType,SimpleNamespace as S
sys.dont_write_bytecode=True
adsk=ModuleType('adsk');adsk.core=ModuleType('adsk.core');adsk.fusion=ModuleType('adsk.fusion')
sys.modules.update({'adsk':adsk,'adsk.core':adsk.core,'adsk.fusion':adsk.fusion})
adsk.core.Cylinder=S(cast=lambda g:g if getattr(g,'isCylinder',False) else None)
adsk.core.Point3D=S(create=lambda x,y,z:S(x=x,y=y,z=z))
adsk.fusion.PointContainment=S(PointOutsidePointContainment=0)
spec=importlib.util.spec_from_file_location('bore_recognition',Path(__file__).resolve().parents[1]/'fusion/BeanCAM/bore_recognition.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class Collection:
    def __init__(self,values):self.values=values;self.count=len(values)
    def item(self,i):return self.values[i]

def body(diameters,lo=0,hi=.6,coverage=1,inside=False,axis=(0,0,1),split=1):
    faces=[]
    for index,d in enumerate(diameters):
        for segment in range(split):
            faces.append(S(tempId=len(faces)+1,geometry=S(isCylinder=True,radius=d/20,origin=S(x=index*2,y=0,z=0),axis=S(x=axis[0],y=axis[1],z=axis[2])),boundingBox=S(minPoint=S(z=lo),maxPoint=S(z=hi)),area=2*math.pi*d/20*(hi-lo)*coverage/split))
    return S(faces=Collection(faces),boundingBox=S(minPoint=S(z=0),maxPoint=S(z=.6)),pointContainment=lambda p:1 if inside else 0)

stock={'t':6}
r=mod.recognize_bores([body([4.2,5,7.5,7.5002,10])],stock)
assert [round(x['diameter'],4) for x in r['holes']]==[4.2,5,7.5]
assert len(r['larger'])==2
assert len(mod.recognize_bores([body([5],split=2)],stock)['holes'])==1
assert len(mod.recognize_bores([body([5]),body([5])],stock)['holes'])==2
for unsupported in (body([5],coverage=.5),body([5],inside=True),body([5],axis=(1,0,0))):
    assert not mod.recognize_bores([unsupported],stock)['faces']
for d in (3,4):
    try:mod.recognize_bores([body([d])],stock)
    except RuntimeError:pass
    else:raise AssertionError('Undersized hole accepted')
for fixture in (body([5.004],lo=.2),body([5.105],lo=.3068,hi=.6),body([5],hi=.4)):
    result=mod.recognize_bores([fixture],stock)
    assert result['holes'][0]['depth']==6
try:mod.recognize_bores([body([5])],{'t':6.35})
except RuntimeError:pass
else:raise AssertionError('Body/stock mismatch accepted')

def operation(tool_diameter=.4,flute=1.2):
    parameters={'holeMode':S(expression="'hole-faces'"),'selectSameDiameter':S(expression='true'),'circularFaces':S(value=S(value=[]))}
    parameters.update({n:S(expression='') for n in ('topHeight_mode','topHeight_offset','bottomHeight_mode','bottomHeight_offset')})
    toolparams={'tool_diameter':S(value=S(value=tool_diameter)),'tool_fluteLength':S(value=S(value=flute))}
    return S(parameters=S(itemByName=lambda n:parameters.get(n)),tool=S(parameters=S(itemByName=lambda n:toolparams.get(n)))),parameters

op,params=operation();selected=mod.assign_bores(op,[body([5,7.5,10])],stock)
assert len(params['circularFaces'].value.value)==2
assert params['selectSameDiameter'].expression=='false'
assert params['holeMode'].expression=="'selection-faces'"
assert params['bottomHeight_mode'].expression=="'from stock top'"
assert params['bottomHeight_offset'].expression=='-6 mm'
assert params['topHeight_offset'].expression=='0 mm'
for op,_ in (operation(.5),operation(flute=.4)):
    try:mod.assign_bores(op,[body([5])],stock)
    except RuntimeError:pass
    else:raise AssertionError('Wrong/short cutter accepted')
print('PASS: through Bore recognition, 7.5 mm inclusive cutoff, 4 mm cutter/reach checks, split cylinders, bosses/corners/tilted exclusion, small-hole rejection, explicit through-stock depth for shorter cylinders and explicit face assignment. No live Fusion kernel was exercised.')
