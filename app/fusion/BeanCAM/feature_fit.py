"""Feature-level cutter selection using temporary Fusion B-rep offsets.

No bounding-box fit inference, local tool libraries or Manufacturing Extension.
The actual CAD kernel is only available in Fusion; tests inject a kernel adapter.
"""
import math

class GeometryReview(ValueError):
    pass

def select_candidate(candidates, region, kernel, outside=False, allowance=0, depth=0):
    """Opening tests internal access; closing tests exterior access.

    Input dimensions are mm; the kernel adapter owns conversion to Fusion cm.
    An uncomputable offset raises GeometryReview; it is never treated as proof
    that a smaller cutter fits. A valid but empty offset is a non-fitting cutter.
    """
    target=kernel.offset(region,allowance if outside else -allowance) if allowance else region
    if target is None: raise GeometryReview('Radial allowance leaves no machinable feature')
    area=kernel.area(target)
    if not math.isfinite(area) or area<=0: raise GeometryReview('Invalid planar feature area')
    tests=[]
    for candidate in candidates:
        tool=candidate['tool'];diameter=tool['diameter']
        if depth>tool['fluteLength']+0.001:
            tests.append(dict(tool=tool['number'],diameter=diameter,fits=False,reason='flute-length'))
            continue
        radius=diameter/2
        offset=kernel.offset(target,radius if outside else -radius)
        restored=kernel.offset(offset,-radius if outside else radius) if offset is not None else None
        residual=abs(kernel.area(restored)-area) if restored is not None else area
        # An area comparison is numerical, not a machining safety certificate.
        tolerance=max(0.00001,area*1e-9)  # mm²
        fits=restored is not None and residual<=tolerance
        tests.append(dict(tool=tool['number'],diameter=diameter,fits=fits,residualArea=residual,tolerance=tolerance))
        if fits:
            return candidate,dict(method='fusion-planar-offset-v1',outside=outside,allowance=allowance,depth=depth,area=area,tests=tests)
    raise GeometryReview('No permitted cutter fits this selected feature; review its width, corners and cutting depth')
