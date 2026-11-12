"""Shared planar shoulder topology; all Design lengths are centimetres."""
import math
import adsk.core

def items(values):
    return [values.item(i) for i in range(values.count)]

def entity_key(entity):
    occurrence=entity.assemblyContext
    return (occurrence.fullPathName if occurrence else '',entity.body.name,entity.tempId)

def straight_wall(face):
    plane=adsk.core.Plane.cast(face.geometry)
    if plane:return abs(plane.normal.z)<1e-8
    cylinder=adsk.core.Cylinder.cast(face.geometry)
    if not cylinder:return False
    axis=cylinder.axis
    length=math.sqrt(axis.x**2+axis.y**2+axis.z**2)
    return length>0 and abs(axis.z)/length>1-1e-8

def downward_walls(loop,z):
    """An inner floor loop opens below it only when every wall ends at the floor.

    An island's walls rise above the floor and must never be filled for cutter fit.
    Return None for missing, ambiguous, nonvertical or upward walls.
    """
    edges=items(loop.edges)
    if not edges:return None
    result={}
    for edge in edges:
        walls=[f for f in items(edge.faces) if straight_wall(f)
               and abs(f.boundingBox.maxPoint.z-z)<=.001
               and f.boundingBox.minPoint.z<z-.001]
        if len(walls)!=1:return None
        result[entity_key(walls[0])]=walls[0]
    return result

def shoulder_loops(face,top):
    """Identify an upward intermediate floor with openings, not a solid island."""
    plane=adsk.core.Plane.cast(face.geometry)
    if not plane or abs(abs(plane.normal.z)-1)>1e-8:return None
    if plane.normal.z*(-1 if face.isParamReversed else 1)<0:return None
    z=face.boundingBox.minPoint.z
    if not .001<z<top-.001 or abs(face.boundingBox.maxPoint.z-z)>.001:return None
    loops=items(face.loops)
    outer=[loop for loop in loops if loop.isOuter]
    inner=[loop for loop in loops if not loop.isOuter]
    if len(outer)!=1 or not inner:return None
    walls={}
    for loop in inner:
        found=downward_walls(loop,z)
        if not found:return None
        walls.update(found)
    return outer[0],walls
