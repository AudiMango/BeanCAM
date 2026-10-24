"""Pure placement math shared with the Fusion runner; lengths in the API are cm."""
import math


def compose_placement(layout, imported):
    """Map native component -> STEP world -> reviewed sheet (row-major)."""
    return [sum(layout[r*4+k]*imported[k*4+c] for k in range(4))
            for r in range(4) for c in range(4)]


def placed_bounds(placement, geometry):
    angle=math.radians(placement['rot'])
    co,si=math.cos(angle),math.sin(angle)
    points=[(t[i],t[i+1]) for t in geometry.get('triangles',[]) for i in range(0,6,2)]
    if not points:
        points=[(0,0),(geometry['w'],0),(0,geometry['h']),(geometry['w'],geometry['h'])]
    xs=[x*co-y*si for x,y in points];ys=[x*si+y*co for x,y in points]
    return ([placement['x']/10,placement['y']/10,0],
            [(placement['x']+max(xs)-min(xs))/10,
             (placement['y']+max(ys)-min(ys))/10,geometry['t']/10])


def validate_bounds(actual_min,actual_max,expected_min,expected_max,label):
    # Meshed browser bounds can differ slightly from exact CAD extrema.
    if any(not math.isfinite(a) or abs(a-b)>.005
           for a,b in zip(list(actual_min)+list(actual_max),list(expected_min)+list(expected_max))):
        raise RuntimeError(label+' bounds differ (cm): expected '+str((expected_min,expected_max))+
                           '; actual '+str((actual_min,actual_max)))


def placement_matrix(placement, geometry):
    a, b, c = geometry['axes']
    sign = geometry['sign']
    mn, mx = geometry['min'], geometry['max']
    angle = math.radians(placement['rot'])
    co, si = math.cos(angle), math.sin(angle)
    points = [(t[i], t[i + 1]) for t in geometry.get('triangles', []) for i in range(0, 6, 2)]
    if not points:
        points = [(0, 0), (geometry['w'], 0), (0, geometry['h']), (geometry['w'], geometry['h'])]
    min_x = min(x * co - y * si for x, y in points)
    min_y = min(x * si + y * co for x, y in points)
    rows = [[0.0] * 4 for _ in range(4)]
    rows[3][3] = 1.0
    rows[0][a], rows[0][b] = co, -si
    rows[1][a], rows[1][b] = si, co
    rows[2][c] = sign
    rows[0][3] = (placement['x'] - min_x - co * mn[a] + si * mn[b]) / 10
    rows[1][3] = (placement['y'] - min_y - si * mn[a] - co * mn[b]) / 10
    rows[2][3] = (-mn[c] if sign == 1 else mx[c]) / 10
    return [value for row in rows for value in row]
