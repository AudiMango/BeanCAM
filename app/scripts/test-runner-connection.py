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
original,real_report=runner.request,runner.report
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

# Cancelled tasks that never entered Fusion must not block the next claim.
runner.CONFIG={'connectionOnly':False};runner.STOP=Stop()
runner.CURRENT={'id':'cancelled','token':'test'};runner.BUSY.set();runner.TASK_ENTERED.clear()
def lost(action,**data):raise runner.LeaseLostError('Lease expired or job cancelled')
runner.request=lost;runner.polling()
assert not runner.BUSY.is_set() and runner.CURRENT is None
runner.CURRENT={'id':'executing','token':'test'};runner.BUSY.set();runner.TASK_ENTERED.set();runner.STOP=Stop()
runner.polling()
assert runner.BUSY.is_set() and runner.CURRENT['id']=='executing'
runner.BUSY.clear();runner.CURRENT=None
print('PASS: cancelled unstarted task releases busy state; executing handler retains ownership.')

real_time=runner.time
dispatch_clock=[0];events=[];actions=[]
runner.time=types.SimpleNamespace(monotonic=lambda:dispatch_clock[0])
class TimedStop:
    def is_set(self):return dispatch_clock[0]>=75
    def wait(self,seconds):dispatch_clock[0]+=seconds
def dispatch_request(action,**data):
    actions.append((action,data))
    return {'job':{'id':'dispatch-test','token':'test'}} if action=='claim' and len(actions)==1 else {'job':None}
runner.request=dispatch_request
runner.APP=types.SimpleNamespace(fireCustomEvent=lambda event,job:events.append(job) or False)
runner.STOP=TimedStop();runner.TASK_ENTERED.clear();runner.polling()
job_events=[e for e in events if e]
assert len(job_events)>1 and set(job_events)=={'dispatch-test'} and events[-1]==''
fails=[i for i,(a,d) in enumerate(actions) if a=='fail']
assert len(fails)==1 and '60 seconds' in actions[fails[0]][1]['error'] and actions[fails[0]][1].get('retryable') is True,'a busy Fusion is a temporary failure'
assert not runner.BUSY.is_set() and runner.CURRENT is None and runner.STALLED.is_set()
after=[a for a,d in actions[fails[0]+1:]]
assert after and set(after)=={'heartbeat'},'a blocked Fusion must not claim (and burn attempts of) further jobs'
# Fusion runs handlers again: even an ignored stale/probe event ends the stall.
runner.Handler().notify(types.SimpleNamespace(additionalInfo=''))
assert not runner.STALLED.is_set()
actions.clear();dispatch_clock[0]=0;runner.STOP=TimedStop()
runner.request=lambda action,**data:actions.append((action,data)) or {'job':None}
dispatch_clock[0]=74;runner.polling()
assert [a for a,d in actions]==['claim'],actions
runner.time=real_time
print('PASS: unstarted dispatch retries, fails once as temporary, then stops claiming until Fusion runs a handler again.')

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
runner.CURRENT=None;runner.TASK_ENTERED.clear()
runner.Handler().notify(types.SimpleNamespace(additionalInfo='cancelled'))
assert not runner.TASK_ENTERED.is_set()
runner.CURRENT={'id':'handler-test','token':'test'}
runner.Handler().notify(types.SimpleNamespace(additionalInfo='cancelled'))
assert not runner.TASK_ENTERED.is_set()
manual=Document()
for keep in (False,True):
    runner.CURRENT={'id':'handler-test','token':'test'};runner.TASK_ENTERED.clear()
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
runner.CURRENT={'id':'handler-test','token':'test'};runner.TASK_ENTERED.clear()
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

# Stop/Run keeps module state. A claimed task whose handler never entered must be
# re-dispatched on the new run's own event and time out, not heartbeat forever.
# stop() detaches the handler, unregisters the event and stops that run's poller.
import json
class Event:
    def __init__(self):self.handlers=[]
    def add(self,handler):self.handlers.append(handler);return True
    def remove(self,handler):self.handlers.remove(handler);return True
class App:
    def __init__(self,idle):self.idle=idle;self.events={};self.fired=[];self.messages=[];self.userInterface=types.SimpleNamespace(messageBox=self.messages.append)
    def registerCustomEvent(self,name):self.events[name]=Event();return self.events[name]
    def unregisterCustomEvent(self,name):return self.events.pop(name,None) is not None
    def fireCustomEvent(self,name,info=''):
        self.fired.append((name,info))
        if self.idle and name in self.events:  # an idle Fusion runs the handler
            for handler in list(self.events[name].handlers):handler.notify(types.SimpleNamespace(additionalInfo=info))
        return name in self.events
    def log(self,message):pass
pollers=[]
class Thread:
    def __init__(self,target,args=(),daemon=None):assert target is runner.polling;pollers.append(args[0])
    def start(self):pass
private=tempfile.TemporaryDirectory(prefix='beancam-run-test-')
Path(private.name,'config.json').write_text(json.dumps({'url':'http://127.0.0.1:3002','key':'test-only-key','runner':'restart-test'}),encoding='utf-8')
source_file=runner.__file__;runner.__file__=str(Path(private.name)/'BeanCAM.py')  # never the real config.json
runner.threading=types.SimpleNamespace(Thread=Thread,Event=threading.Event)
ran=[];runner.generate=lambda job,documents:ran.append(job['id']);runner.report=real_report
for idle in (False,True):
    app=App(idle);adsk.core.Application=types.SimpleNamespace(get=lambda:app);runner.time=real_time
    runner.STALLED.clear();runner.run(None);first=runner.EVENT;event=app.events[first];handler=event.handlers[0]
    runner.CURRENT={'id':'inherited','token':'test'};runner.BUSY.set();runner.TASK_ENTERED.clear()  # dispatched, Fusion busy
    runner.stop(None)
    assert pollers[-1].is_set() and first not in app.events and handler not in event.handlers and not runner.HANDLERS and not runner.EVENTS
    runner.run(None);second=runner.EVENT
    assert not app.messages and second!=first and app.events[second].handlers and not pollers[-1].is_set()
    actions.clear();ran.clear();dispatch_clock[0]=0
    runner.request=lambda action,**data:actions.append((action,data)) or {'job':None}
    runner.time=types.SimpleNamespace(monotonic=lambda:dispatch_clock[0])
    runner.polling(TimedStop())  # the new run's poller, on a deterministic clock
    assert app.fired and {name for name,info in app.fired}=={second} and app.fired[0]==(second,'inherited'),app.fired
    fails=[d for a,d in actions if a=='fail']
    if idle:assert ran==['inherited'] and not fails and 'claim' in [a for a,d in actions]
    else:
        assert not ran and len(fails)==1 and fails[0]['id']=='inherited' and '60 seconds' in fails[0]['error'] and fails[0]['retryable'] is True
        assert runner.STALLED.is_set() and 'claim' not in [a for a,d in actions]
    assert not runner.BUSY.is_set() and runner.CURRENT is None
    runner.time=real_time;runner.stop(None)
# Without a runner name each computer uses its own name; without config.json a plain message shows.
Path(private.name,'config.json').write_text(json.dumps({'url':'http://127.0.0.1:3002','key':'test-only-key'}),encoding='utf-8')
app=App(True);adsk.core.Application=types.SimpleNamespace(get=lambda:app)
runner.run(None);assert runner.CONFIG['runner']==runner.default_runner()==(runner.socket.gethostname().strip()[:100] or 'fusion-runner');runner.stop(None)
Path(private.name,'config.json').unlink();app=App(True);runner.run(None)
assert len(app.messages)==1 and 'Configure-BeanCAM.html' in app.messages[0] and 'Traceback' not in app.messages[0]
log=Path(runner.LOG_PATH).read_text(encoding='utf-8')
assert runner.VERSION==json.loads((folder/'BeanCAM.manifest').read_text(encoding='utf-8'))['version']!='unknown'
assert 'Runner starting (version '+runner.VERSION+') from ' in log
assert runner.manifest_version()=='unknown'  # no manifest beside the temporary module path
runner.__file__=source_file;runner.threading=threading;runner.STALLED.clear();private.cleanup()
print('PASS: Stop/Run re-dispatches an inherited unstarted task on the new event (or times it out); stop() detaches and stops each run; the log names the loaded manifest version.')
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
