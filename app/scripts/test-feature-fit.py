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

# The 6 mm cutter can reach a 6.45 mm round-ended pocket, but its minimum
# helix cannot. The 5 mm candidate also fails entry; the approved 4 mm fits.
fallback=candidates+[{'tool':{'number':1,'diameter':4,'fluteLength':12}}]
entries={c['tool']['number']:dict(minimumDiameter=c['tool']['diameter']*.5,taper=0) for c in fallback}
picked,evidence=fit.select_candidate(fallback,(20,6.45,3.225),kernel,depth=6.35,entries=entries)
assert picked['tool']['diameter']==4
assert [t.get('reason') for t in evidence['tests'][:2]]==['helical-entry-clearance']*2
assert evidence['tests'][-1]['entry']['sweptDiameter']==6
assert evidence['tests'][-1]['entry']['centerArea']>0
try:fit.select_candidate(fallback,(20,5.9,2.95),kernel,depth=6.35,entries=entries)
except fit.GeometryReview as error:assert 'minimum helical entry' in str(error)
else:raise AssertionError('Do not silently shrink the approved helix')
tapered={key:dict(value,taper=math.radians(5)) for key,value in entries.items()}
try:fit.select_candidate(fallback,(20,6.45,3.225),kernel,depth=6.35,entries=tapered)
except fit.GeometryReview:pass
else:raise AssertionError('Entry taper over the full depth must fit too')
print('PASS: 6/5 cutters that fit the pocket but cannot enter fall back to 4; minimum helix and taper remain enforced.')

verified=[]
def verify(candidate,test):
    verified.append(candidate['tool']['diameter'])
    assert test['fits'] and test['entry']['centerArea']>0
    return candidate['tool']['diameter']!=6
picked,evidence=fit.select_candidate(fallback,(9.525,9.525,4.7625),kernel,depth=3.175,entries=entries,verify=verify)
assert verified==[6,5] and picked['tool']['diameter']==5
assert evidence['nativeToolpath']=='counterbore-v1'
assert [t['nativeToolpath'] for t in evidence['tests']]==['empty','valid']
assert evidence['tests'][0]['reason']=='native-toolpath-empty' and not evidence['tests'][0]['fits']
verified.clear()
picked,_=fit.select_candidate(fallback,(7,7,3.5),kernel,depth=3,entries=entries,verify=verify)
assert verified==[4], 'Native verification cannot bypass a geometric or entry rejection'
for verifier in (lambda c,t:False,lambda c,t:None):
    try:fit.select_candidate(fallback,(9.525,9.525,4.7625),kernel,depth=3,entries=entries,verify=verifier)
    except fit.GeometryReview:pass
    else:raise AssertionError('Unverified native paths accepted')
print('PASS: native-empty counterbores try the next independently fitting cutter; exhausted and unknown native results fail closed.')

# Native Fusion can throw when an inward offset collapses, rather than return
# an empty body. The failed cutter must not prevent independent later checks.
class CollapsingKernel(AnalyticKernel):
    def offset(self,region,distance):
        if region is not None and min(region[:2])+2*distance<=0:
            raise fit.OffsetFailure('3 : offset compute failed')
        return super().offset(region,distance)
picked,evidence=fit.select_candidate(fallback,(20,6.45,3.225),CollapsingKernel(),depth=6.35,entries=entries)
assert picked['tool']['diameter']==4
assert [t['reason'] for t in evidence['tests'][:2]]==['helical-entry-unresolved']*2
assert all(t['entry']['result']=='offset-failed' and 'centerArea' not in t['entry'] for t in evidence['tests'][:2])
assert evidence['tests'][-1]['entry']['centerArea']>0
try:fit.select_candidate([fallback[-1]],(20,5.9,2.95),CollapsingKernel(),depth=6.35,entries=entries)
except fit.GeometryReview as error:assert '4 mm: helical-entry-unresolved' in str(error)
else:raise AssertionError('An unresolved entry must never become the selected tool')
picked,evidence=fit.select_candidate(fallback,(20,5.9,2.95),CollapsingKernel(),depth=3)
assert picked['tool']['diameter']==5
assert evidence['tests'][0]==dict(tool=3,diameter=6,fits=False,reason='clearing-offset-unresolved',
                                offset=dict(result='offset-failed',phase='tool-center'))
assert evidence['tests'][-1]['residualArea']<=evidence['tests'][-1]['tolerance']
try:fit.select_candidate(fallback,(20,5.9,2.95),CollapsingKernel(),depth=6.35,entries=entries)
except fit.CutterFitRejected as error:
    assert '6 mm: clearing-offset-unresolved (tool-center)' in str(error)
    assert '5 mm: helical-entry-unresolved' in str(error) and '4 mm: helical-entry-unresolved' in str(error)
else:raise AssertionError('Unresolved clearing/entry must never become a fit')

# Restoring a tool-centre offset can fail too (including exterior closing).
class RestorationFailure(AnalyticKernel):
    def offset(self,region,distance):
        if distance==3:raise fit.OffsetFailure('restoration failed')
        return super().offset(region,distance)
picked,evidence=fit.select_candidate(candidates,(30,12,3.5),RestorationFailure(),depth=3,entries=entries)
assert picked['tool']['diameter']==5
assert evidence['tests'][0]['offset']['phase']=='restoration'
assert evidence['tests'][-1]['entry']['centerArea']>0
picked,evidence=fit.select_candidate(candidates,(30,12,3.5),RestorationFailure(),outside=True)
assert picked['tool']['diameter']==5
assert evidence['tests'][0]['offset']['phase']=='tool-center'
# A common target cannot be bypassed by selecting another cutter.
try:fit.select_candidate(fallback,(20,5.9,2.95),CollapsingKernel(),allowance=3)
except fit.OffsetFailure:pass
else:raise AssertionError('Uncomputable allowance geometry must remain fatal')
print('PASS: native-style clearing/restoration/entry failures reject candidates independently; no unknown fit/area is accepted, allowance and malformed geometry still stop.')

# New recipes authorize one quarter-diameter helix only after normal trials.
native_entries={key:dict(value,taper=math.radians(1)) for key,value in entries.items()}
picked,evidence=fit.select_candidate(fallback,(20,5.6,2.8),CollapsingKernel(),depth=5,
                                     entries=native_entries,entry_fallback=fit.ENTRY_FALLBACK)
assert picked['tool']['diameter']==4 and len(evidence['tests'])==4
assert not any(t['fits'] for t in evidence['tests'][:-1])
assert evidence['tests'][-1]['entry']['minimumDiameter']==1
assert evidence['tests'][-1]['entry']['fallback']==fit.ENTRY_FALLBACK
assert 5.17<evidence['tests'][-1]['entry']['sweptDiameter']<5.18
assert native_entries[1]['minimumDiameter']==2  # source remains frozen
picked,evidence=fit.select_candidate(fallback,(20,8,4),kernel,depth=5,
                                     entries=native_entries,entry_fallback=fit.ENTRY_FALLBACK)
assert picked['tool']['diameter']==5 and len(evidence['tests'])==2
for region in ((20,5,2.5),(20,3.9,1.95),(20,5.6,0)):
    try:fit.select_candidate(fallback,region,CollapsingKernel(),depth=5,entries=native_entries,entry_fallback=fit.ENTRY_FALLBACK)
    except fit.CutterFitRejected:pass
    else:raise AssertionError('Fallback must still pass actual entry and clearing')
for options in (dict(depth=13),dict(depth=5,entries=tapered),dict(depth=5,allowance=.5)):
    try:fit.select_candidate(fallback,(20,5.6,2.8),CollapsingKernel(),entry_fallback=fit.ENTRY_FALLBACK,**dict(dict(entries=native_entries),**options))
    except fit.CutterFitRejected:pass
    else:raise AssertionError('Fallback must preserve flute, taper and allowance limits')
print('PASS: explicit 4 mm small-helix fallback, normal preference first, immutable source and independent reach/clearing/taper/allowance limits.')

# 0.9.0 quarter-helix-v1: retry the SMALLEST candidate with a quarter of its diameter.
assert fit.QUARTER_HELIX_FALLBACK=='quarter-helix-v1' and fit.ENTRY_FALLBACK=='4mm-quarter-helix-v1'
big=[{'tool':{'number':8,'diameter':8,'fluteLength':12}},{'tool':{'number':6,'diameter':6,'fluteLength':12}}]
big_entries={c['tool']['number']:dict(minimumDiameter=c['tool']['diameter']*.5,taper=0) for c in big}
picked,evidence=fit.select_candidate(big,(20,8,4),kernel,depth=6,entries=big_entries,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert picked['tool']['diameter']==6 and len(evidence['tests'])==3
assert [t['fits'] for t in evidence['tests']]==[False,False,True]
assert evidence['tests'][1]['reason']=='helical-entry-clearance' and evidence['tests'][1]['entry']['minimumDiameter']==3
assert evidence['tests'][-1]['entry']==dict(minimumDiameter=1.5,taper=0,fallback='quarter-helix-v1',sweptDiameter=7.5,centerArea=evidence['tests'][-1]['entry']['centerArea'])
assert evidence['tests'][-1]['entry']['centerArea']>0 and big_entries[6]['minimumDiameter']==3
# Unresolved entry offsets qualify too; the old mode has no 4 mm cutter here and never retries.
picked,evidence=fit.select_candidate(big,(20,8,4),CollapsingKernel(),depth=6,entries=big_entries,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert picked['tool']['diameter']==6 and evidence['tests'][1]['reason']=='helical-entry-unresolved'
for mode in (None,fit.ENTRY_FALLBACK):
    try:fit.select_candidate(big,(20,8,4),kernel,depth=6,entries=big_entries,entry_fallback=mode)
    except fit.CutterFitRejected as error:assert '(small helix)' not in str(error)
    else:raise AssertionError('Only quarter-helix-v1 may retry a cutter other than 4 mm')
# The smallest cutter is chosen by diameter, not by position; inch sizes give exact quarters.
inch=[{'tool':{'number':2,'diameter':3.175,'fluteLength':12}},{'tool':{'number':1,'diameter':6.35,'fluteLength':12}}]
inch_entries={c['tool']['number']:dict(minimumDiameter=c['tool']['diameter']*.5,taper=0) for c in inch}
picked,evidence=fit.select_candidate(inch,(20,4.5,2.25),kernel,depth=6,entries=inch_entries,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert picked['tool']['number']==2 and len(evidence['tests'])==3
assert evidence['tests'][-1]['entry']['minimumDiameter']==0.79375 and evidence['tests'][-1]['entry']['fallback']=='quarter-helix-v1'
# With a 4 mm smallest cutter the new mode gives exactly the old 1 mm retry.
old=fit.select_candidate(fallback,(20,5.6,2.8),CollapsingKernel(),depth=5,entries=native_entries,entry_fallback=fit.ENTRY_FALLBACK)
new=fit.select_candidate(fallback,(20,5.6,2.8),CollapsingKernel(),depth=5,entries=native_entries,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert new[0] is old[0] and new[0]['tool']['diameter']==4 and len(new[1]['tests'])==4
assert new[1]['tests'][-1]['entry']['minimumDiameter']==1 and new[1]['tests'][-1]['entry']['fallback']=='quarter-helix-v1'
assert old[1]['tests'][-1]['entry']['minimumDiameter']==1 and type(old[1]['tests'][-1]['entry']['minimumDiameter']) is int
assert old[1]['tests'][-1]['entry']['fallback']=='4mm-quarter-helix-v1'
assert new[1]['tests'][-1]['entry']['sweptDiameter']==old[1]['tests'][-1]['entry']['sweptDiameter']
assert new[1]['tests'][:-1]==old[1]['tests'][:-1]
# No retry unless that cutter failed on entry and its source minimum is larger than the quarter.
quarter={8:big_entries[8],6:dict(minimumDiameter=1.5,taper=0)}
for region,entry_set,options in (((20,7.4,3.7),quarter,{}),          # source minimum already a quarter
                                 ((20,5,2.5),big_entries,{}),         # 6 mm fails clearing, not entry
                                 ((20,8,0),big_entries,{}),           # sharp corners
                                 ((20,7.4,3.7),big_entries,{}),       # even 1.5 mm cannot enter
                                 ((20,8,4),big_entries,dict(depth=13)),
                                 ((20,8,4),{k:dict(v,taper=math.radians(5)) for k,v in big_entries.items()},{})):
    try:picked,evidence=fit.select_candidate(big,region,kernel,**dict(dict(depth=6,entries=entry_set,entry_fallback=fit.QUARTER_HELIX_FALLBACK),**options))
    except fit.CutterFitRejected:pass
    else:raise AssertionError('Quarter-helix retry must keep every other limit: '+str(region))
try:fit.select_candidate(big,(20,7.4,3.7),kernel,depth=6,entries=quarter,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
except fit.CutterFitRejected as error:assert '(small helix)' not in str(error)
else:raise AssertionError('A source minimum already at a quarter must not be retried')
# Normal preference first, and never for contours or unknown modes.
picked,evidence=fit.select_candidate(big,(30,20,5),kernel,depth=6,entries=big_entries,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert picked['tool']['diameter']==8 and len(evidence['tests'])==1 and 'fallback' not in evidence['tests'][0]['entry']
picked,evidence=fit.select_candidate(big,(20,8,4),kernel,depth=6,entry_fallback=fit.QUARTER_HELIX_FALLBACK)
assert picked['tool']['diameter']==6 and len(evidence['tests'])==2 and 'entry' not in evidence['tests'][-1]
for mode in ('half-helix-v1','quarter-helix-v2',True):
    try:fit.select_candidate(big,(20,8,4),kernel,depth=6,entries=big_entries,entry_fallback=mode)
    except fit.CutterFitRejected:raise AssertionError('Unknown fallback must not be a cutter rejection')
    except fit.GeometryReview as error:assert str(error)=='Unknown pocket entry fallback'
    else:raise AssertionError('Unknown fallback accepted')
print('PASS: quarter-helix-v1 retries only the smallest cutter with a quarter-diameter helix (6 mm -> 1.5 mm, 3.175 mm -> 0.79375 mm, 4 mm -> 1 mm); 4mm-quarter-helix-v1 is unchanged; clearing, flute, taper and source-minimum limits hold.')
