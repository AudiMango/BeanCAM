"""Closed prismatic pockets/cutouts from placed Design CAD (lengths in cm).

Open, undercut, curved-floor and island-bearing pockets require review.
No Manufacturing Extension is used. Real Fusion execution still needs testing.
"""
import math
import adsk.core
import adsk.fusion
import adsk.cam
from .feature_fit import GeometryReview
from .plate_geometry import straight_wall, entity_key, downward_walls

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

def validate_walls(loop,floor,top,openings=None):
    for edge in items(loop.edges):
        walls=[f for f in items(edge.faces) if straight_wall(f)
               and f.boundingBox.minPoint.z<=floor+.001
               and f.boundingBox.maxPoint.z>floor+.001
               and (abs(f.boundingBox.maxPoint.z-top)<=.001
                    or (openings is not None and entity_key(f) in openings))]
        if len(walls)!=1:
            raise GeometryReview('Open, stepped or nonvertical pocket wall needs review')

def bore_transition(face,body,top,bore_max,bore_cutter=4):
    """A stock-surface cone connected to a complete Bore-size through throat.

    This classifies existing CAD only; the cone itself is not a machining stage.
    """
    cone=adsk.core.Cone.cast(face.geometry)
    if not cone:return False
    axis=cone.axis
    length=math.sqrt(axis.x**2+axis.y**2+axis.z**2)
    if not length or abs(axis.z)/length<1-1e-8:return False
    bounds=face.boundingBox
    bottom=abs(bounds.minPoint.z)<.001
    upper=abs(bounds.maxPoint.z-top)<.001
    if bottom==upper:return False
    loops=items(face.loops)
    if len(loops)!=2 or any(circle_diameter(loop) is None for loop in loops):return False
    for loop in loops:
        diameter=circle_diameter(loop)
        if not bore_cutter<diameter<=bore_max+1e-6:continue
        for edge in items(loop.edges):
            for neighbor in items(edge.faces):
                cylinder=adsk.core.Cylinder.cast(neighbor.geometry)
                if not cylinder or not straight_wall(neighbor):continue
                b=neighbor.boundingBox
                seam=bounds.maxPoint.z if bottom else bounds.minPoint.z
                if abs((b.minPoint.z if bottom else b.maxPoint.z)-seam)>.001:continue
                if abs((b.maxPoint.z if bottom else b.minPoint.z)-(top if bottom else 0))>.001:continue
                if abs(cylinder.radius*20-diameter)>.001:continue
                center=adsk.core.Point3D.create(cylinder.origin.x,cylinder.origin.y,(b.minPoint.z+b.maxPoint.z)/2)
                if body.pointContainment(center)==adsk.fusion.PointContainment.PointOutsidePointContainment:
                    return True
    return False

def recognize_pockets(bodies,stock,kernel,bore_max=7.5,bore_cutter=4):
    """bore_cutter (mm) is the Bore stage's cutter: holes above it up to bore_max are bored."""
    top=stock['t']/10
    if (not math.isfinite(bore_max) or not math.isfinite(bore_cutter) or bore_cutter<=0
            or bore_max<=bore_cutter):raise GeometryReview('Invalid Bore cutoff')
    features=[];seen=set()
    for index,body in enumerate(bodies):
        bore_transition_edges=set()
        for candidate in items(body.faces):
            plane=adsk.core.Plane.cast(candidate.geometry)
            if plane:
                if abs(plane.normal.z)>1e-8 and abs(abs(plane.normal.z)-1)>1e-8:
                    raise GeometryReview('Sloped plate faces need manual review')
            elif not straight_wall(candidate):
                if bore_transition(candidate,body,top,bore_max,bore_cutter):
                    bore_transition_edges.update(edge_key(e) for loop in items(candidate.loops) for e in items(loop.edges))
                    continue
                b=candidate.boundingBox
                raise GeometryReview('Unsupported plate face %s: %s, Z %.4f..%.4f mm; only planar faces and vertical cylindrical walls currently supported'
                                     %(candidate.tempId,getattr(candidate.geometry,'objectType',type(candidate.geometry).__name__),b.minPoint.z*10,b.maxPoint.z*10))
        # Walk from stock top downward. A deeper wall may stop at a previously
        # verified opening in a shallower floor, never at an unreviewed step.
        openings=set()
        for face in sorted(items(body.faces),key=lambda f:-f.boundingBox.minPoint.z):
            plane=adsk.core.Plane.cast(face.geometry)
            if not plane or abs(abs(plane.normal.z)-1)>1e-8:continue
            bounds=face.boundingBox;lo,hi=bounds.minPoint.z,bounds.maxPoint.z
            if not all(math.isfinite(v) for v in (lo,hi)) or abs(hi-lo)>.001:
                raise GeometryReview('Invalid horizontal pocket face')
            loops=items(face.loops)
            boundary_only=False
            lower_walls=set()
            if abs(lo)<.001:
                candidates=[(loop,True) for loop in loops if not loop.isOuter]
            elif .001<lo<top-.001:
                normal=plane.normal.z*(-1 if face.isParamReversed else 1)
                if normal<0:raise GeometryReview('Undercut or downward pocket floor needs review')
                outer=[loop for loop in loops if loop.isOuter]
                if len(outer)!=1:raise GeometryReview('Pocket floor needs one outer boundary')
                for inner in (loop for loop in loops if not loop.isOuter):
                    walls=downward_walls(inner,lo)
                    if not walls:raise GeometryReview('Island-bearing or unsupported pocket floor needs review')
                    lower_walls.update(walls)
                boundary_only=bool(lower_walls)
                candidates=[(outer[0],False)]
            else:continue
            for loop,through in candidates:
                edges=items(loop.edges)
                if not edges:raise GeometryReview('Pocket boundary is empty')
                if through and all(edge_key(e) in bore_transition_edges for e in edges):continue
                key=(index,tuple(sorted(edge_key(e) for e in edges)))
                if key in seen:continue
                seen.add(key)
                diameter=circle_diameter(loop)
                # Bore separately reviews too-small/blind/stepped circular holes.
                if diameter is not None and diameter<=bore_max+1e-6 and not boundary_only:continue
                validate_walls(loop,lo,top,openings)
                # Open space below the floor is available to the cutter at this
                # depth. Fit and CAM use the entire outer opening, not its narrow
                # annular material ring. Each lower level is machined separately.
                region=kernel.region_from_loop(loop) if through or boundary_only else kernel.manager.copy(face)
                kernel.check_plane(region)
                if kernel.area(region)<=0:raise GeometryReview('Pocket has no machinable area')
                features.append(dict(region=region,edges=edges,face=None if through else face,
                                     through=through,boundaryOnly=boundary_only,automatic=True,depth=(top-lo)*10,
                                     key=str(key),outside=False))
            openings.update(lower_walls)
    features.sort(key=lambda f:(f['depth'],f['key']))
    if len(features)>2000:raise GeometryReview('More than 2000 pockets on one sheet')
    return features

def stage_feature(feature,stage):
    result={**feature,'props':{}}
    if feature['through'] or feature.get('boundaryOnly'):
        if stage=='pocket-roughing':
            result.update(selection=('pocket-sketch',feature['edges']),props={
                'sideType':adsk.cam.SideTypes.AlwaysInsideSideType,
                'loopType':adsk.cam.LoopTypes.OnlyOutsideLoops})
        else:
            # Explicit side: a raw edge chain's direction (and so Fusion's
            # left/right compensation side) depends on stored edge directions.
            result.update(selection=('contour-sketch',feature['edges']),props={
                'sideType':adsk.cam.SideTypes.AlwaysInsideSideType,
                'loopType':adsk.cam.LoopTypes.OnlyOutsideLoops})
    elif stage=='pocket-roughing':
        result['selection']=('pocket',[feature['face']])
    else:
        result.update(selection=('face',[feature['face']]),
                      props={'sideType':adsk.cam.SideTypes.AlwaysInsideSideType})
    return result

def recognize_outside(bodies,stock,kernel):
    features=[]
    for index,body in enumerate(bodies):
        candidates=[]
        for face in items(body.faces):
            plane=adsk.core.Plane.cast(face.geometry)
            b=face.boundingBox
            if not plane or abs(abs(plane.normal.z)-1)>1e-8 or abs(b.minPoint.z)>.001 or abs(b.maxPoint.z)>.001:continue
            candidates.extend(loop for loop in items(face.loops) if loop.isOuter)
        if len(candidates)!=1:raise GeometryReview('Outside contour needs one closed bottom outer loop per plate')
        loop=candidates[0];edges=items(loop.edges)
        if not edges:raise GeometryReview('Outside contour is empty')
        validate_walls(loop,0,stock['t']/10)
        region=kernel.region_from_loop(loop);kernel.check_plane(region)
        if kernel.area(region)<=0:raise GeometryReview('Outside contour has no enclosed area')
        # Never rely on chain direction for the cutting side: edge directions
        # vary between STEP files and reverse when a plate is turned feature-up.
        features.append(dict(region=region,selection=('contour-sketch',edges),props={
                                 'sideType':adsk.cam.SideTypes.AlwaysOutsideSideType,
                                 'loopType':adsk.cam.LoopTypes.OnlyOutsideLoops},
                             key=str((index,'outside',tuple(sorted(edge_key(e) for e in edges)))),
                             automatic=True,outside=True,depth=stock['t']))
    return features

def set_pocket_depth(operation,depth):
    """Never inherit a through-depth for a blind pocket."""
    for name,value in (('topHeight_mode',"'from stock top'"),('topHeight_offset','0 mm'),
                       ('bottomHeight_mode',"'from stock top'"),('bottomHeight_offset',str(-depth)+' mm')):
        parameter=operation.parameters.itemByName(name)
        if not parameter:raise GeometryReview('Pocket source lacks depth parameter: '+name)
        parameter.expression=value
