"""Closed prismatic pockets/cutouts from placed Design CAD (lengths in cm).

Open, stepped, undercut, curved-floor and island-bearing pockets require review.
No Manufacturing Extension is used. Real Fusion execution still needs testing.
"""
import math
import adsk.core
from .feature_fit import GeometryReview

def items(values):
    return [values.item(i) for i in range(values.count)]

def edge_key(edge):
    occurrence=edge.assemblyContext
    return (occurrence.fullPathName if occurrence else '',edge.body.name,edge.tempId)

def circle_diameter(loop):
    """Return mm only for a complete circle, including split arcs."""
    reference=None;length=0
    for edge in items(loop.edges):
        curve=adsk.core.Circle3D.cast(edge.geometry) or adsk.core.Arc3D.cast(edge.geometry)
        if not curve:return None
        values=(curve.center.x,curve.center.y,curve.center.z,curve.radius)
        if not all(math.isfinite(v) for v in values) or curve.radius<=0:
            raise GeometryReview('Invalid circular pocket boundary')
        if reference and any(abs(a-b)>1e-6 for a,b in zip(reference,values)):return None
        if not math.isfinite(edge.length) or edge.length<=0:raise GeometryReview('Invalid circular edge length')
        reference=values;length+=edge.length
    if not reference or abs(length-2*math.pi*reference[3])>1e-5:return None
    return reference[3]*20

def straight_wall(face):
    plane=adsk.core.Plane.cast(face.geometry)
    if plane:return abs(plane.normal.z)<1e-8
    cylinder=adsk.core.Cylinder.cast(face.geometry)
    if not cylinder:return False
    axis=cylinder.axis
    length=math.sqrt(axis.x**2+axis.y**2+axis.z**2)
    return length>0 and abs(axis.z)/length>1-1e-8

def validate_walls(loop,floor,top):
    for edge in items(loop.edges):
        walls=[f for f in items(edge.faces) if straight_wall(f)
               and f.boundingBox.minPoint.z<=floor+.001
               and abs(f.boundingBox.maxPoint.z-top)<=.001]
        if len(walls)!=1:
            raise GeometryReview('Open, stepped or nonvertical pocket wall needs review')

def recognize_pockets(bodies,stock,kernel,bore_max=7.5):
    top=stock['t']/10
    if not math.isfinite(bore_max) or bore_max<=4:raise GeometryReview('Invalid Bore cutoff')
    features=[];seen=set()
    for index,body in enumerate(bodies):
        for candidate in items(body.faces):
            plane=adsk.core.Plane.cast(candidate.geometry)
            if plane:
                if abs(plane.normal.z)>1e-8 and abs(abs(plane.normal.z)-1)>1e-8:
                    raise GeometryReview('Sloped plate faces need manual review')
            elif not straight_wall(candidate):
                raise GeometryReview('Only planar faces and vertical cylindrical walls are supported; review chamfers, tapers or curved floors')
        for face in items(body.faces):
            plane=adsk.core.Plane.cast(face.geometry)
            if not plane or abs(abs(plane.normal.z)-1)>1e-8:continue
            bounds=face.boundingBox;lo,hi=bounds.minPoint.z,bounds.maxPoint.z
            if not all(math.isfinite(v) for v in (lo,hi)) or abs(hi-lo)>.001:
                raise GeometryReview('Invalid horizontal pocket face')
            loops=items(face.loops)
            if abs(lo)<.001:
                candidates=[(loop,True) for loop in loops if not loop.isOuter]
            elif .001<lo<top-.001:
                normal=plane.normal.z*(-1 if face.isParamReversed else 1)
                if normal<0:raise GeometryReview('Undercut or downward pocket floor needs review')
                if len(loops)!=1 or not loops[0].isOuter:
                    raise GeometryReview('Island-bearing or stepped pocket floor needs review')
                candidates=[(loops[0],False)]
            else:continue
            for loop,through in candidates:
                edges=items(loop.edges)
                if not edges:raise GeometryReview('Pocket boundary is empty')
                key=(index,tuple(sorted(edge_key(e) for e in edges)))
                if key in seen:continue
                seen.add(key)
                diameter=circle_diameter(loop)
                # Bore separately reviews too-small/blind/stepped circular holes.
                if diameter is not None and diameter<=bore_max+1e-6:continue
                validate_walls(loop,lo,top)
                region=kernel.region_from_loop(loop) if through else kernel.manager.copy(face)
                kernel.check_plane(region)
                if kernel.area(region)<=0:raise GeometryReview('Pocket has no machinable area')
                features.append(dict(region=region,edges=edges,face=None if through else face,
                                     through=through,automatic=True,depth=(top-lo)*10,
                                     key=str(key),outside=False))
    features.sort(key=lambda f:(f['depth'],f['key']))
    if len(features)>2000:raise GeometryReview('More than 2000 pockets on one sheet')
    return features

def stage_feature(feature,stage):
    result={**feature,'props':{}}
    if feature['through']:
        result.update(selection=('chain',feature['edges']),props={'isReverted':False})
    elif stage=='pocket-roughing':
        result['selection']=('pocket',[feature['face']])
    else:
        import adsk.cam
        result.update(selection=('face',[feature['face']]),
                      props={'sideType':adsk.cam.SideTypes.AlwaysInsideSideType})
    return result

def set_pocket_depth(operation,depth):
    """Never inherit a through-depth for a blind pocket."""
    for name,value in (('topHeight_mode',"'from stock top'"),('topHeight_offset','0 mm'),
                       ('bottomHeight_mode',"'from stock top'"),('bottomHeight_offset',str(-depth)+' mm')):
        parameter=operation.parameters.itemByName(name)
        if not parameter:raise GeometryReview('Pocket source lacks depth parameter: '+name)
        parameter.expression=value
