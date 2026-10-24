"""Check arrangement coordinates independently of Fusion's API/runtime."""
import importlib.util
import itertools
import math
from pathlib import Path
import sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('placement', Path(__file__).resolve().parents[1] / 'fusion/BeanCAM/placement.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
for axes in itertools.permutations(range(3)):
    a, b, c = axes
    sign = 1 if (a, b) in [(0, 1), (1, 2), (2, 0)] else -1
    mn = [-80, 15, -5]
    mx = mn.copy()
    mx[a] += 60
    mx[b] += 30
    mx[c] += 3
    triangles = [[0, 0, 60, 0, 0, 30]]  # triangle minimum differs from box at 45 degrees
    geometry = dict(axes=axes, sign=sign, min=mn, max=mx, w=60, h=30, t=3, triangles=triangles)
    for angle in [0, 15, 45, 90, 180, 270, 345]:
        p = dict(x=22, y=41, rot=angle)
        m = module.placement_matrix(p, geometry)
        transformed = []
        for x, y in [(0, 0), (60, 0), (0, 30)]:
            for z in [0, 3]:
                original = mn.copy()
                original[a] += x
                original[b] += y
                original[c] += z
                transformed.append([sum(m[row*4+i]*original[i]/10 for i in range(3)) + m[row*4+3] for row in range(3)])
        assert math.isclose(min(v[0] for v in transformed), 2.2, abs_tol=1e-8)
        assert math.isclose(min(v[1] for v in transformed), 4.1, abs_tol=1e-8)
        assert math.isclose(min(v[2] for v in transformed), 0, abs_tol=1e-8)
        assert math.isclose(max(v[2] for v in transformed), .3, abs_tol=1e-8)
        det = m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8])
        assert math.isclose(det, 1, abs_tol=1e-8), 'Rotation must not mirror the part'
        # STEP imports may carry both rotation and translation. Generate native
        # coordinates independently by undoing that known import transform.
        for angle2 in (0,37,90):
            c2,s2=math.cos(math.radians(angle2)),math.sin(math.radians(angle2))
            imported=[c2,-s2,0,12,s2,c2,0,-8,0,0,1,19,0,0,0,1]
            combined=module.compose_placement(m,imported)
            for world in ([v/10 for v in mn],[v/10 for v in mx]):
                dx,dy,dz=world[0]-12,world[1]+8,world[2]-19
                native=[c2*dx+s2*dy,-s2*dx+c2*dy,dz]
                actual=[sum(combined[r*4+i]*native[i] for i in range(3))+combined[r*4+3] for r in range(3)]
                expected=[sum(m[r*4+i]*world[i] for i in range(3))+m[r*4+3] for r in range(3)]
                assert all(math.isclose(x,y,abs_tol=1e-8) for x,y in zip(actual,expected))
        lower,upper=module.placed_bounds(p,geometry)
        assert all(math.isclose(v,min(q[i] for q in transformed),abs_tol=1e-8) for i,v in enumerate(lower))
        assert all(math.isclose(v,max(q[i] for q in transformed),abs_tol=1e-8) for i,v in enumerate(upper))
        module.validate_bounds(lower,upper,lower,upper,'Valid')
        shifted=[lower[0],lower[1],lower[2]-1]
        try: module.validate_bounds(shifted,upper,lower,upper,'Low part')
        except RuntimeError: pass
        else: raise AssertionError('Part below sheet accepted')
print('PASS: Fusion placement math, 42 axis/rotation combinations; cm conversion, triangle bounds, no reflection.')
print('PASS: 126 imported rotation/translation compositions and actual placement bounds; reject low parts.')
