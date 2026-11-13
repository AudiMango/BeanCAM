"""Bridge resolved CAM selections to exact planar B-rep regions and split ops.

Closed horizontal BRepFace/BRepLoop selections are supported. Sketch-only, open,
nonplanar or ambiguous selections fail explicitly rather than dropping features.
"""
import copy
import hashlib
import json
import math
import os
import time
import adsk.core
import adsk.fusion
import adsk.cam
from .feature_fit import select_candidate, fallback_entry, GeometryReview, OffsetFailure, CutterFitRejected, ENTRY_FALLBACK, QUARTER_HELIX_FALLBACK
from .profiles import patch_template
from .output import operation_name
from .pocket_recognition import recognize_pockets, recognize_outside, stage_feature, set_pocket_depth

def items(collection):
    return [collection.item(i) for i in range(collection.count)]

def edge_key(edge):
    occurrence=edge.assemblyContext
    return (occurrence.fullPathName if occurrence else '',edge.body.name,edge.tempId)

def same_edge_selection(expected,resolved):
    source={edge_key(e) for e in expected};matched=set()
    for edge in resolved:
        key=edge_key(edge)
        candidates=[s for s in source if s[1:]==key[1:] and
                    (s[0]==key[0] or (s[0] and key[0].endswith('+'+s[0])))]
        if len(candidates)!=1:return False
        matched.add(candidates[0])
    return matched==source

class FusionKernel:
    def __init__(self):
        self.manager=adsk.fusion.TemporaryBRepManager.get()
        self.normal=adsk.core.Vector3D.create(0,0,1)

    def area(self,region):
        value=region.area*100  # cm² → mm²
        if not math.isfinite(value) or value<0:raise GeometryReview('Invalid CAD kernel area')
        return value

    def wire_body(self,loop):
        body=self.manager.copy(loop)
        if not body or body.wires.count!=1 or not body.wires.item(0).isPlanar:
            raise GeometryReview('Expected a single closed planar CAD loop')
        return body

    def region_from_loop(self,loop):
        body=self.manager.createFaceFromPlanarWires([self.wire_body(loop)])
        if not body: raise GeometryReview('Cannot construct closed contour region')
        self.check_plane(body)
        return body

    def check_plane(self,body):
        for face in items(body.faces):
            plane=adsk.core.Plane.cast(face.geometry)
            if not plane or not plane.normal.isParallelTo(self.normal):
                raise GeometryReview('Only horizontal planar plate features are supported')

    def offset(self,region,distance):
        if region is None:return None
        if not distance:return self.manager.copy(region)
        self.check_plane(region)
        bodies=[]
        for face in items(region.faces):
            for loop in items(face.loops):
                wire_body=self.wire_body(loop)
                wire=wire_body.wires.item(0)
                original=self.manager.createFaceFromPlanarWires([wire_body])
                if not original:raise GeometryReview('Cannot measure source loop')
                # Outer loops grow when a region grows; island holes shrink.
                grow=(distance>0)==loop.isOuter
                alternatives=[];failures=[]
                for sign in (-1,1):
                    try:
                        shifted=wire.offsetPlanarWire(self.normal,sign*abs(distance)/10,adsk.fusion.OffsetCornerTypes.CircularOffsetCornerType)
                        if not shifted:continue
                        measured=self.manager.createFaceFromPlanarWires([shifted])
                    except RuntimeError as error:
                        failures.append(str(error));continue
                    if not measured:
                        failures.append('Cannot construct offset loop region');continue
                    delta=measured.area-original.area
                    if (grow and delta>1e-10) or (not grow and delta < -1e-10):
                        alternatives.append((measured.area,shifted))
                if not alternatives:
                    if failures:raise OffsetFailure('CAD offset could not establish cutter fit: '+'; '.join(failures))
                    return None
                # Offset direction depends on wire orientation. Compare exact
                # enclosed areas instead of assuming the source edge winding.
                alternatives.sort(key=lambda pair:pair[0],reverse=grow)
                bodies.append(alternatives[0][1])
        if not bodies:return None
        # Restoring a split tool-center region can make its temporary wires
        # touch. Face reconstruction is part of this cutter's offset trial,
        # not proof of bad source CAD or of overlapping nested parts.
        try:result=self.manager.createFaceFromPlanarWires(bodies)
        except RuntimeError as error:
            raise OffsetFailure('Cannot reconstruct CAD offset region: '+str(error)) from error
        if not result:raise OffsetFailure('Cannot reconstruct CAD offset region')
        return result

def horizontal_loops(edge):
    matches=[]
    key=edge_key(edge)
    for face in items(edge.faces):
        plane=adsk.core.Plane.cast(face.geometry)
        if not plane or abs(abs(plane.normal.z)-1)>1e-8:continue
        for loop in items(face.loops):
            if any(edge_key(e)==key for e in items(loop.edges)):matches.append(loop)
    return matches

def extract_features(operation,stage,kernel):
    parameter=operation.parameters.itemByName('pockets' if stage=='pocket-roughing' else 'contours')
    if not parameter:raise GeometryReview('Source operation must expose pockets/contours geometry')
    value=parameter.value
    if not hasattr(value,'getCurveSelections'):raise GeometryReview('Unsupported source geometry parameter')
    chains=value.getCurveSelections()
    features=[];seen=set()
    for chain in items(chains):
        if getattr(chain,'hasError',False):raise GeometryReview('Source geometry selection has an error')
        geometry=list(chain.value)
        if not geometry and list(chain.inputGeometry):
            raise GeometryReview('Source geometry selection did not resolve its input')
        props={key:getattr(chain,key) for key in ('isReverted','sideType','loopType') if hasattr(chain,key)}
        for entity in geometry:
            face=adsk.fusion.BRepFace.cast(entity)
            edge=adsk.fusion.BRepEdge.cast(entity)
            if face and stage=='pocket-roughing':
                region=kernel.manager.copy(face);kernel.check_plane(region)
                key=('face',face.assemblyContext.fullPathName if face.assemblyContext else '',face.body.name,face.tempId)
                outside=False
                selection=('pocket',[face])
            elif face:
                kernel.check_plane(kernel.manager.copy(face))
                loops=items(face.loops)
                if stage=='outside-contours':loops=[loop for loop in loops if loop.isOuter]
                elif stage=='internal-contours':loops=[loop for loop in loops if not loop.isOuter]
                else:
                    # Pocket wall finishing needs the complete floor boundary,
                    # including any islands. Keep the face as one fit feature.
                    key=('face',face.assemblyContext.fullPathName if face.assemblyContext else '',face.body.name,face.tempId)
                    if key not in seen:
                        region=kernel.manager.copy(face)
                        features.append(dict(region=region,selection=('face',[face]),props=props,key=str(key),outside=False))
                        seen.add(key)
                    continue
                for loop in loops:
                    edges=items(loop.edges);key=tuple(sorted(edge_key(e) for e in edges))
                    if key not in seen:
                        features.append(dict(region=kernel.region_from_loop(loop),selection=('chain',edges),props=props,key=str(key),outside=stage=='outside-contours'))
                        seen.add(key)
                continue
            elif edge and stage!='pocket-roughing':
                if getattr(chain,'isOpen',False):raise GeometryReview('Open contours need manual review')
                loops=horizontal_loops(edge)
                if len(loops)!=1:raise GeometryReview('Contour edge does not identify one horizontal closed CAD loop')
                loop=loops[0];edges=items(loop.edges)
                # Expanding a partial selection could add an unintended cut.
                selected={edge_key(e) for e in geometry if adsk.fusion.BRepEdge.cast(e)}
                if not all(edge_key(e) in selected for e in edges):
                    raise GeometryReview('Contour source must resolve its entire closed loop')
                key=tuple(sorted(edge_key(e) for e in edges))
                region=kernel.region_from_loop(loop);selection=('chain',edges)
                outside=stage=='outside-contours' or (stage=='pocket-finishing' and not loop.isOuter)
            else:raise GeometryReview('Use resolved planar CAD faces/closed edge loops; sketch or body-only selections need review')
            if key not in seen:
                features.append(dict(region=region,selection=selection,props=props,key=str(key),outside=outside))
                seen.add(key)
    if not chains.count:raise GeometryReview('No explicit source geometry selection was provided')
    return features

def pocket_sketch(edges,name,root):
    # The job document's root, never the active document: adsk.doEvents() lets
    # the user switch documents while a job runs.
    if root is None:raise RuntimeError('Boundary sketch requires the job design root component')
    sketch=root.sketches.add(root.xYConstructionPlane)
    sketch.name=name+'_boundary'
    for edge in edges:
        projected=sketch.project(edge)
        if not projected or projected.count==0:raise GeometryReview('Cannot project exact pocket boundary')
    if sketch.profiles.count!=1:raise GeometryReview('Boundary sketch must contain exactly one closed region')
    sketch.isVisible=False
    return sketch

def apply_feature(operation,stage,feature,root=None):
    value=operation.parameters.itemByName('pockets' if stage=='pocket-roughing' else 'contours').value
    chains=value.getCurveSelections();chains.clear()
    kind,geometry=feature['selection']
    if kind in ('pocket-sketch','contour-sketch'):
        # A projected sketch accepts an explicit inside/outside side, unlike a
        # raw edge chain whose side follows its (arbitrary) direction.
        geometry=[pocket_sketch(geometry,operation.name,root)]
        selection=chains.createNewSketchSelection()
        if kind=='pocket-sketch':
            stock=operation.parameters.itemByName('useStockContours')
            if not stock:raise GeometryReview('Adaptive source lacks stock-contour control')
            stock.expression='false'
    else:
        selection=chains.createNewPocketSelection() if kind=='pocket' else chains.createNewFaceContourSelection() if kind=='face' else chains.createNewChainSelection()
    for key,item in feature['props'].items():
        if hasattr(selection,key):setattr(selection,key,item)
        elif feature.get('automatic'):raise GeometryReview('Fusion selection lacks required side control: '+key)
    selection.inputGeometry=geometry
    value.applyCurveSelections(chains)
    if selection.hasError:raise GeometryReview('Cannot apply explicit feature geometry: '+selection.error)
    if feature.get('automatic'):
        if kind in ('pocket-sketch','contour-sketch'):
            retained=value.getCurveSelections()
            expected=feature['props']['sideType']
            side='outside' if expected==adsk.cam.SideTypes.AlwaysOutsideSideType else 'inside'
            if retained.count!=1 or retained.item(0).sideType!=expected:
                raise GeometryReview('Fusion did not retain the explicit %s machining side for %s'%(side,operation.name))
            loop=feature['props'].get('loopType')
            if loop is not None and getattr(retained.item(0),'loopType',loop)!=loop:
                raise GeometryReview('Fusion did not retain the outer-loop selection for '+operation.name)
        if getattr(selection,'isOpen',False):raise GeometryReview('Recognized pocket resolved as an open chain')
        if kind=='chain':
            retained=value.getCurveSelections()
            if retained.count!=1:raise GeometryReview('Fusion did not retain exactly one pocket chain')
            resolved=list(retained.item(0).value)
            if not same_edge_selection(geometry,resolved):
                raise GeometryReview('Fusion pocket selection expanded or lost boundary edges: input %s; retained %s'
                                     %([edge_key(e) for e in geometry],[edge_key(e) for e in resolved]))
        set_pocket_depth(operation,feature['depth'])

def create_from_source(setup,cam,folder,base_bytes,profile,spec):
    path=os.path.join(folder,'feature-'+hashlib.sha256(spec['id'].encode()).hexdigest()[:24]+'.f3dhsm-template')
    with open(path,'wb') as f:f.write(base_bytes)
    patch_template(path,{**profile,'operations':[spec]})
    before=cam.allOperations.count
    template=adsk.cam.CreateFromCAMTemplateInput.create()
    template.camTemplate=adsk.cam.CAMTemplate.createFromFile(path)
    setup.createFromCAMTemplate2(template)
    added=items(cam.allOperations)[before:]
    if len(added)!=1:raise GeometryReview('Each source stage must create exactly one milling operation')
    operation=added[0]
    if operation.name!=operation_name(spec):operation.name=operation_name(spec)
    return operation

def helical_entry(operation):
    """Read evaluated CAM lengths (cm) and angles (degrees), not expressions.

    Fusion 2706.1.17 returns 1.0 for an explicit '1 deg' CAM parameter.
    Normalize to radians here for the fit calculation and evidence contract.
    Design angles and some CAM API documentation use radians; the native CAM
    value must not be passed directly to math.tan.
    """
    def value(name):
        parameter=operation.parameters.itemByName(name)
        if parameter is None or not hasattr(parameter.value,'value'):
            raise GeometryReview('Cannot verify '+name+' for '+operation.name)
        return parameter.value.value
    if value('rampType')!='helix':
        raise GeometryReview('Automatic pocket entry checking requires the approved helical ramp: '+operation.name)
    minimum=value('minimumRampDiameter')*10
    taper=math.radians(value('rampTaperAngle'))
    if not math.isfinite(minimum) or minimum<=0 or not math.isfinite(taper) or taper<0 or taper>=math.pi/2:
        raise GeometryReview('Invalid minimum helix or taper for '+operation.name)
    return dict(minimumDiameter=minimum,taper=taper)


def apply_entry_fit(operation,fit,candidates=None):
    """Apply only the selected, verified retry and read it back from native CAM.

    The retry is re-derived from the frozen mode (and the stage's candidates when
    given), so the evidence cannot authorize another cutter or a smaller helix.
    """
    entry=fit['tests'][-1].get('entry')
    if entry is None:return
    if entry.get('fallback'):
        diameter=fit['tests'][-1]['diameter']
        try:rule=fallback_entry(entry['fallback'],candidates if candidates is not None else [{'tool':{'diameter':diameter}}])
        except GeometryReview:rule=None
        if not rule or rule[0]['tool']['diameter']!=diameter or entry['minimumDiameter']!=rule[1]:
            raise GeometryReview('Invalid selected pocket entry fallback')
        parameter=operation.parameters.itemByName('minimumRampDiameter')
        if parameter is None:raise GeometryReview('Cannot apply verified pocket entry')
        parameter.expression=format(rule[1],'.12g')+' mm'
    actual=helical_entry(operation)
    if any(abs(actual[name]-entry[name])>1e-8 for name in ('minimumDiameter','taper')):
        raise GeometryReview('Generated operation differs from verified pocket entry')


def expand_recipe(setup,cam,folder,base_bytes,profile,stock,progress=lambda message:None,models=None,root=None,generate_pocket=None):
    kernel=FusionKernel();expanded=[];records=[];skipped=[]
    automatic=profile.get('geometrySelection')=='plate-brep-v1'
    pockets=None
    if automatic:
        if models is None:raise GeometryReview('Automatic pocket recognition requires the placed sheet models')
        # Holes above the Bore stage's cutter up to the frozen limit are bored, not pocketed.
        bore=next((op for op in profile['operations'] if op['stage']=='bores'),None)
        pockets=recognize_pockets(models,stock,kernel,profile['boreMaxDiameter'],bore['tool']['diameter'] if bore else 4)
        progress('Recognized '+str(len(pockets))+' closed pockets/cutouts')
    for spec in profile['operations']:
        progress('Checking feature fit: '+spec['stage'])
        probe=create_from_source(setup,cam,folder,base_bytes,profile,spec)
        candidates=spec['candidates']
        if spec['stage']=='bores':
            if candidates[0]['tool']['fluteLength']+0.001<stock['t']:
                raise CutterFitRejected('Bore tool flute length is shorter than the stock')
            expanded.append(spec)
            records.append(dict(id=spec['id'],parent=spec['id'],tool=spec['tool']['number'],fit=dict(method='fixed-bore-tool-v1',depth=stock['t'])))
            continue
        features=([stage_feature(f,spec['stage']) for f in pockets]
                  if automatic and spec['stage'] in ('pocket-roughing','pocket-finishing')
                  else recognize_outside(models,stock,kernel) if automatic and spec['stage']=='outside-contours'
                  else extract_features(probe,spec['stage'],kernel))
        entries=None
        if automatic and spec['stage']=='pocket-roughing' and features:
            entries={candidates[0]['tool']['number']:helical_entry(probe)}
            for candidate in candidates[1:]:
                entry_spec={**copy.deepcopy(spec),**candidate,'id':spec['id']+'~entry'+str(candidate['tool']['number'])}
                entry_probe=create_from_source(setup,cam,folder,base_bytes,profile,entry_spec)
                try:entries[candidate['tool']['number']]=helical_entry(entry_probe)
                finally:
                    if not entry_probe.deleteMe():raise GeometryReview('Cannot remove helical-entry probe')
        if not probe.deleteMe():raise GeometryReview('Cannot remove feature-selection probe')
        if not features:
            skipped.append(dict(parent=spec['id'],reason='no-selected-features'));continue
        if len(records)+len(features)>2000:raise GeometryReview('More than 2000 features on one sheet; use a smaller batch')
        last_progress=-math.inf
        for index,feature in enumerate(features):
            if time.monotonic()-last_progress>=5 or index==len(features)-1:
                progress('Checking feature fit: '+spec['stage']+' · feature '+str(index+1)+'/'+str(len(features)))
                last_progress=time.monotonic()
            allowance=spec['overrides'].get('stockToLeave',0)
            depth=stock['t']
            if spec['stage'] in ('pocket-roughing','pocket-finishing'):
                depth=feature['depth'] if feature.get('automatic') else stock['t']-feature['region'].boundingBox.minPoint.z*10
                if not math.isfinite(depth) or depth<=0.001 or depth>stock['t']+0.001:raise GeometryReview('Pocket source must select its actual horizontal floor/bottom boundary')
            child_id=spec['id']+'~f'+str(index+1).zfill(4)
            operation=None;child=None
            def verify(candidate,test):
                nonlocal operation,child
                if generate_pocket is None:raise GeometryReview('Counterbores require native toolpath verification')
                child={**copy.deepcopy(spec),**candidate,'id':child_id}
                operation=create_from_source(setup,cam,folder,base_bytes,profile,child)
                accepted=False
                try:
                    apply_feature(operation,spec['stage'],feature,root)
                    apply_entry_fit(operation,{'tests':[test]},candidates)
                    generate_pocket(operation)
                    accepted=bool(operation.hasToolpath and operation.isToolpathValid and not operation.hasError)
                    if accepted:return True
                    # Only the observed empty result permits a different cutter.
                    # API/parameter errors and unknown warnings remain fatal.
                    if not operation.hasError and operation.warning.strip()=='Generated toolpath is empty.':return False
                    raise GeometryReview('Counterbore toolpath needs review: '+str(operation.error or operation.warning or 'unknown generation failure'))
                finally:
                    if not accepted:
                        if not operation.deleteMe():raise GeometryReview('Cannot remove rejected counterbore operation')
                        operation=None
            try: candidate,fit=select_candidate(candidates,feature['region'],kernel,feature['outside'],allowance,depth,entries,
                                               profile.get('entryFallback') if entries is not None else None,
                                               verify if feature.get('boundaryOnly') and spec['stage']=='pocket-roughing' else None)
            except GeometryReview as error:
                edges=feature.get('edges',[])
                body=edges[0].body if edges else None
                component=getattr(body,'parentComponent',None)
                name=getattr(component,'name','') or getattr(body,'name','')
                context=spec['stage']+' feature '+str(index+1)+'/'+str(len(features))
                if name:context+=' ('+name+')'
                raise type(error)(context+': '+str(error)) from error
            if operation is None:
                child={**copy.deepcopy(spec),**candidate,'id':child_id}
                operation=create_from_source(setup,cam,folder,base_bytes,profile,child)
                apply_feature(operation,spec['stage'],feature,root)
                apply_entry_fit(operation,fit,candidates)
            # Keep selected-tool evidence in the local log even if generation
            # later fails before the completed run-order artifact is exported.
            if entries is not None:
                try:adsk.core.Application.get().log('BeanCAM: '+child['id']+' tool '+str(candidate['tool']['diameter'])+' mm; '+json.dumps(fit))
                except Exception:pass
            expanded.append(child)
            records.append(dict(id=child['id'],parent=spec['id'],tool=candidate['tool']['number'],geometryDigest=hashlib.sha256(feature['key'].encode()).hexdigest(),fit=fit))
    return {**profile,'operations':expanded},records,skipped
