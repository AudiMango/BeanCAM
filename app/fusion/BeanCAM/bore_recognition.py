"""Recognize complete Z-aligned cylindrical holes; Bore defaults to through stock.

Uses Design BRep geometry only; no Manufacturing Extension is required. Through depth is the user-selected policy, independent of a cylinder segment's
Z span. Tilted bores remain outside this implementation.
"""
import math
import adsk.core
import adsk.fusion
from .plate_geometry import entity_key, shoulder_loops, straight_wall

BORE_MAX_DIAMETER_MM=7.5

class BoreToolFitRejected(RuntimeError):
    pass

class NoBoresFound(RuntimeError):
    """The sheet has no hole in the Bore range; nothing else is wrong."""
    pass

def positive(value):
    return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value) and value>0

def items(collection):
    return [collection.item(i) for i in range(collection.count)]

def recognize_bores(bodies,stock,cutter_diameter=4,bore_max=BORE_MAX_DIAMETER_MM):
    if not positive(cutter_diameter):raise RuntimeError('Unsupported Bore cutter diameter')
    if not positive(bore_max) or bore_max<=cutter_diameter:raise RuntimeError('Invalid Bore cutoff')
    groups={};seen=set();review=[];larger=[]
    for body_index,body in enumerate(bodies):
        upper_walls=set();recessed_walls=set()
        for floor in items(body.faces):
            shoulder=shoulder_loops(floor,stock['t']/10)
            if not shoulder:continue
            outer,lower=shoulder
            recessed_walls.update(lower)
            for edge in items(outer.edges):
                upper_walls.update(entity_key(f) for f in items(edge.faces) if straight_wall(f))
        for face in items(body.faces):
            cylinder=adsk.core.Cylinder.cast(face.geometry)
            if not cylinder:continue
            # A counterbore's upper diameter is a partial-depth pocket, never a
            # through-stock Bore. Keep the smaller throat on the Bore path.
            if entity_key(face) in upper_walls:continue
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
            group=groups.setdefault(key,dict(faces=[],radius=radius,lo=lo,hi=hi,area=0,body=body,body_index=body_index,center=center,counterbored=False))
            group['counterbored'] |= entity_key(face) in recessed_walls
            group['faces'].append(face);group['area']+=face.area
    faces=[];holes=[]
    for group in groups.values():
        radius,lo,hi=group['radius'],group['lo'],group['hi']
        # A concave corner or open cylindrical channel is not a complete hole.
        full_area=2*math.pi*radius*(hi-lo)
        if abs(group['area']-full_area)>max(1e-8,full_area*1e-5):continue
        diameter=radius*20
        if diameter>bore_max+1e-6:
            larger.append(diameter);continue
        if diameter<=cutter_diameter+1e-6:
            raise BoreToolFitRejected('Hole %.3f mm is too small for the %g mm Bore cutter'%(diameter,cutter_diameter))
        bounds=group['body'].boundingBox
        if abs(bounds.minPoint.z)>.005 or abs(bounds.maxPoint.z-stock['t']/10)>.005:
            review.append('Bore body does not span the reviewed stock thickness');continue
        faces.extend(group['faces'])
        # Centre in work mm (the WCS is the lower-left stock top; XY match the design).
        holes.append(dict(diameter=diameter,depth=stock['t'],cylinderZ=[lo*10,hi*10],
                          x=group['center'].x*10,y=group['center'].y*10,model=group['body_index'],
                          **({'counterbored':True} if group['counterbored'] else {})))
    if review:raise RuntimeError('Bore recognition needs review: '+'; '.join(review))
    return dict(faces=faces,holes=holes,larger=larger)

def assign_bores(operation,bodies,stock,allowed_diameters=(4,),bore_max=BORE_MAX_DIAMETER_MM):
    diameter=operation.tool.parameters.itemByName('tool_diameter')
    size=diameter.value.value*10 if diameter else math.nan
    matching=[d for d in allowed_diameters if abs(size-d)<=.001]
    if len(matching)!=1:
        raise RuntimeError('Bore recognition requires an approved cutter')
    flute=operation.tool.parameters.itemByName('tool_fluteLength')
    if not flute or flute.value.value*10+0.001<stock['t']:
        raise BoreToolFitRejected('Bore cutter flute length is shorter than the stock')
    recognition=recognize_bores(bodies,stock,matching[0],bore_max)
    if not recognition['faces']:
        raise NoBoresFound('No supported through bores above %g mm and up to %g mm found; review screw workholding'%(matching[0],bore_max))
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
    # Explicit through depth: do not inherit the selected face's shorter extent.
    for name,expression in (('topHeight_mode',"'from stock top'"),
                            ('topHeight_offset','0 mm'),
                            ('bottomHeight_mode',"'from stock top'"),
                            ('bottomHeight_offset',str(-stock['t'])+' mm')):
        parameter=operation.parameters.itemByName(name)
        if not parameter:raise RuntimeError('Bore source lacks through-depth parameter: '+name)
        parameter.expression=expression
    return recognition
