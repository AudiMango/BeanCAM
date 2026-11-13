"""Runner failure classification: only temporary failures ask the server to retry."""
import importlib
import io
import sys
import types
import urllib.error
from pathlib import Path
folder=Path(__file__).resolve().parents[1]/'fusion/BeanCAM'
package=types.ModuleType('retry_test');package.__path__=[str(folder)];sys.modules['retry_test']=package
adsk=types.ModuleType('adsk');adsk.core=types.ModuleType('adsk.core');adsk.fusion=types.ModuleType('adsk.fusion');adsk.cam=types.ModuleType('adsk.cam');adsk.core.CustomEventHandler=object
for name,module in [('adsk',adsk),('adsk.core',adsk.core),('adsk.fusion',adsk.fusion),('adsk.cam',adsk.cam)]:sys.modules[name]=module
adsk.doEvents=lambda:None
runner=importlib.import_module('retry_test.BeanCAM')
real_report,real_generate=runner.report,runner.generate
real_request,real_attempt=runner.request,runner.generate_attempt
import tempfile
logs=tempfile.TemporaryDirectory(prefix='beancam-retry-test-');runner.LOG_PATH=str(Path(logs.name)/'runner.log')
from retry_test.feature_fit import GeometryReview

import socket
from http.client import BadStatusLine,IncompleteRead,RemoteDisconnected
for error,expected in [(urllib.error.URLError('refused'),True),(TimeoutError(),True),(ConnectionResetError(),True),(socket.timeout('timed out'),True),
                       (IncompleteRead(b''),True),(RemoteDisconnected('closed'),True),(BadStatusLine('x'),True),
                       (runner.TransientError('server'),True),(RuntimeError('Fusion API error'),False),
                       (GeometryReview('Open pocket needs review'),False),(runner.LeaseLostError('lost'),False)]:
    assert runner.transient(error) is expected,(error,expected)

runner.CONFIG={'url':'http://127.0.0.1:3002','runner':'retry-test','key':'test-only-key'}
def http(code,message):
    def respond(req,timeout):raise urllib.error.HTTPError(req.full_url,code,'x',{},io.BytesIO(('{"error":"%s"}'%message).encode()))
    return respond
for code,message,kind in [(503,'Service unavailable',runner.TransientError),(400,'Invalid artifact',RuntimeError),(400,'Lease expired or job cancelled',runner.LeaseLostError),
                          (400,'database is locked',runner.TransientError),(400,'SQLITE_BUSY: database is busy',runner.TransientError)]:
    runner.urllib.request.urlopen=http(code,message)
    try:runner.request('heartbeat')
    except Exception as error:
        assert type(error) is kind and str(error)==message,(code,type(error))
    else:raise AssertionError('HTTP error not raised')
timeouts={}
def record(req,timeout):
    import json;timeouts[json.loads(req.data)['action']]=timeout
    return io.BytesIO(b'{"ok":true}')
runner.urllib.request.urlopen=record
for action in ('heartbeat','progress','complete'):runner.request(action)
assert timeouts=={'heartbeat':30,'progress':30,'complete':600},timeouts
print('PASS: network/timeouts/5xx/database-locked/interruptions are temporary; geometry review, Fusion API errors, other 4xx rejections and lease loss are not. Complete uploads get a 600 s timeout.')

reports=[]
runner.report=lambda action,job,**data:reports.append((action,data))
runner.APP=types.SimpleNamespace(log=lambda message:None)
for failure,retryable in [(urllib.error.URLError('server down'),True),(RuntimeError('No valid toolpath'),False),(GeometryReview('Stepped pocket'),False)]:
    reports.clear();runner.CONFIG={};runner.BUSY.set();runner.TASK_ENTERED.clear();runner.CURRENT={'id':'job','token':'t'}
    def generate(job,documents,failure=failure):raise failure
    runner.generate=generate
    runner.Handler().notify(None)
    assert reports==[('fail',{'error':reports[0][1]['error'],'retryable':retryable})],reports
    assert not runner.BUSY.is_set()
print('PASS: the task handler reports retryable=True only for temporary failures.')

# Concise error: under 500 chars, last line is 'TypeName: message', full traceback logged.
logged=[];runner.APP=types.SimpleNamespace(log=logged.append)
reports.clear();runner.BUSY.set();runner.TASK_ENTERED.clear();runner.CURRENT={'id':'job','token':'t'}
def deep(job,documents):
    def inner():raise RuntimeError('Missing or invalid generated toolpaths: '+'x'*3000)
    inner()
runner.generate=deep;runner.Handler().notify(None)
error=reports[0][1]['error']
assert len(error)<=380 and error.startswith('RuntimeError: Missing or invalid generated toolpaths') and error.endswith('x...'),error
assert '\n' not in error and 'inner' not in error and '.py' not in error,'no file/line/function details are sent'
assert 'Traceback' in logged[0] and 'in inner' in logged[0] and 'x'*3000 in logged[0]
try:raise KeyError('assets')
except KeyError as failure:assert runner.error_summary(failure)=="KeyError: 'assets'"
print('PASS: failures send only a short TypeName: message line; the full traceback stays in the log.')

# A timed-out complete upload has an unknown server outcome: no retryable fail.
for failure in (TimeoutError('timed out'),urllib.error.URLError('timed out'),IncompleteRead(b'')):
    reports.clear();runner.BUSY.set();runner.TASK_ENTERED.clear();runner.CURRENT={'id':'job','token':'t'}
    def upload(action,job,failure=failure,**data):
        reports.append((action,data))
        if action=='complete':raise failure
    runner.report=upload
    runner.generate=lambda job,documents:runner.send_complete(job,[{'name':'sheet-1.nc','bytes':''}])
    runner.Handler().notify(None)
    assert [a for a,d in reports]==['complete'],reports
    assert not runner.BUSY.is_set() and runner.CURRENT is None
runner.report=lambda action,job,**data:reports.append((action,data))
print('PASS: a complete upload that times out is left to the server outcome or lease expiry, never requeued by the runner.')

# A handler that outlived its dispatch timeout must not wipe the poller's newer claim.
runner.BUSY.set();runner.TASK_ENTERED.clear();runner.CURRENT={'id':'old','token':'t'}
def superseded(job,documents):
    runner.CURRENT={'id':'new','token':'n'};runner.BUSY.set()
runner.generate=superseded;runner.Handler().notify(None)
assert runner.CURRENT['id']=='new' and runner.BUSY.is_set()
runner.CURRENT=None;runner.BUSY.clear()
print('PASS: the task handler only releases the job it started.')

class Stopped:
    def is_set(self):return True
class Future:
    isGenerationCompleted=False;numberOfOperations=2;numberOfCompleted=1
runner.STOP=Stopped()
try:runner.wait_for_toolpaths(Future(),lambda *args,**kwargs:None)
except runner.TransientError as error:assert 'add-in stopped' in str(error)
else:raise AssertionError('Interrupted generation must be temporary')
print('PASS: stopping the add-in mid-generation is a temporary failure; the 30-minute limit is not retried.')

# The real generate(): progress/heartbeat POSTs are best effort. Network or server
# trouble is logged and generation continues; lease loss and other rejections stop it.
runner.report,runner.generate=real_report,real_generate
class Reached(Exception):pass
def opened(kind):raise Reached()  # generation got past both progress updates to opening its sheet
runner.APP=types.SimpleNamespace(log=lambda message:None,documents=types.SimpleNamespace(add=opened))
adsk.core.DocumentTypes=types.SimpleNamespace(FusionDesignDocumentType=0)
job={'id':'job-a','token':'token-a','snapshot':{'placed':[{'sheet':1}]},'files':[],'assets':[{'kind':'post','bytes':''},{'kind':'template','bytes':''}]}
for failure in (urllib.error.URLError('down'),TimeoutError('timed out'),socket.timeout('timed out'),RemoteDisconnected('closed'),runner.TransientError('database is locked')):
    sent=[]
    def flaky(action,failure=failure,**data):sent.append((action,data['id'],data['token']));raise failure
    runner.request=flaky
    try:runner.generate(job,[])
    except Reached:pass
    assert sent==[('progress','job-a','token-a')]*2,(failure,sent)
for failure in (runner.LeaseLostError('Lease expired or job cancelled'),RuntimeError('Invalid runner credential')):
    sent=[]
    def rejected(action,failure=failure,**data):sent.append(action);raise failure
    runner.request=rejected
    try:runner.generate(job,[])
    except Reached:raise AssertionError('a rejected progress update must stop generation')
    except RuntimeError as error:assert error is failure
    assert sent==['progress'],sent
print('PASS: a failed or slow progress update is logged and generation continues; lease loss and rejected updates still stop it.')

# A handler that outlives its claim keeps reporting under its own job, never the newer claim.
sent=[]
def racing(action,**data):
    sent.append((action,data['id'],data['token']))
    runner.CURRENT={'id':'job-b','token':'token-b'}  # the poller claimed another job meanwhile
    return {'ok':True}
runner.request=racing;runner.CURRENT=job;runner.BUSY.set();runner.TASK_ENTERED.clear()
runner.Handler().notify(types.SimpleNamespace(additionalInfo='job-a'))
assert [a for a,i,t in sent]==['progress','progress','fail'] and all((i,t)==('job-a','token-a') for a,i,t in sent),sent
assert runner.CURRENT['id']=='job-b' and runner.BUSY.is_set()
sent.clear();runner.send_complete(job,[])
assert sent==[('complete','job-a','token-a')],sent
runner.CURRENT=None;runner.BUSY.clear()
print('PASS: progress, fail and complete always carry the handler\'s own job id and token.')

# A post that writes another name/extension (or splits a program) fails with a plain
# message: no temp folder, username or FileNotFoundError path reaches the server.
import ast,base64,os
tree=ast.parse((folder/'BeanCAM.py').read_text(encoding='utf-8'))
loop=next(n for n in ast.walk(tree) if isinstance(n,ast.For) and isinstance(n.target,ast.Name) and n.target.id=='filename')
with tempfile.TemporaryDirectory(prefix='beancam-post-output-') as temp:
    (Path(temp)/'sheet-1-01-bores-t1.gcode').write_bytes(b'G0')
    scope=dict(os=os,base64=base64,result=[],filenames=[os.path.join(temp,'sheet-1-01-bores-t1.nc')])
    try:exec(compile(ast.Module(body=[loop],type_ignores=[]),'BeanCAM.py','exec'),scope)
    except RuntimeError as failure:summary=runner.error_summary(failure)
    else:raise AssertionError('Missing post output accepted')
assert summary=='RuntimeError: The post processor did not write sheet-1-01-bores-t1.nc. Check that the router post writes one .nc file per program.',summary
print('PASS: a missing post output fails with a plain message naming only the expected file.')

# Single-tool choice covers the entire run, not whichever sheet finished first.
import copy
from retry_test.feature_fit import CutterFitRejected,OffsetFailure
plastic={'id':'plastic','snapshot':{'placed':[{'sheet':1},{'sheet':2}],'camProfile':{
    'material':'polycarbonate','singleTool':runner.SINGLE_TOOL_MODE,'geometrySelection':'plate-brep-v1',
    'operations':[{'stage':stage,'candidates':[{'tool':{'diameter':5,'number':2}}, {'tool':{'diameter':4,'number':1}}]}
                  for stage in ('bores','pocket-roughing','outside-contours')]}}}
frozen=copy.deepcopy(plastic);manual=types.SimpleNamespace(isValid=True,close=lambda save:(_ for _ in ()).throw(AssertionError('Unowned document closed')))
runner.STOP=runner.threading.Event()
runner.best_effort=lambda *a,**k:None
for failure in (CutterFitRejected('sheet 2 pocket'),OffsetFailure('sheet 2 offset'),runner.BoreToolFitRejected('small bore')):
    attempts=[];closed=[];uploaded=[];documents=[manual]
    def attempt(job,docs):
        profile=job['snapshot']['camProfile'];size=profile['operations'][0]['tool']['diameter'];attempts.append(size)
        assert len(job['snapshot']['placed'])==2
        assert all(op['tool']['diameter']==size and len(op['candidates'])==1 for op in profile['operations'])
        doc=types.SimpleNamespace(isValid=True,close=lambda save:closed.append(size) or True);docs.append(doc)
        if size==5:raise failure
        uploaded.append(profile['selectedTool']);doc.close(False);docs.remove(doc)
    runner.generate_attempt=attempt;runner.generate(plastic,documents)
    assert attempts==[5,4] and uploaded==[1] and closed==[5,4] and documents==[manual]
    assert plastic==frozen
attempts=[]
runner.generate_attempt=lambda job,docs:attempts.append(job['snapshot']['camProfile']['selectedTool'])
runner.generate(plastic,[]);assert attempts==[2]
for failure in (GeometryReview('unsupported floor'),RuntimeError('invalid generated toolpath')):
    attempts=[]
    def fatal(job,docs):attempts.append(1);raise failure
    runner.generate_attempt=fatal
    try:runner.generate(plastic,[])
    except Exception as error:assert error is failure
    else:raise AssertionError('Unrelated geometry/generation failures must remain visible')
    assert len(attempts)==1
print('PASS: one verified cutter spans every sheet; a 5 mm fit rejection discards its owned attempt before trying all-4 mm; source snapshots and manual documents stay intact.')

# ---- 0.9.0: cutter sets, profile-driven bores and "hold parts myself" ----
import json,math
assert runner.VERSION=='0.9.0'
payloads=[]
runner.request=real_request
runner.CONFIG={'url':'http://127.0.0.1:3002','runner':'retry-test','key':'test-only-key'}
runner.urllib.request.urlopen=lambda req,timeout:payloads.append(json.loads(req.data)) or io.BytesIO(b'{"ok":true}')
runner.request('heartbeat')
assert payloads[0]['capabilities']==['cam-profiles-v1','operation-tool-output-v1','feature-fit-v1','plate-recognition-v1','same-tool-pauses-v1','4mm-quarter-helix-v1','cutter-sets-v1']
print('PASS: add-in 0.9.0 advertises cutter-sets-v1 after the six earlier capabilities.')

# The old mode keeps its own checks and its exact retry message.
messages=[]
runner.best_effort=lambda action,job,**data:messages.append(data.get('stage'))
def failing_first(job,docs):
    if len(attempts)==0:attempts.append(1);raise CutterFitRejected('pocket')
    attempts.append(job['snapshot']['camProfile']['selectedTool'])
attempts=[];runner.generate_attempt=failing_first;runner.generate(plastic,[])
assert attempts==[1,1] and messages==['5 mm cannot be verified for the entire polycarbonate run; retrying every sheet with 4 mm. pocket']
def rejected_before_start(job,expected):
    attempts=[]
    runner.generate_attempt=lambda job,docs:attempts.append(1)
    try:runner.generate(job,[])
    except GeometryReview as error:assert expected in str(error),error
    else:raise AssertionError('Invalid single-cutter job accepted: '+expected)
    assert not attempts
def edited(job,change):
    result=copy.deepcopy(job);change(result['snapshot']['camProfile']);return result
def sizes(profile,values):
    for op in profile['operations']:op['candidates']=[{'tool':{'diameter':d,'number':10+i}} for i,d in enumerate(values)]
rejected_before_start(edited(plastic,lambda p:p.update(material='aluminum')),'Invalid single-tool material/geometry policy')
rejected_before_start(edited(plastic,lambda p:p.pop('material')),'Invalid single-tool material/geometry policy')
rejected_before_start(edited(plastic,lambda p:p.pop('geometrySelection')),'Invalid single-tool material/geometry policy')
for values in ([6.35,3.175],[6,5,4],[6],[4,5],[]):
    rejected_before_start(edited(plastic,lambda p:sizes(p,values)),'Polycarbonate requires the same approved 5/4 candidates in every stage')
only4=edited(plastic,lambda p:sizes(p,[4]));attempts=[]
runner.generate_attempt=lambda job,docs:attempts.append(job['snapshot']['camProfile']['selectedTool'])
runner.generate(only4,[]);assert attempts==[10]
print('PASS: polycarbonate-5-or-4-v1 still requires polycarbonate, plate recognition and exactly 5/4 or 4; its retry message is unchanged.')

# single-cutter-v1: any sizes, largest first, one cutter for the whole job, no material rule.
def stage_ops(values,stages=('bores','pocket-roughing','pocket-finishing','outside-contours')):
    return [{'id':stage,'stage':stage,'candidates':[{'tool':{'diameter':d,'number':7+i}} for i,d in enumerate(values)]} for stage in stages]
def cutter_job(values,**extra):
    return {'id':'wood','snapshot':{'placed':[{'sheet':1},{'sheet':2}],'camProfile':{
        'singleTool':'single-cutter-v1','geometrySelection':'plate-brep-v1','operations':stage_ops(values),**extra}}}
assert runner.SINGLE_CUTTER_MODE=='single-cutter-v1' and runner.SINGLE_TOOL_MODE=='polycarbonate-5-or-4-v1'
for material in (None,'plywood','polycarbonate','aluminum'):
    wood=cutter_job([6.35,3.175],**({'material':material} if material else {}));frozen=copy.deepcopy(wood)
    for failure in (CutterFitRejected('sheet 2 pocket'),OffsetFailure('sheet 2 offset'),runner.BoreToolFitRejected('small bore')):
        attempts=[];closed=[];uploaded=[];documents=[manual];messages.clear()
        def attempt(job,docs):
            profile=job['snapshot']['camProfile'];size=profile['operations'][0]['tool']['diameter'];attempts.append(size)
            assert len(job['snapshot']['placed'])==2 and profile['singleTool']=='single-cutter-v1'
            assert all(op['tool']['diameter']==size and op['candidates']==[{'tool':op['tool']}] for op in profile['operations'])
            assert len({op['tool']['number'] for op in profile['operations']})==1
            doc=types.SimpleNamespace(isValid=True,close=lambda save:closed.append(size) or True);docs.append(doc)
            if size==6.35:raise failure
            uploaded.append(profile['selectedTool']);doc.close(False);docs.remove(doc)
        runner.generate_attempt=attempt;runner.generate(wood,documents)
        assert attempts==[6.35,3.175] and uploaded==[8] and closed==[6.35,3.175] and documents==[manual]
        assert messages==['6.35 mm cannot be verified for the entire run; retrying every sheet with 3.175 mm. '+str(failure)],messages
        assert wood==frozen
    attempts=[];runner.generate_attempt=lambda job,docs:attempts.append(job['snapshot']['camProfile']['selectedTool'])
    runner.generate(wood,[]);assert attempts==[7],'the largest cutter is used when it passes'
# The bore range follows the cutter each attempt uses; a job frozen without one keeps its limit.
seen=[]
def ranged(job,docs):
    profile=job['snapshot']['camProfile'];seen.append((profile['operations'][0]['tool']['diameter'],profile.get('boreMaxDiameter')))
    if len(seen)%2:raise CutterFitRejected('retry')
runner.generate_attempt=ranged
runner.generate(cutter_job([6.35,3.175],boreMaxDiameter=5.9531,boreRange=1.875),[])
assert seen==[(6.35,11.90625),(3.175,5.953125)],seen
seen.clear();runner.generate(cutter_job([5,4],boreMaxDiameter=7.5),[]);assert seen==[(5,7.5),(4,7.5)],seen
for bad in (0,1,-2,math.inf,'1.875',True):
    try:runner.generate(cutter_job([6,4],boreRange=bad),[])
    except GeometryReview as error:assert str(error)=='Invalid Bore range',error
    else:raise AssertionError('Invalid bore range accepted: '+repr(bad))
print('PASS: a single-cutter attempt bores up to its own cutter range (6.35 mm -> 11.906, 3.175 mm -> 5.953); jobs without a range keep one fixed limit.')
# Up to six sizes, every one tried in order; the last rejection is the job's error.
six=cutter_job([12.7,8,6.35,6,4,3.175]);attempts=[];messages.clear()
def always(job,docs):
    attempts.append(job['snapshot']['camProfile']['operations'][0]['tool']['diameter'])
    raise CutterFitRejected('too tight for '+str(attempts[-1]))
runner.generate_attempt=always
try:runner.generate(six,[])
except CutterFitRejected as error:assert str(error)=='too tight for 3.175'
else:raise AssertionError('The smallest cutter rejection must fail the job')
assert attempts==[12.7,8,6.35,6,4,3.175] and len(messages)==5
assert messages[1]=='8 mm cannot be verified for the entire run; retrying every sheet with 6.35 mm. too tight for 8'
one=cutter_job([9.525]);attempts=[];runner.generate_attempt=lambda job,docs:attempts.append(job['snapshot']['camProfile']['selectedTool'])
runner.generate(one,[]);assert attempts==[7]
for failure in (GeometryReview('unsupported floor'),RuntimeError('invalid generated toolpath'),runner.NoBoresFound('no bores')):
    attempts=[]
    def fatal(job,docs):attempts.append(1);raise failure
    runner.generate_attempt=fatal
    try:runner.generate(cutter_job([6.35,3.175]),[])
    except Exception as error:assert error is failure
    else:raise AssertionError('Unrelated failures must not try a smaller cutter')
    assert len(attempts)==1
shape='Single-cutter jobs need the same 1 to 6 cutter sizes, largest first, in every stage'
for values in ([3.175,6.35],[6,6],[6,4,5],[],[13,12,10,8,6,4,3],[6,0],[6,-3],[math.inf,6],[6,math.nan],['6',4],[True],[6,None]):
    rejected_before_start(cutter_job(values),shape)
rejected_before_start(edited(cutter_job([6,4]),lambda p:p.update(operations=[])),shape)
rejected_before_start(edited(cutter_job([6,4]),lambda p:p.pop('operations')),shape)
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][2].update(candidates=p['operations'][2]['candidates'][:1])),shape)
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][1]['candidates'][1]['tool'].update(diameter=3)),shape)
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][3]['candidates'][1]['tool'].update(number=99)),'Single-tool stages must use the same tool number')
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][3]['candidates'][0]['tool'].update(number=99)),'Single-tool stages must use the same tool number')
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][0].pop('candidates')),'Invalid single-cutter candidates')
rejected_before_start(edited(cutter_job([6,4]),lambda p:p['operations'][0]['candidates'][0].pop('tool')),'Invalid single-cutter candidates')
rejected_before_start(edited(cutter_job([6,4]),lambda p:p.pop('geometrySelection')),'Invalid single-cutter geometry policy')
rejected_before_start(edited(cutter_job([6,4]),lambda p:p.update(geometrySelection='template')),'Invalid single-cutter geometry policy')
# Any other value is not a single-cutter job (as before 0.9.0): one ordinary attempt.
attempts=[];runner.generate_attempt=lambda job,docs:attempts.append(job['snapshot']['camProfile'].get('selectedTool'))
runner.generate(edited(cutter_job([4,6]),lambda p:p.update(singleTool=None)),[]);assert attempts==[None]
print('PASS: single-cutter-v1 accepts any 1 to 6 strictly descending sizes (6.35/3.175 mm) for any material, retries the whole job largest to smallest and rejects unordered, repeated, invalid, differing or mis-numbered candidates before any Fusion work.')

# Profile helpers.
assert runner.workholding(None)=='screws' and runner.workholding({})=='screws' and runner.workholding({'workholding':None})=='screws'
assert runner.workholding({'workholding':'screws'})=='screws' and runner.workholding({'workholding':'none'})=='none'
for unknown in ('clamps','None','',False,0):
    try:runner.workholding({'workholding':unknown})
    except GeometryReview as error:assert str(error)=='Unknown workholding policy'
    else:raise AssertionError('Unknown workholding accepted')
sent=[];runner.best_effort=lambda *a,**k:sent.append(a)
try:real_attempt(edited(cutter_job([6]),lambda p:p.update(workholding='vacuum')),[])
except GeometryReview as error:assert str(error)=='Unknown workholding policy' and not sent
else:raise AssertionError('Unknown workholding must stop before any Fusion work')
assert runner.bore_cutters(None)==(4,) and runner.bore_cutters({'operations':[]})==(4,)
assert runner.bore_cutters({'operations':[{'strategy':'bore','tool':{'diameter':4}},{'strategy':'contour2d','tool':{'diameter':6}}]})==(4,)
assert runner.bore_cutters({'operations':stage_ops([6.35,3.175])})==(6.35,3.175)
assert runner.bore_cutters({'operations':[{'stage':'bores','tool':{'diameter':3.175},'candidates':[{'tool':{'diameter':3.175}}]},{'stage':'outside-contours','candidates':[{'tool':{'diameter':6}}]}]})==(3.175,)
assert runner.bore_limit(None)==7.5 and runner.bore_limit({})==7.5 and runner.bore_limit({'boreMaxDiameter':None})==7.5
assert runner.bore_limit({'boreMaxDiameter':5.953})==5.953 and runner.bore_limit({'boreMaxDiameter':7.5})==7.5
assert 'Recognizing bores up to %g mm'%runner.bore_limit({})=='Recognizing bores up to 7.5 mm'
assert 'Recognizing bores up to %g mm'%runner.bore_limit({'boreMaxDiameter':5.953})=='Recognizing bores up to 5.953 mm'
for invalid in (0,-1,math.inf,math.nan,'7.5',True):
    try:runner.bore_limit({'boreMaxDiameter':invalid})
    except GeometryReview as error:assert str(error)=='Invalid Bore cutoff'
    else:raise AssertionError('Invalid Bore cutoff accepted')

# Bores on a sheet, with SDK-shaped cylinders (as in test-bore-recognition.py).
S=types.SimpleNamespace
adsk.core.Cylinder=S(cast=lambda g:g if getattr(g,'isCylinder',False) else None)
adsk.core.Plane=S(cast=lambda g:g if getattr(g,'isPlane',False) else None)
adsk.core.Point3D=S(create=lambda x,y,z:S(x=x,y=y,z=z))
adsk.fusion.PointContainment=S(PointOutsidePointContainment=0)
class Faces:
    def __init__(self,values):self.values=values;self.count=len(values)
    def item(self,i):return self.values[i]
def plate(diameters):
    faces=[S(tempId=i+1,assemblyContext=None,body=S(name='plate'),geometry=S(isCylinder=True,radius=d/20,origin=S(x=i*2,y=0,z=0),axis=S(x=0,y=0,z=1)),
             boundingBox=S(minPoint=S(z=0),maxPoint=S(z=.6)),area=2*math.pi*d/20*.6) for i,d in enumerate(diameters)]
    return S(faces=Faces(faces),boundingBox=S(minPoint=S(z=0),maxPoint=S(z=.6)),pointContainment=lambda p:0)
def bore_operation(diameter=4,removable=True):
    parameters={'holeMode':S(expression="'hole-faces'"),'selectSameDiameter':S(expression='true'),'circularFaces':S(value=S(value=[]))}
    parameters.update({n:S(expression='') for n in ('topHeight_mode','topHeight_offset','bottomHeight_mode','bottomHeight_offset')})
    tool={'tool_diameter':S(value=S(value=diameter/10)),'tool_fluteLength':S(value=S(value=1.2))}
    operation=S(parameters=S(itemByName=parameters.get),tool=S(parameters=S(itemByName=tool.get)),deleted=0,selected=parameters['circularFaces'].value)
    def delete():operation.deleted+=1;return removable
    operation.deleteMe=delete
    return operation
stock={'t':6}
def tool(number,diameter):return {'tool':{'number':number,'diameter':diameter}}
def recipe(bore=tool(1,4),others=(tool(3,6),tool(2,5)),**extra):
    operations=[{'id':stage,'stage':stage,**(bore if stage=='bores' else others[0]),'candidates':[bore] if stage=='bores' else list(others)}
                for stage in ('bores','pocket-roughing','outside-contours')]
    return {'recipe':{'version':1},'featureFit':'fusion-planar-offset-v1','geometrySelection':'plate-brep-v1','boreMaxDiameter':7.5,
            'output':{'split':'operation-and-tool'},'operations':operations,**extra}
def records_for(profile):
    return [dict(id='bores',parent='bores',tool=profile['operations'][0]['tool']['number'],fit=dict(method='fixed-bore-tool-v1',depth=6)),
            dict(id='pocket-roughing~f0001',parent='pocket-roughing',tool=3,fit={'tests':[]}),
            dict(id='outside-contours~f0001',parent='outside-contours',tool=3,fit={'tests':[]})]
def entries_for(profile,records):
    stages={op['id']:op['stage'] for op in profile['operations']}
    return [dict(id=r['id'],stage=stages[r['parent']],tool=r['tool']) for r in records if r['parent'] in stages]
SCREW_INSTRUCTIONS=['Secure the stock to the machine bed. No extra CAM clamp allowance is applied.',
    'Run every bore NC file before proceeding.',
    'Stop after the last bore file. Install workholding screws through the bored part holes into the spoilboard.',
    'Run remaining numbered files in sequence. Outside contours are last.']
PLAIN_INSTRUCTIONS=['Run the numbered operation/tool files in sequence.']
placements=[{'id':'placement-a'}]

# Screws (absent or explicit): exactly the earlier behaviour.
for extra in ({},{'workholding':'screws'},{'workholding':None}):
    profile=recipe(**extra);frozen=copy.deepcopy(profile);records=records_for(profile);skipped=[];operation=bore_operation()
    result,kept,recognition=runner.bore_stage(operation,[plate([5,7.5,10])],stock,profile,records,skipped)
    assert result is profile and kept is records and profile==frozen and not skipped and not operation.deleted
    assert len(operation.selected.value)==2 and [h['diameter'] for h in recognition['holes']]==[5,7.5] and len(recognition['larger'])==1
    assert 'smallestDiameter' not in records[0]['fit']
    holes=runner.screw_holes(recognition['holes'],placements)
    manifest=runner.run_order(1,entries_for(profile,records),profile,records,skipped,holes)
    assert list(manifest)==['schema','sheet','groups','instructions','features','skipped','screwHoles']
    assert manifest['schema']==2 and manifest['instructions']==SCREW_INSTRUCTIONS and manifest['features'] is records and manifest['skipped']==[]
    assert [(g['stage'],g['installScrewsAfter']) for g in manifest['groups']]==[('bores',True),('pocket-roughing',False),('outside-contours',False)]
    assert manifest['screwHoles']==[dict(placement='placement-a',x=0,y=0,diameter=5),dict(placement='placement-a',x=20,y=0,diameter=7.5)]
    operation=bore_operation();skipped=[]
    try:runner.bore_stage(operation,[plate([10])],stock,profile,records,skipped)
    except runner.NoBoresFound as error:assert str(error)=='No supported through bores above 4 mm and up to 7.5 mm found; review screw workholding'
    else:raise AssertionError('Screw workholding needs bores')
    assert not operation.deleted and not skipped and len(records)==3 and profile==frozen
# No profile at all (template-only job): 4 mm, 7.5 mm, no skipping.
operation=bore_operation()
assert runner.bore_stage(operation,[plate([5,7.5,7.6])],stock,None,[],[])[0] is None and len(operation.selected.value)==2
for wrong in (bore_operation(5),bore_operation(3.175)):
    try:runner.bore_stage(wrong,[plate([6])],stock,None,[],[])
    except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
    else:raise AssertionError('Template-only jobs keep the 4 mm Bore cutter')
try:runner.bore_stage(bore_operation(),[plate([10])],stock,None,[],[])
except runner.NoBoresFound:pass
else:raise AssertionError('Template-only jobs still need bores')
try:runner.bore_stage(bore_operation(5),[plate([6])],stock,recipe(),records_for(recipe()),[])
except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
else:raise AssertionError('An earlier multi-cutter snapshot bores with its frozen 4 mm cutter only')
print('PASS: screw workholding (absent or explicit) and template-only jobs behave as before: screw stop, screwHoles, 4 mm / 7.5 mm defaults and an error when a sheet has no bores.')

# Bore cutter and limit from the profile.
eighth=recipe(bore=tool(9,3.175),boreMaxDiameter=5.953);records=records_for(eighth);operation=bore_operation(3.175)
_,_,recognition=runner.bore_stage(operation,[plate([3.5,5.953,6.2,7.5])],stock,eighth,records,[])
assert [h['diameter'] for h in recognition['holes']]==[3.5,5.953] and [round(d,3) for d in recognition['larger']]==[6.2,7.5]
try:runner.bore_stage(bore_operation(4),[plate([5])],stock,eighth,records,[])
except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
else:raise AssertionError('The Bore operation must carry the frozen Bore cutter')
try:runner.bore_stage(bore_operation(3.175),[plate([3.175])],stock,eighth,records,[])
except runner.BoreToolFitRejected as error:assert '3.175 mm Bore cutter' in str(error)
else:raise AssertionError('Hole no larger than the cutter accepted')
try:runner.bore_stage(bore_operation(3.175),[plate([6.5])],stock,eighth,records,[])
except runner.NoBoresFound as error:assert str(error)=='No supported through bores above 3.175 mm and up to 5.953 mm found; review screw workholding'
else:raise AssertionError('6.5 mm is above the frozen 5.953 mm limit')
print('PASS: the Bore cutter (3.175 mm) and upper limit (5.953 mm) come from the frozen profile.')

# Workholding none with holes: bore as normal, but no screw stop and no screwHoles.
free=recipe(workholding='none');frozen=copy.deepcopy(free);records=records_for(free);skipped=[];operation=bore_operation()
result,kept,recognition=runner.bore_stage(operation,[plate([5,7.5,10])],stock,free,records,skipped)
assert result is free and kept is records and not skipped and not operation.deleted and len(operation.selected.value)==2 and len(recognition['holes'])==2
manifest=runner.run_order(1,entries_for(free,records),free,records,skipped,None)
assert list(manifest)==['schema','sheet','groups','instructions','features','skipped'] and 'screwHoles' not in manifest
assert manifest['instructions']==PLAIN_INSTRUCTIONS and manifest['skipped']==[]
assert [(g['stage'],g['file'],g['installScrewsAfter']) for g in manifest['groups']]==[('bores','sheet-1-01-bores-t1.nc',False),('pocket-roughing','sheet-1-02-pocket-roughing-t3.nc',False),('outside-contours','sheet-1-03-outside-contours-t3.nc',False)]
# Workholding none without holes: the Bore operation, spec and record go; the sheet is still made.
for bodies in ([plate([])],[plate([10,12])],[plate([]),plate([8])]):
    records=records_for(free);skipped=[dict(parent='internal-contours',reason='no-selected-features')];operation=bore_operation()
    result,kept,recognition=runner.bore_stage(operation,bodies,stock,free,records,skipped)
    assert recognition is None and operation.deleted==1 and operation.selected.value==[]
    assert [op['id'] for op in result['operations']]==['pocket-roughing','outside-contours'] and free==frozen
    assert {k:v for k,v in result.items() if k!='operations'}=={k:v for k,v in free.items() if k!='operations'}
    assert [r['id'] for r in kept]==['pocket-roughing~f0001','outside-contours~f0001'] and len(records)==3
    assert skipped==[dict(parent='internal-contours',reason='no-selected-features'),dict(parent='bores',reason='no-selected-features')]
    manifest=runner.run_order(2,entries_for(result,kept),result,kept,skipped,None)
    assert list(manifest)==['schema','sheet','groups','instructions','features','skipped']
    assert [(g['sequence'],g['stage'],g['file'],g['installScrewsAfter']) for g in manifest['groups']]==[(1,'pocket-roughing','sheet-2-01-pocket-roughing-t3.nc',False),(2,'outside-contours','sheet-2-02-outside-contours-t3.nc',False)]
    assert manifest['instructions']==PLAIN_INSTRUCTIONS and manifest['features'] is kept and manifest['skipped'] is skipped
# Fusion must really remove the operation, and only "no bores" is forgiven.
operation=bore_operation(removable=False);skipped=[]
try:runner.bore_stage(operation,[plate([10])],stock,free,records_for(free),skipped)
except runner.NoBoresFound:raise AssertionError('A Bore operation that cannot be removed must fail the job')
except RuntimeError as error:assert str(error)=='Cannot remove the unused Bore operation' and operation.deleted==1 and not skipped
else:raise AssertionError('A Bore operation that cannot be removed must fail the job')
for bodies,kind in (([plate([4])],runner.BoreToolFitRejected),([plate([3,10])],runner.BoreToolFitRejected)):
    operation=bore_operation()
    try:runner.bore_stage(operation,bodies,stock,free,records_for(free),[])
    except kind:assert not operation.deleted
    else:raise AssertionError('A hole the cutter cannot make still stops the job')
short=bore_operation();short.tool.parameters.itemByName('tool_fluteLength').value.value=.4
try:runner.bore_stage(short,[plate([10])],stock,free,records_for(free),[])
except runner.BoreToolFitRejected:assert not short.deleted
else:raise AssertionError('Short Bore cutter accepted')
try:runner.bore_stage(bore_operation(5),[plate([10])],stock,free,records_for(free),[])
except runner.NoBoresFound:raise AssertionError('A wrong Bore cutter is not "no bores"')
except RuntimeError as error:assert str(error)=='Bore recognition requires an approved cutter'
else:raise AssertionError('A wrong Bore cutter must stop the job')
print('PASS: workholding none bores existing holes without a screw stop or screwHoles; a sheet without holes drops its Bore operation, spec and record and lists it as skipped; a failed removal or any other bore problem still stops the job.')

# Single-cutter jobs: smallestDiameter evidence only when something was bored.
def single(mode,bore,workholding=None,**extra):
    profile=recipe(bore=bore,others=(bore,),singleTool=mode,selectedTool=bore['tool']['number'],**extra)
    if workholding:profile['workholding']=workholding
    return profile
for profile,cutter,sizes,smallest in ((single('single-cutter-v1',tool(8,3.175),boreMaxDiameter=5.953),3.175,[5.5,4,7],4),
                                      (single('single-cutter-v1',tool(8,3.175),'none',boreMaxDiameter=5.953),3.175,[5.5,4,7],4),
                                      (single('polycarbonate-5-or-4-v1',tool(2,5),material='polycarbonate'),5,[7.5,5.5],5.5),
                                      (single('polycarbonate-5-or-4-v1',tool(1,4),material='polycarbonate'),4,[4.2,5.5],4.2)):
    records=records_for(profile);skipped=[]
    result,kept,recognition=runner.bore_stage(bore_operation(cutter),[plate(sizes)],stock,profile,records,skipped)
    assert kept[0]['fit']==dict(method='fixed-bore-tool-v1',depth=6,smallestDiameter=smallest)
    screws=profile.get('workholding')!='none'
    manifest=runner.run_order(1,entries_for(result,kept),result,kept,skipped,runner.screw_holes(recognition['holes'],placements) if screws else None)
    assert manifest['singleTool']==profile['selectedTool'] and ('screwHoles' in manifest)==screws
    assert manifest['groups'][0]['installScrewsAfter'] is screws
    assert list(manifest)==['schema','sheet','groups','instructions','features','skipped','singleTool']+(['screwHoles'] if screws else [])
bare=single('single-cutter-v1',tool(8,3.175),'none',boreMaxDiameter=5.953);records=records_for(bare);skipped=[];operation=bore_operation(3.175)
result,kept,recognition=runner.bore_stage(operation,[plate([6.5])],stock,bare,records,skipped)
assert recognition is None and operation.deleted==1 and skipped==[dict(parent='bores',reason='no-selected-features')]
assert not any('smallestDiameter' in r['fit'] for r in kept+records) and [r['parent'] for r in kept]==['pocket-roughing','outside-contours']
manifest=runner.run_order(1,entries_for(result,kept),result,kept,skipped,None)
assert manifest['singleTool']==8 and 'screwHoles' not in manifest and [g['stage'] for g in manifest['groups']]==['pocket-roughing','outside-contours']
for mode,bore,extra in (('single-cutter-v1',tool(8,3.175),dict(boreMaxDiameter=5.953)),('polycarbonate-5-or-4-v1',tool(2,5),dict(material='polycarbonate'))):
    try:runner.bore_stage(bore_operation(bore['tool']['diameter']),[plate([10])],stock,single(mode,bore,**extra),records_for(recipe()),[])
    except runner.NoBoresFound:pass
    else:raise AssertionError('Single-cutter jobs with screw workholding still need bores')
# Profiles without a recipe never plan a screw stop; the manifest stays schema 1.
plain=runner.run_order(1,[dict(id='a',stage='bores',tool=1)],{'operations':[]},[],[],None)
assert list(plain)==['schema','sheet','groups','instructions'] and plain['schema']==1 and plain['instructions']==PLAIN_INSTRUCTIONS
print('PASS: single-cutter jobs record smallestDiameter only when holes were bored; with workholding none and no holes the Bore record, smallestDiameter and screwHoles are all absent and singleTool stays the selected tool number.')
