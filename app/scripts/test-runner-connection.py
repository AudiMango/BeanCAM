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
