"""First recognition stage: complete, Z-aligned cylindrical through holes.

Uses Design BRep geometry only; no Manufacturing Extension is required. Blind,
stepped and tilted bores need review in this first implementation.
"""
import math
import adsk.core
import adsk.fusion

BORE_MAX_DIAMETER_MM=7.5

def items(collection):
    return [collection.item(i) for i in range(collection.count)]

def recognize_bores(bodies,stock):
    groups={};seen=set();review=[];larger=[]
    for body_index,body in enumerate(bodies):
        for face in items(body.faces):
            cylinder=adsk.core.Cylinder.cast(face.geometry)
            if not cylinder:continue
            axis=cylinder.axis
            length=math.sqrt(axis.x**2+axis.y**2+axis.z**2)
            if not length or abs(axis.z)/length<1-1e-8:continue
            bounds=face.boundingBox
            lo,hi=bounds.minPoint.z,bounds.maxPoint.z
            radius=cylinder.radius
            if not all(math.isfinite(v) for v in (lo,hi,radius)) or radius<=0 or hi-lo<=1e-7:
                raise RuntimeError('Invalid cylindrical face geometry')
            center=adsk.core.Point3D.create(cylinder.origin.x,cylinder.origin.y,(lo+hi)/2)
            if body.pointContainment(center)!=adsk.fusion.PointContainment.PointOutsidePointContainment:
                continue  # External bosses are not holes.
            key=(body_index,round(center.x,7),round(center.y,7),round(radius,7),round(lo,7),round(hi,7))
            face_key=(body_index,face.tempId)
            if face_key in seen:continue
            seen.add(face_key)
            if not math.isfinite(face.area) or face.area<=0:raise RuntimeError('Invalid cylindrical face area')
            group=groups.setdefault(key,dict(faces=[],radius=radius,lo=lo,hi=hi,area=0))
            group['faces'].append(face);group['area']+=face.area
    faces=[];holes=[]
    for group in groups.values():
        radius,lo,hi=group['radius'],group['lo'],group['hi']
        # A concave corner or open cylindrical channel is not a complete hole.
        full_area=2*math.pi*radius*(hi-lo)
        if abs(group['area']-full_area)>max(1e-8,full_area*1e-5):continue
        diameter=radius*20
        if diameter>BORE_MAX_DIAMETER_MM+1e-6:
            larger.append(diameter);continue
        if diameter<=4.0+1e-6:
            review.append('Hole %.3f mm is too small for the 4 mm Bore cutter'%diameter);continue
        if abs(lo)>.005 or abs(hi-stock['t']/10)>.005:
            review.append('Blind or stepped bore %.3f mm needs depth/access review'%diameter);continue
        faces.extend(group['faces']);holes.append(dict(diameter=diameter,depth=(hi-lo)*10))
    if review:raise RuntimeError('Bore recognition needs review: '+'; '.join(review))
    return dict(faces=faces,holes=holes,larger=larger)

def assign_bores(operation,bodies,stock):
    diameter=operation.tool.parameters.itemByName('tool_diameter')
    if not diameter or abs(diameter.value.value*10-4)>.001:
        raise RuntimeError('Bore recognition requires the configured 4 mm tool')
    flute=operation.tool.parameters.itemByName('tool_fluteLength')
    if not flute or flute.value.value*10+0.001<stock['t']:
        raise RuntimeError('Bore cutter flute length is shorter than the stock')
    recognition=recognize_bores(bodies,stock)
    if not recognition['faces']:
        raise RuntimeError('No supported through bores above 4 mm and up to 7.5 mm found; larger holes require Adaptive and finishing')
    mode=operation.parameters.itemByName('holeMode')
    if mode:mode.expression="'selection-faces'"
    same=operation.parameters.itemByName('selectSameDiameter')
    if same:same.expression='false'
    target=None
    for name in ('circularFaces','holeFaces'):
        candidate=operation.parameters.itemByName(name)
        if candidate and hasattr(candidate.value,'value'):
            target=candidate.value;break
    if target is None:raise RuntimeError('Fusion Bore face-selection parameter is unavailable; inspect circularFaces/holeFaces')
    target.value=recognition['faces']
    if len(target.value)!=len(recognition['faces']):
        raise RuntimeError('Fusion did not retain all recognized Bore faces')
    return recognition
