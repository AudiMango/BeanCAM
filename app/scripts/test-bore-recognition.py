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
adsk.core.Plane=S(cast=lambda g:g if getattr(g,'isPlane',False) else None)
adsk.core.Point3D=S(create=lambda x,y,z:S(x=x,y=y,z=z))
adsk.fusion.PointContainment=S(PointOutsidePointContainment=0)
root=Path(__file__).resolve().parents[1]/'fusion/BeanCAM'
package=ModuleType('bore_test');package.__path__=[str(root)];sys.modules['bore_test']=package
spec=importlib.util.spec_from_file_location('bore_test.bore_recognition',root/'bore_recognition.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class Collection:
    def __init__(self,values):self.values=values;self.count=len(values)
    def item(self,i):return self.values[i]

def body(diameters,lo=0,hi=.6,coverage=1,inside=False,axis=(0,0,1),split=1):
    faces=[]
    for index,d in enumerate(diameters):
        for segment in range(split):
            faces.append(S(tempId=len(faces)+1,assemblyContext=None,body=S(name='plate'),geometry=S(isCylinder=True,radius=d/20,origin=S(x=index*2,y=0,z=0),axis=S(x=axis[0],y=axis[1],z=axis[2])),boundingBox=S(minPoint=S(z=lo),maxPoint=S(z=hi)),area=2*math.pi*d/20*(hi-lo)*coverage/split))
    return S(faces=Collection(faces),boundingBox=S(minPoint=S(z=0),maxPoint=S(z=.6)),pointContainment=lambda p:1 if inside else 0)

stock={'t':6}
# Tap-size .159 inch is still a Bore, without rounding it down to the 4 mm tool.
tap=mod.recognize_bores([body([.159*25.4])],stock)
assert len(tap['holes'])==1 and math.isclose(tap['holes'][0]['diameter'],4.0386)
r=mod.recognize_bores([body([4.2,5,7.5,7.5002,10])],stock)
assert [round(x['diameter'],4) for x in r['holes']]==[4.2,5,7.5]
assert len(r['larger'])==2
# Centres are reported in work mm with the source body, so the server can place screws.
assert [(x['x'],x['y'],x['model']) for x in r['holes']]==[(0,0,0),(20,0,0),(40,0,0)]
assert [x['model'] for x in mod.recognize_bores([body([5]),body([5])],stock)['holes']]==[0,1]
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
    assert not result['holes'][0].get('counterbored'), 'A shortened countersink throat alone is not a CNC counterbore'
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

op,params=operation(.5)
selected=mod.assign_bores(op,[body([5.5,7.5])],stock,(4,5))
assert len(selected['holes'])==2 and len(params['circularFaces'].value.value)==2
for size in (4.2,5):
    try:mod.assign_bores(op,[body([size])],stock,(4,5))
    except mod.BoreToolFitRejected:pass
    else:raise AssertionError('5 mm cannot bore a hole at or below its diameter')
op,_=operation(.4)
assert len(mod.assign_bores(op,[body([4.2,5.5])],stock,(4,5))['holes'])==2
print('PASS: single-tool polycarbonate may use 5 mm only above its diameter; 4 mm remains the verified fallback and historical jobs still require 4 mm.')

# Even a Bore-size upper counterbore must never be bored through the plate.
for outer_diameter in (7,10,31.75):
    stepped=body([5.105],hi=.3)
    upper=body([outer_diameter],lo=.3).faces.item(0);upper.tempId=2
    floor=S(geometry=S(isPlane=True,normal=S(z=1)),isParamReversed=False,
            boundingBox=S(minPoint=S(z=.3),maxPoint=S(z=.3)))
    floor.loops=Collection([S(isOuter=True,edges=Collection([S(faces=Collection([floor,upper]))])),
                            S(isOuter=False,edges=Collection([S(faces=Collection([floor,stepped.faces.item(0)]))]))])
    stepped.faces=Collection([*stepped.faces.values,upper,floor])
    result=mod.recognize_bores([stepped],stock)
    assert len(result['faces'])==len(result['holes'])==1
    assert result['holes'][0]['diameter']==5.105 and result['holes'][0]['counterbored']
    assert not result['larger']
print('PASS: stepped upper diameters are never through-bored; recessed throats carry an unconditional counterbore workholding exclusion.')

# 0.9.0: the Bore cutter and the upper limit come from the frozen profile.
r=mod.recognize_bores([body([3.2,5,5.953,5.96,7.5])],stock,3.175,5.953)
assert [round(x['diameter'],4) for x in r['holes']]==[3.2,5,5.953] and [round(d,4) for d in r['larger']]==[5.96,7.5]
for d in (3,3.175):
    try:mod.recognize_bores([body([d])],stock,3.175,5.953)
    except mod.BoreToolFitRejected as error:assert '3.175 mm Bore cutter' in str(error)
    else:raise AssertionError('Hole at or below the cutter diameter accepted')
assert len(mod.recognize_bores([body([8.1,15])],stock,8,15)['holes'])==2
for cutter in (0,-4,math.inf,math.nan,'4',None,True):
    try:mod.recognize_bores([body([5])],stock,cutter)
    except RuntimeError as error:assert str(error)=='Unsupported Bore cutter diameter'
    else:raise AssertionError('Invalid Bore cutter accepted')
for cutter,limit in ((4,4),(5,4.5),(4,math.inf),(4,math.nan),(4,0),(4,'7.5'),(4,None)):
    try:mod.recognize_bores([body([5])],stock,cutter,limit)
    except RuntimeError as error:assert str(error)=='Invalid Bore cutoff'
    else:raise AssertionError('Invalid Bore cutoff accepted')
op,params=operation(.3175)
selected=mod.assign_bores(op,[body([3.5,5.953,6.2])],stock,(3.175,),5.953)
assert len(selected['holes'])==2 and len(selected['larger'])==1 and len(params['circularFaces'].value.value)==2
op,_=operation(.3175)
try:mod.assign_bores(op,[body([5])],stock)
except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
else:raise AssertionError('Without a profile only the 4 mm Bore cutter is approved')
op,_=operation(.4)
try:mod.assign_bores(op,[body([5])],stock,(3.175,),5.953)
except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
else:raise AssertionError('The Bore operation must use the cutter the profile froze')
# Defaults are the historical 4 mm / 7.5 mm.
assert mod.BORE_MAX_DIAMETER_MM==7.5
assert [round(x['diameter'],4) for x in mod.recognize_bores([body([4.2,7.5,7.5002])],stock)['holes']]==[4.2,7.5]
# No hole in range is its own exception and leaves the operation untouched.
assert issubclass(mod.NoBoresFound,RuntimeError) and not issubclass(mod.NoBoresFound,mod.BoreToolFitRejected)
for fixture_op,arguments,message in ((operation(),(),'No supported through bores above 4 mm and up to 7.5 mm found; review screw workholding'),
                                     (operation(.3175),((3.175,),5.953),'No supported through bores above 3.175 mm and up to 5.953 mm found; review screw workholding')):
    op,params=fixture_op
    for empty in (body([]),body([10]),body([6],coverage=.5)):
        try:mod.assign_bores(op,[empty],stock,*arguments)
        except mod.NoBoresFound as error:assert str(error)==message,str(error)
        else:raise AssertionError('A sheet without bores must be reported')
    assert params['holeMode'].expression=="'hole-faces'" and params['circularFaces'].value.value==[]
op,_=operation()
for wrong in (body([3]),body([4])):
    try:mod.assign_bores(op,[wrong],stock)
    except mod.NoBoresFound:raise AssertionError('A hole too small for the cutter is not "no bores"')
    except mod.BoreToolFitRejected:pass
    else:raise AssertionError('Undersized hole accepted')
print('PASS: Bore cutter and upper limit follow the profile (3.175 mm cutter, 5.953 mm limit); invalid cutter/limit rejected; defaults stay 4/7.5; "no bores" is a distinct error naming the actual range.')
