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
import tempfile
logs=tempfile.TemporaryDirectory(prefix='beancam-retry-test-');runner.LOG_PATH=str(Path(logs.name)/'runner.log')
from retry_test.feature_fit import GeometryReview

for error,expected in [(urllib.error.URLError('refused'),True),(TimeoutError(),True),(ConnectionResetError(),True),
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
runner.report=lambda action,**data:reports.append((action,data))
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
error=reports[0][1]['error'];last=error.splitlines()[-1]
assert len(error)<500 and last.startswith('RuntimeError: Missing or invalid generated toolpaths') and 'Traceback' not in error,error
assert 'in inner' in error and 'Traceback' in logged[0] and 'x'*3000 in logged[0]
try:raise KeyError('assets')
except KeyError as failure:assert runner.error_summary(failure).splitlines()[-1]=="KeyError: 'assets'"
print('PASS: failures send a short error ending in the exception line; the full traceback stays in the log.')

# A timed-out complete upload has an unknown server outcome: no retryable fail.
for failure in (TimeoutError('timed out'),urllib.error.URLError('timed out')):
    reports.clear();runner.BUSY.set();runner.TASK_ENTERED.clear();runner.CURRENT={'id':'job','token':'t'}
    def upload(action,failure=failure,**data):
        reports.append((action,data))
        if action=='complete':raise failure
    runner.report=upload
    runner.generate=lambda job,documents:runner.send_complete([{'name':'sheet-1.nc','bytes':''}])
    runner.Handler().notify(None)
    assert [a for a,d in reports]==['complete'],reports
    assert not runner.BUSY.is_set() and runner.CURRENT is None
runner.report=lambda action,**data:reports.append((action,data))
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
