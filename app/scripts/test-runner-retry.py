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
