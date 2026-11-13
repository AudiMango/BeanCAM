"""Feature-level cutter selection using temporary Fusion B-rep offsets.

No bounding-box fit inference, local tool libraries or Manufacturing Extension.
The actual CAD kernel is only available in Fusion; tests inject a kernel adapter.
"""
import math

ENTRY_FALLBACK = '4mm-quarter-helix-v1'
QUARTER_HELIX_FALLBACK = 'quarter-helix-v1'
ENTRY_FALLBACKS = (ENTRY_FALLBACK, QUARTER_HELIX_FALLBACK)

class GeometryReview(ValueError):
    pass

class OffsetFailure(GeometryReview):
    """The CAD kernel could not compute an offset; this is not an empty region."""
    pass

class CutterFitRejected(GeometryReview):
    """No offered cutter passed the candidate-specific fit checks."""
    pass

def fallback_entry(mode, candidates):
    """The one retry a frozen mode authorizes: (candidate, minimum helix mm) or None.

    4mm-quarter-helix-v1: the 4 mm candidate with a 1 mm minimum helix.
    quarter-helix-v1: the smallest-diameter candidate with a quarter of its diameter.
    """
    if mode==ENTRY_FALLBACK:
        four=next((c for c in candidates if c['tool']['diameter']==4),None)
        return (four,1) if four else None
    if mode==QUARTER_HELIX_FALLBACK:
        if not candidates:return None
        smallest=min(candidates,key=lambda c:c['tool']['diameter'])
        return smallest,smallest['tool']['diameter']/4
    raise GeometryReview('Unknown pocket entry fallback')

def select_candidate(candidates, region, kernel, outside=False, allowance=0, depth=0, entries=None, entry_fallback=None, verify=None):
    """Opening tests internal access; closing tests exterior access.

    Input dimensions are mm; the kernel adapter owns conversion to Fusion cm.
    Uncomputable source/allowance geometry stops. Cutter-dependent clearing or
    entry offsets reject only that candidate; every later cutter is checked anew.
    Unknown geometry is never a measured empty region or a verified fit.
    """
    if entry_fallback not in (None,)+ENTRY_FALLBACKS:raise GeometryReview('Unknown pocket entry fallback')
    if verify is not None and (outside or entries is None):raise GeometryReview('Native counterbore verification requires pocket entry checks')
    target=kernel.offset(region,allowance if outside else -allowance) if allowance else region
    if target is None: raise GeometryReview('Radial allowance leaves no machinable feature')
    area=kernel.area(target)
    if not math.isfinite(area) or area<=0: raise GeometryReview('Invalid planar feature area')
    tests=[]
    # New frozen recipes may authorize one bounded retry after every ordinary
    # candidate. Older snapshots and other cutters keep their source minimum.
    rule=fallback_entry(entry_fallback,candidates) if entry_fallback and entries is not None and not outside else None
    retry=[rule[0]] if rule else []
    for index,candidate in enumerate(list(candidates)+retry):
        tool=candidate['tool'];diameter=tool['diameter']
        fallback=index==len(candidates)
        if fallback:
            prior=tests[candidates.index(candidate)]
            if prior.get('reason') not in ('helical-entry-clearance','helical-entry-unresolved') or entries[tool['number']]['minimumDiameter']<=rule[1]:
                continue
        if depth>tool['fluteLength']+0.001:
            tests.append(dict(tool=tool['number'],diameter=diameter,fits=False,reason='flute-length'))
            continue
        radius=diameter/2
        phase='tool-center'
        try:
            offset=kernel.offset(target,radius if outside else -radius)
            phase='restoration'
            restored=kernel.offset(offset,-radius if outside else radius) if offset is not None else None
        except OffsetFailure:
            tests.append(dict(tool=tool['number'],diameter=diameter,fits=False,
                              reason='clearing-offset-unresolved',
                              offset=dict(result='offset-failed',phase=phase)))
            continue
        residual=abs(kernel.area(restored)-area) if restored is not None else area
        # An area comparison is numerical, not a machining safety certificate.
        tolerance=max(0.00001,area*1e-9)  # mm²
        fits=restored is not None and residual<=tolerance
        evidence=dict(tool=tool['number'],diameter=diameter,fits=fits,residualArea=residual,tolerance=tolerance)
        if fits and not outside and entries is not None:
            entry=entries[tool['number']]
            if fallback:entry=dict(entry,minimumDiameter=rule[1],fallback=entry_fallback)
            # Lengths are mm, angle radians. Taper across the entire depth still
            # has to fit, including on the explicitly authorized small-helix retry.
            swept=diameter+entry['minimumDiameter']+2*depth*math.tan(entry['taper'])
            try: center=kernel.offset(target,-swept/2)
            except OffsetFailure:
                evidence.update(fits=False,reason='helical-entry-unresolved',
                                entry=dict(**entry,sweptDiameter=swept,result='offset-failed'))
                tests.append(evidence)
                continue
            entry_area=kernel.area(center) if center is not None else 0
            fits=entry_area>0.00001
            evidence.update(fits=fits,entry=dict(**entry,sweptDiameter=swept,centerArea=entry_area))
            if not fits:evidence['reason']='helical-entry-clearance'
        if fits and verify is not None:
            valid=verify(candidate,evidence)
            if type(valid) is not bool:raise GeometryReview('Unknown native counterbore toolpath result')
            evidence['nativeToolpath']='valid' if valid else 'empty'
            if not valid:evidence.update(fits=False,reason='native-toolpath-empty');fits=False
        tests.append(evidence)
        if fits:
            return candidate,dict(method='fusion-planar-offset-v1',outside=outside,allowance=allowance,depth=depth,area=area,tests=tests,
                                  **({'nativeToolpath':'counterbore-v1'} if verify is not None else {}))
    reason=' including its minimum helical entry' if entries is not None else ''
    details='; '.join('%g mm%s: %s%s'%(test['diameter'],' (small helix)' if test.get('entry',{}).get('fallback') else '',test.get('reason','clearing fit rejected'),
                                  ' ('+test['offset']['phase']+')' if 'offset' in test else '') for test in tests)
    raise CutterFitRejected('No permitted cutter has verified fit'+reason+' ('+details+'); review its width, corners and cutting depth')
