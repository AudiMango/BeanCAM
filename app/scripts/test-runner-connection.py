"""Verify the real polling loop's connection-only mode never claims jobs."""
import importlib
import sys
import types
from pathlib import Path
folder=Path(__file__).resolve().parents[1]/'fusion/BeanCAM'
package=types.ModuleType('connection_test');package.__path__=[str(folder)];sys.modules['connection_test']=package
adsk=types.ModuleType('adsk');adsk.core=types.ModuleType('adsk.core');adsk.fusion=types.ModuleType('adsk.fusion');adsk.cam=types.ModuleType('adsk.cam');adsk.core.CustomEventHandler=object
for name,module in [('adsk',adsk),('adsk.core',adsk.core),('adsk.fusion',adsk.fusion),('adsk.cam',adsk.cam)]:sys.modules[name]=module
runner=importlib.import_module('connection_test.BeanCAM')
import tempfile
diagnostics=tempfile.TemporaryDirectory(prefix='beancam-runner-log-test-')
runner.LOG_PATH=str(Path(diagnostics.name)/'runner.log')
import io
import json
import urllib.error
runner.CONFIG={'url':'http://127.0.0.1:3002','runner':'windows-test','key':'test-only-key','connectionOnly':True}
original=runner.request
def rejected(req,timeout):
    payload=json.loads(req.data)
    assert payload['connectionOnly'] is True and 'feature-fit-v1' in payload['capabilities']
    raise urllib.error.HTTPError(req.full_url,400,'Bad Request',{},io.BytesIO(b'{"error":"Invalid runner credential"}'))
runner.urllib.request.urlopen=rejected
try:original('heartbeat')
except RuntimeError as error:
    assert str(error)=='Invalid runner credential' and 'test-only-key' not in str(error)
else:raise AssertionError('HTTP credential failure must be readable')
class Stop:
    def __init__(self):self.stopped=False
    def is_set(self):return self.stopped
    def wait(self,seconds):self.stopped=True
calls=[]
def request(action,**data):calls.append(action);return {'job':None}
runner.request=request
runner.CONFIG={'connectionOnly':True};runner.STOP=Stop();runner.polling();assert calls==['heartbeat']
calls.clear();runner.CONFIG={'connectionOnly':False};runner.STOP=Stop();runner.polling();assert calls==['claim']
print('PASS: connection-only worker sends heartbeat without claiming jobs; processing mode claims normally. No live Fusion connection was simulated.')

# Exercise the actual event handler: only explicitly tracked task documents close,
# including when reporting the failure or closing another document fails.
class Document:
    def __init__(self,broken=False):self.isValid=True;self.closed=[];self.broken=broken
    def close(self,save):
        self.closed.append(save)
        if self.broken:raise RuntimeError('close failed')
        return True
logs=[]
runner.APP=types.SimpleNamespace(log=logs.append)
manual=Document()
for keep in (False,True):
    task=Document();broken=Document(True)
    def failed(job,documents):
        documents.extend([task,broken])
        raise RuntimeError('toolpath failed')
    runner.generate=failed
    def failed_report(*args,**kwargs):raise RuntimeError('offline')
    runner.report=failed_report
    runner.CONFIG={'keepFailedDocuments':keep};runner.BUSY.set()
    runner.Handler().notify(None)
    assert not runner.BUSY.is_set()
    assert task.closed==([] if keep else [False])
    assert broken.closed==([] if keep else [False])
    assert manual.closed==[]
task=Document()
def succeeded(job,documents):documents.append(task)
runner.generate=succeeded;runner.CONFIG={};runner.BUSY.set()
runner.Handler().notify(None)
assert task.closed==[False] and not runner.BUSY.is_set()
print('PASS: task document cleanup, opt-in failed-document retention, manual document preservation and cleanup/report failure isolation.')

# Real generation-wait logic with a deterministic clock and Fusion-shaped future.
import threading
runner.STOP=threading.Event()
clock=[0.0]
class Future:
    numberOfOperations=4
    @property
    def numberOfCompleted(self):return min(4,int(clock[0]//5))
    @property
    def isGenerationCompleted(self):return self.numberOfCompleted==4
def tick(seconds):clock[0]+=seconds
runner.time=types.SimpleNamespace(monotonic=lambda:clock[0],sleep=tick)
runner.adsk.doEvents=lambda:None
updates=[]
runner.wait_for_toolpaths(Future(),lambda message,phase,**counts:updates.append((clock[0],phase,counts)))
assert updates[0][2]==dict(completed=0,total=4)
assert updates[-1][2]==dict(completed=4,total=4)
assert 4<=len(updates)<=6
assert all(b[0]-a[0]>=5 for a,b in zip(updates[:-2],updates[1:-1]))
assert all(item[1]=='toolpaths' for item in updates)
runner.STOP.set()
clock[0]=0
try:runner.wait_for_toolpaths(Future(),lambda *a,**k:None)
except RuntimeError:pass
else:raise AssertionError('Stopped runner must interrupt generation')
print('PASS: native future counts, throttled live toolpath progress, completed count and interruption.')
runner.time=importlib.import_module('time')
runner.CONFIG={'key':'private-test-key'};runner.CURRENT={'id':'job-test','token':'private-test-token'}
runner.trace('private-test-key private-test-token diagnostic')
text=Path(runner.LOG_PATH).read_text()
assert 'private-test-key' not in text and 'private-test-token' not in text
assert '[redacted] [redacted] diagnostic' in text
runner.LOG_PATH=str(Path(diagnostics.name)/'missing'/'runner.log')
runner.trace('Unwritable diagnostics must not fail a job')
diagnostics.cleanup()
print('PASS: dedicated terminal-readable log redacts credentials and tolerates write failures.')
