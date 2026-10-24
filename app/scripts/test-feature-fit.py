"""Independent analytic geometry oracle; actual Fusion kernel still needs testing."""
import importlib.util
import math
from pathlib import Path
source=Path(__file__).resolve().parents[1]/'fusion/BeanCAM/feature_fit.py'
spec=importlib.util.spec_from_file_location('feature_fit',source);fit=importlib.util.module_from_spec(spec);spec.loader.exec_module(fit)

class AnalyticKernel:
    def area(self,region):
        w,h,r=region
        return w*h-(4-math.pi)*r*r
    def offset(self,region,distance):
        if region is None:return None
        w,h,r=region;w+=distance*2;h+=distance*2;r=max(0,r+distance)
        if min(w,h)<=0:return None
        if r>min(w,h)/2+1e-8:raise fit.GeometryReview('Unsupported analytic fixture')
        return (w,h,r)

kernel=AnalyticKernel()
candidates=[{'tool':{'number':3,'diameter':6,'fluteLength':12}},{'tool':{'number':2,'diameter':5,'fluteLength':12}}]
picked,evidence=fit.select_candidate(candidates,(30,12,3.5),kernel,depth=6)
assert picked['tool']['diameter']==6 and len(evidence['tests'])==1
picked,evidence=fit.select_candidate(candidates,(30,5.6,2.8),kernel,depth=6)
assert picked['tool']['diameter']==5 and [test['fits'] for test in evidence['tests']]==[False,True]
# Corner radius can rule out a tool even when the pocket bounding box is large.
picked,evidence=fit.select_candidate(candidates,(100,80,2.8),kernel,depth=6)
assert picked['tool']['diameter']==5
for region in [(30,4.8,2.4),(100,80,0)]:
    try:fit.select_candidate(candidates,region,kernel)
    except fit.GeometryReview:pass
    else:raise AssertionError('Narrow feature/sharp internal corners need review')
# Convex outside boundaries do not require the cutter to fit inside the part.
picked,_=fit.select_candidate(candidates,(2,2,0),kernel,outside=True)
assert picked['tool']['diameter']==6
# Radial allowance changes the target, not the tool size.
picked,_=fit.select_candidate(candidates,(30,6.4,3.2),kernel,allowance=.4)
assert picked['tool']['diameter']==5
pc=[{'tool':{'number':1,'diameter':4,'fluteLength':12}}]
picked,_=fit.select_candidate(pc,(30,5.6,2.8),kernel)
assert picked['tool']['number']==1
try:fit.select_candidate(candidates,(30,12,3.5),kernel,depth=13)
except fit.GeometryReview:pass
else:raise AssertionError('Insufficient flute length must fail')
class UnknownKernel(AnalyticKernel):
    def offset(self,region,distance):raise fit.GeometryReview('Unsupported geometry')
try:fit.select_candidate(candidates,(30,12,3.5),UnknownKernel())
except fit.GeometryReview:pass
else:raise AssertionError('Unknown geometry must not silently select a tool')
print('PASS: analytic 6/5 feature splitting, narrow neck/corner rejection, shape-aware fit despite large bounding box, convex outside contours, radial allowance, polycarbonate-only 4 mm, flute length and unknown geometry.')
