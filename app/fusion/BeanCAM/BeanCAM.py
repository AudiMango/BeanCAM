"""BeanCAM Fusion runner. API work executes on Fusion's custom event thread.
Configure config.json beside this add-in first; the add-in then starts with Fusion.
"""
import adsk.core, adsk.fusion, adsk.cam
from .placement import placement_matrix, compose_placement, placed_bounds, validate_bounds
from .profiles import patch_template
from .output import group_outputs, stage_for, operation_name, screw_holes
from .combined import combined_program, prepare_post, MODE as COMBINED_MODE
from .feature_adapter import expand_recipe
from .bore_recognition import assign_bores, recognize_bores, positive, BoreToolFitRejected, NoBoresFound, BORE_MAX_DIAMETER_MM
from .feature_fit import GeometryReview, OffsetFailure, CutterFitRejected
import base64, contextlib, copy, http.client, json, os, shutil, socket, threading, time, urllib.request, urllib.error, traceback, tempfile, math, uuid
APP = None
EVENT = 'beanCAM_generation_v1'
SINGLE_TOOL_MODE = 'polycarbonate-5-or-4-v1'
SINGLE_CUTTER_MODE = 'single-cutter-v1'
HANDLERS = []
EVENTS = []
STOP = threading.Event()
BUSY = threading.Event()
CURRENT = None
CONFIG = {}
TASK_ENTERED = threading.Event()
# Set when a dispatched task never reached Fusion's main thread (modal dialog or
# active command). No new job is claimed until the handler shows it runs again.
STALLED = threading.Event()
LOG_LOCK = threading.Lock()
LOG_PATH = os.path.join(os.path.dirname(__file__),'BeanCAM-runner.log')

def manifest_version():
    try:
        with open(os.path.join(os.path.dirname(__file__),'BeanCAM.manifest'),encoding='utf-8-sig') as f:return str(json.load(f)['version'])
    except Exception:return 'unknown'
# Read at import: Fusion keeps this module across Stop/Run, so the log names the code actually loaded.
VERSION = manifest_version()

def default_runner():
    """This computer's name, so each Fusion computer is its own runner without editing config.json."""
    return socket.gethostname().strip()[:100] or 'fusion-runner'

class TransientError(RuntimeError):
    """A failure worth an automatic retry (server/network trouble, Fusion busy)."""

def transient(error):
    # Geometry review, validation and Fusion API errors would fail again; only
    # connection problems, server errors and interruptions are retried.
    return isinstance(error,NETWORK_ERRORS+(TransientError,))

# socket.timeout is TimeoutError only from Python 3.10; HTTPException covers a dropped
# response (IncompleteRead, RemoteDisconnected, BadStatusLine).
NETWORK_ERRORS=(urllib.error.URLError,TimeoutError,ConnectionError,socket.timeout,http.client.HTTPException)
REQUEST_TIMEOUT=30
COMPLETE_TIMEOUT=600  # complete runs NC validation/gouge checks synchronously

def busy_database(message):
    message=str(message).lower()
    return 'database is locked' in message or 'database is busy' in message or 'sqlite_busy' in message

def error_summary(failure):
    """Concise server-side error 'TypeName: message'; file/line details stay in the local log."""
    detail=' '.join(str(failure).split())
    line=type(failure).__name__+(': '+detail if detail else '')
    return line if len(line)<=380 else line[:377]+'...'

class LeaseLostError(RuntimeError):
    pass

def trace(message):
    """Terminal-readable diagnostics without private config or payloads."""
    try:
        message=str(message)
        for secret in (CONFIG.get('key'),(CURRENT or {}).get('token')):
            if secret:message=message.replace(secret,'[redacted]')
        with LOG_LOCK,open(LOG_PATH,'a',encoding='utf-8') as log:
            log.write(time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())+' '+message+'\n')
    except Exception:
        pass  # A diagnostic write must not prevent processing.

def request(action, **data):
    payload = dict(action=action, runner=CONFIG['runner'], connectionOnly=bool(CONFIG.get('connectionOnly',False)), capabilities=['cam-profiles-v1','operation-tool-output-v1','feature-fit-v1','plate-recognition-v1','same-tool-pauses-v1','4mm-quarter-helix-v1','cutter-sets-v1'], **data)
    req = urllib.request.Request(CONFIG['url'].rstrip('/')+'/api/runner', json.dumps(payload).encode(), {'Content-Type':'application/json','Authorization':'Bearer '+CONFIG['key']})
    try:
        with urllib.request.urlopen(req,timeout=COMPLETE_TIMEOUT if action=='complete' else REQUEST_TIMEOUT) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:message=json.load(error).get('error','HTTP '+str(error.code))
        except Exception:message='HTTP '+str(error.code)
        error_type=LeaseLostError if str(message)=='Lease expired or job cancelled' else TransientError if error.code>=500 or busy_database(message) else RuntimeError
        raise error_type(str(message)[:500]) from None

def report(action, job, **data):
    # Always the caller's own claim: a handler that outlives it must never report
    # under a newer job's id/token.
    if action!='heartbeat':trace('Job '+job['id']+' '+action+': '+str(data.get('stage') or data.get('error') or 'sending outputs'))
    result=request(action,id=job['id'],token=job['token'],**data)
    if action!='heartbeat':trace('Server acknowledged '+action+' for '+job['id'])
    return result

def best_effort(action, job, **data):
    """Progress/heartbeat from a running task: a failed or slow status POST must not
    abort generation. Lease loss and other rejections still stop the job."""
    try:return report(action,job,**data)
    except NETWORK_ERRORS+(TransientError,) as error:
        trace('Job '+job['id']+' '+action+' not delivered ('+type(error).__name__+': '+str(error)+'); continuing')

def polling(stop=None):
    global CURRENT
    stop=STOP if stop is None else stop  # A restarted add-in gets its own event.
    last_wait_log=0
    last_probe=-math.inf
    # Stop/Run keeps module state: an inherited unstarted claim is re-dispatched on
    # this run's event and times out like a new dispatch instead of blocking the queue.
    dispatched_at=time.monotonic() if BUSY.is_set() and not TASK_ENTERED.is_set() else None
    trace('Polling started; connectionOnly='+str(bool(CONFIG.get('connectionOnly',False))))
    while not stop.is_set():
        try:
            if BUSY.is_set():
                report('heartbeat',CURRENT)
                if not TASK_ENTERED.is_set() and dispatched_at is not None:
                    if time.monotonic()-dispatched_at>=60:
                        try:report('fail',CURRENT,error='Fusion task handler did not start within 60 seconds. Check Fusion for an open dialog or active command.',retryable=True)
                        finally:
                            dispatched_at=None
                            if not TASK_ENTERED.is_set():
                                STALLED.set();CURRENT=None;BUSY.clear()
                                trace('Fusion appears blocked; not claiming jobs until its task handler runs again')
                        continue
                    accepted=APP.fireCustomEvent(EVENT,CURRENT['id'])
                    trace('Retry Fusion custom event accepted: '+str(accepted))
                if not TASK_ENTERED.is_set() and time.monotonic()-last_wait_log>=30:
                    trace('Job '+CURRENT['id']+': waiting for Fusion task handler to enter')
                    last_wait_log=time.monotonic()
            elif CONFIG.get('connectionOnly',False):
                request('heartbeat')
            elif STALLED.is_set():
                request('heartbeat')
                # Any handler entry, even for this ignored probe, clears STALLED.
                if time.monotonic()-last_probe>=30:
                    last_probe=time.monotonic()
                    APP.fireCustomEvent(EVENT,'')
            else:
                result=request('claim')
                if result['job']:
                    CURRENT=result['job']; TASK_ENTERED.clear();BUSY.set()
                    dispatched_at=time.monotonic()
                    report('progress',CURRENT,stage='Waiting for Fusion task handler',progress=dict(phase='preparing'))
                    trace('Claimed job '+CURRENT['id']+'; dispatching Fusion custom event')
                    accepted=APP.fireCustomEvent(EVENT,CURRENT['id'])
                    trace('Fusion custom event accepted: '+str(accepted))
        except LeaseLostError as e:
            trace('BeanCAM connection: '+str(e))
            # An executing handler owns CURRENT until it unwinds. An unstarted
            # cancelled task has no handler to clear BUSY and must release it here.
            if not TASK_ENTERED.is_set():
                CURRENT=None;BUSY.clear()
                trace('Released unstarted task after lease loss')
        except Exception as e:
            trace('BeanCAM connection: '+str(e))
        stop.wait(5)

def import_plate(root,path,part_id,imported):
    """Reuse a component within one sheet; retain its original STEP transform."""
    if part_id in imported:
        component,native_transform=imported[part_id]
        transform=adsk.core.Matrix3D.create()
        transform.setWithArray(native_transform)
        occ=root.occurrences.addExistingComponent(component,transform)
        if not occ:raise RuntimeError('STEP component copy failed')
        return occ
    before=root.occurrences.count
    options=APP.importManager.createSTEPImportOptions(path)
    if not APP.importManager.importToTarget(options,root):raise RuntimeError('STEP import failed')
    added=[root.occurrences.item(i) for i in range(before,root.occurrences.count)]
    if len(added)!=1:raise RuntimeError('Only one component per STEP is supported by this runner')
    occ=added[0]
    if occ.childOccurrences.count or occ.bRepBodies.count!=1:raise RuntimeError('Only a single solid plate per file is supported')
    imported[part_id]=(occ.component,list(occ.transform2.asArray()))
    return occ

def param(setup,name,expression):
    p=setup.parameters.itemByName(name)
    if not p: raise RuntimeError('Fusion parameter unavailable: '+name)
    p.expression=expression

def wait_for_toolpaths(future,progress):
    started=time.monotonic();last_report=-math.inf
    def update():
        counts={}
        total=getattr(future,'numberOfOperations',None)
        completed=getattr(future,'numberOfCompleted',None)
        if isinstance(total,int) and isinstance(completed,int) and total>0 and 0<=completed<=total:
            counts=dict(completed=completed,total=total)
        progress('Generating toolpaths','toolpaths',**counts)
    while not future.isGenerationCompleted:
        now=time.monotonic()
        if STOP.is_set():raise TransientError('Generation interrupted because the BeanCAM add-in stopped')
        if now-started>1800:raise RuntimeError('Toolpath generation exceeded 30 minutes')
        if now-last_report>=5:
            update();last_report=now
        adsk.doEvents();time.sleep(.1)
    update()

@contextlib.contextmanager
def temp_folder():
    # Windows may still lock files of a document closed after this block exits;
    # a failed cleanup must never hide the job's real error (works on any Python 3).
    folder=tempfile.mkdtemp(prefix='beancam-')
    try:yield folder
    finally:shutil.rmtree(folder,ignore_errors=True)

def single_tool(profile):
    """One cutter for every stage on every sheet (either frozen mode)."""
    return bool(profile) and profile.get('singleTool') in (SINGLE_TOOL_MODE,SINGLE_CUTTER_MODE)

def workholding(profile):
    """'screws' (also when absent: every earlier snapshot) or 'none': the shop holds parts itself."""
    mode=(profile or {}).get('workholding')
    if mode in (None,'screws'):return 'screws'
    if mode=='none':return 'none'
    raise GeometryReview('Unknown workholding policy')

def bore_specs(profile):
    return [op for op in (profile or {}).get('operations',[]) if stage_for(op)=='bores']

def bore_cutters(profile):
    """Bore cutter diameters (mm) the frozen profile offers; 4 mm for template-only jobs."""
    diameters=[]
    for spec in bore_specs(profile):
        for candidate in spec.get('candidates') or [spec]:
            if candidate['tool']['diameter'] not in diameters:diameters.append(candidate['tool']['diameter'])
    return tuple(diameters) or (4,)

def bore_limit(profile):
    """Largest bored hole (mm): the frozen profile's limit, else the historical 7.5."""
    limit=(profile or {}).get('boreMaxDiameter')
    if limit is None:return BORE_MAX_DIAMETER_MM
    if not positive(limit):raise GeometryReview('Invalid Bore cutoff')
    return limit

def single_cutter_choices(profile):
    """single-cutter-v1: any 1 to 6 sizes, largest first, identical in every stage."""
    if profile.get('geometrySelection')!='plate-brep-v1':
        raise GeometryReview('Invalid single-cutter geometry policy')
    try:
        operations=profile.get('operations') or []
        offered=[[c['tool']['diameter'] for c in op['candidates']] for op in operations]
        choices=offered[0] if offered else []
        if (not 1<=len(choices)<=6 or any(not positive(d) for d in choices)
                or any(a<=b for a,b in zip(choices,choices[1:])) or any(o!=choices for o in offered)):
            raise GeometryReview('Single-cutter jobs need the same 1 to 6 cutter sizes, largest first, in every stage')
        for index in range(len(choices)):
            if len({op['candidates'][index]['tool']['number'] for op in operations})!=1:
                raise GeometryReview('Single-tool stages must use the same tool number')
    except (KeyError,TypeError,IndexError) as error:
        raise GeometryReview('Invalid single-cutter candidates') from error
    return choices

def generate(job, documents):
    profile=job.get('snapshot',{}).get('camProfile') or {}
    if not single_tool(profile):return generate_attempt(job,documents)
    if profile['singleTool']==SINGLE_CUTTER_MODE:choices=single_cutter_choices(profile)
    else:
        if profile.get('material')!='polycarbonate' or profile.get('geometrySelection')!='plate-brep-v1':
            raise GeometryReview('Invalid single-tool material/geometry policy')
        operations=profile['operations']
        choices=[c['tool']['diameter'] for c in operations[0]['candidates']] if operations else []
        if choices not in ([5,4],[4]) or any([c['tool']['diameter'] for c in op['candidates']]!=choices for op in operations):
            raise GeometryReview('Polycarbonate requires the same approved 5/4 candidates in every stage')
    for position,diameter in enumerate(choices):
        if STOP.is_set():raise InterruptedError('Runner stopped during cutter selection')
        selected=copy.deepcopy(profile)
        for op in selected['operations']:
            candidate=next(c for c in op['candidates'] if c['tool']['diameter']==diameter)
            op.update(candidate);op['candidates']=[candidate]
        numbers={op['tool']['number'] for op in selected['operations']}
        if len(numbers)!=1:raise GeometryReview('Single-tool stages must use the same tool number')
        selected['selectedTool']=next(iter(numbers))
        # A single-cutter job bores with whichever cutter this attempt uses, so its bore range
        # follows that cutter. Jobs frozen without a range keep their one fixed limit.
        ratio=selected.get('boreRange')
        if profile.get('singleTool')==SINGLE_CUTTER_MODE and ratio is not None:
            if not positive(ratio) or ratio<=1:raise GeometryReview('Invalid Bore range')
            selected['boreMaxDiameter']=ratio*diameter
        attempt={**job,'snapshot':{**job['snapshot'],'camProfile':selected}}
        owned_start=len(documents)
        try:return generate_attempt(attempt,documents)
        except (CutterFitRejected,OffsetFailure,BoreToolFitRejected) as error:
            if diameter==choices[-1]:raise
            # All completed sheets still belong to this unuploaded attempt.
            # The temporary folder/output is discarded by generate_attempt.
            if not CONFIG.get('keepFailedDocuments',False):
                for doc in reversed(documents[owned_start:]):
                    if doc.isValid and doc.close(False) is False:
                        raise RuntimeError('Cannot close the rejected single-tool attempt') from error
                    documents.remove(doc)
            message=('5 mm cannot be verified for the entire polycarbonate run; retrying every sheet with 4 mm. ' if profile['singleTool']==SINGLE_TOOL_MODE
                     else '%g mm cannot be verified for the entire run; retrying every sheet with %g mm. '%(diameter,choices[position+1]))+str(error)
            trace(message)
            best_effort('progress',job,stage=message[:350],progress=dict(phase='recognition'))

def bore_stage(operation,models,stock,profile,feature_records,skipped):
    """Select this sheet's bores on the Fusion Bore operation.

    Returns (profile, feature_records, recognition). When the shop holds parts
    itself, a sheet without holes in the Bore range has nothing to bore: its
    Bore operation, spec and record are removed and recognition is None.
    """
    try:recognition=assign_bores(operation,models,stock,bore_cutters(profile),bore_limit(profile))
    except NoBoresFound:
        if not profile or workholding(profile)!='none':raise
        specs=bore_specs(profile)
        if len(specs)!=1:raise RuntimeError('Cannot match the Bore operation to the frozen profile')
        if not operation.deleteMe():raise RuntimeError('Cannot remove the unused Bore operation')
        spec=specs[0]
        skipped.append(dict(parent=spec['id'],reason='no-selected-features'))
        return ({**profile,'operations':[op for op in profile['operations'] if op is not spec]},
                [record for record in feature_records if record['parent']!=spec['id']],None)
    if single_tool(profile):
        bore_spec=next(op for op in profile['operations'] if op['stage']=='bores')
        record=next(r for r in feature_records if r['id']==bore_spec['id'])
        record['fit']['smallestDiameter']=min(h['diameter'] for h in recognition['holes'])
    return profile,feature_records,recognition

def run_order(sheet,entries,profile,feature_records,skipped,holes):
    """The sheet's run-order manifest before any combined program is added."""
    manifest=group_outputs(sheet,entries,bool(profile.get('recipe')) and workholding(profile)=='screws')
    if profile.get('featureFit'):
        manifest.update(schema=2,features=feature_records,skipped=skipped)
    if single_tool(profile):manifest['singleTool']=profile['selectedTool']
    if holes is not None:manifest['screwHoles']=holes
    return manifest

def generate_attempt(job, documents):
    snapshot=job['snapshot']
    workholding(snapshot.get('camProfile'))  # refuse an unknown policy before any Fusion work
    best_effort('progress',job,stage='Preparing files for Fusion',progress=dict(phase='preparing'))
    with temp_folder() as folder:
        paths={}
        for f in job['files']:
            target=os.path.join(folder,f['id']+'.step');open(target,'wb').write(base64.b64decode(f['bytes']));paths[f['id']]=target
        assets={}
        for f in job['assets']:
            ext='.cps' if f['kind']=='post' else '.f3dhsm-template'
            target=os.path.join(folder,f['kind']+ext);open(target,'wb').write(base64.b64decode(f['bytes']));assets[f['kind']]=target
        with open(assets['template'],'rb') as f:base_template=f.read()
        result=[]
        sheets=sorted(set(p['sheet'] for p in snapshot['placed']))
        for sheet_index,sheet in enumerate(sheets,1):
            def update(message,phase,**counts):
                best_effort('progress',job,stage='Sheet '+str(sheet_index)+'/'+str(len(sheets))+' · '+message,
                            progress=dict(phase=phase,sheet=sheet_index,sheets=len(sheets),**counts))
            update('Opening sheet','importing')
            doc=APP.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
            documents.append(doc)
            design=adsk.fusion.Design.cast(doc.products.itemByProductType('DesignProductType'))
            design.designType=adsk.fusion.DesignTypes.DirectDesignType
            root=design.rootComponent
            placements=[p for p in snapshot['placed'] if p['sheet']==sheet]
            imported={}  # Components belong to this sheet's document only.
            occurrences=[]
            # Create all instances before moving any: Fusion can bake a sole
            # occurrence's move into its shared component in direct-design mode.
            for part_index,p in enumerate(placements,1):
                part_name=next(a['name'] for a in snapshot['parts'] if a['id']==p['part'])
                update('Importing part '+str(part_index)+'/'+str(len(placements))+': '+part_name,'importing')
                occurrences.append(import_plate(root,paths[p['part']],p['part'],imported))
            for p,occ in zip(placements,occurrences):
                info=next(a for a in snapshot['parts'] if a['id']==p['part'])['geometry']
                # Browser geometry is in STEP world coordinates. Preserve the
                # import's native-to-world transform instead of replacing it.
                body=occ.bRepBodies.item(0)
                bounds=body.preciseBoundingBox
                xyz=lambda q:[q.x,q.y,q.z]
                validate_bounds(xyz(bounds.minPoint),xyz(bounds.maxPoint),
                                [v/10 for v in info['min']],[v/10 for v in info['max']],
                                'Imported STEP')
                transform=adsk.core.Matrix3D.create()
                transform.setWithArray(compose_placement(placement_matrix(p,info),occ.transform2.asArray()))
                occ.transform2=transform
                adsk.doEvents()
                bounds=occ.bRepBodies.item(0).preciseBoundingBox
                expected_min,expected_max=placed_bounds(p,info)
                validate_bounds(xyz(bounds.minPoint),xyz(bounds.maxPoint),expected_min,expected_max,'Placed part')
                occ.component.name=next(a['name'] for a in snapshot['parts'] if a['id']==p['part'])
            update('Creating stock and work origin','setup')
            doc.activate()  # The user may have switched documents during doEvents.
            APP.userInterface.workspaces.itemById('CAMEnvironment').activate()
            cam=adsk.cam.CAM.cast(doc.products.itemByProductType('CAMProductType'))
            if not cam:raise RuntimeError('Fusion Manufacture workspace unavailable')
            stock=snapshot['stock'];models=[o.bRepBodies.item(0) for o in root.occurrences]
            inp=cam.setups.createInput(adsk.cam.OperationTypes.MillingOperation);inp.models=models
            # A real stock solid gives exact bounds independent of model extents.
            center=adsk.core.Point3D.create(stock['w']/20,stock['h']/20,stock['t']/20)
            box=adsk.core.OrientedBoundingBox3D.create(center,adsk.core.Vector3D.create(1,0,0),adsk.core.Vector3D.create(0,1,0),stock['w']/10,stock['h']/10,stock['t']/10)
            stock_body=root.bRepBodies.add(adsk.fusion.TemporaryBRepManager.get().createBox(box))
            stock_body.name='BeanCAM stock'; stock_body.isLightBulbOn=False
            inp.stockSolids=[stock_body]
            setup=cam.setups.add(inp);setup.name='Sheet '+str(sheet)
            # Setup creation can inherit stock defaults. Reapply the exact solid
            # on the created setup, as in Autodesk's stock/WCS API sample.
            setup.stockMode=adsk.cam.SetupStockModes.SolidStock
            setup.stockSolids=adsk.core.ObjectCollection.createWithArray([stock_body])
            param(setup,'wcs_orientation_mode',"'modelOrientation'")
            param(setup,'wcs_origin_mode',"'stockPoint'")
            param(setup,'wcs_origin_boxPoint',"'top 1'")
            adsk.doEvents()
            validate_stock_coordinates(setup,stock,stock_body)
            profile=snapshot.get('camProfile');feature_records=[];skipped=[]
            if single_tool(profile):
                bore_spec=next(op for op in profile['operations'] if op['stage']=='bores')
                # Check small bores before spending time on every pocket.
                recognize_bores(models,stock,bore_spec['tool']['diameter'],bore_limit(profile))
            if profile and profile.get('featureFit')=='fusion-planar-offset-v1':
                update('Recognizing pockets and checking cutter fit','recognition')
                profile,feature_records,skipped=expand_recipe(setup,cam,folder,base_template,profile,stock,lambda message:update(message,'recognition'),models=models,root=root,
                    generate_pocket=lambda operation:wait_for_toolpaths(cam.generateToolpath(operation),update))
            else:
                update('Applying operation template','recognition')
                if profile:
                    with open(assets['template'],'wb') as f:f.write(base_template)
                    patch_template(assets['template'],profile)
                template=adsk.cam.CreateFromCAMTemplateInput.create();template.camTemplate=adsk.cam.CAMTemplate.createFromFile(assets['template']);setup.createFromCAMTemplate2(template)
            bores=[op for op in cam.allOperations if op.strategy=='bore']
            if len(bores)>1:raise RuntimeError('Automatic Bore recognition currently requires one Bore source operation per sheet')
            holes=None
            if bores:
                update('Recognizing bores up to %g mm'%bore_limit(profile),'recognition')
                profile,feature_records,recognition=bore_stage(bores[0],models,stock,profile,feature_records,skipped)
                if recognition is None:
                    APP.log('BeanCAM: no holes in the Bore range on this sheet; Bore operation removed (parts are held without screws)')
                else:
                    # models follow root.occurrences, which were created in placement order.
                    if root.occurrences.count!=len(placements):raise RuntimeError('Unexpected extra components in the sheet')
                    # Screw candidates are reported only when BeanCAM plans screw workholding.
                    if workholding(profile)=='screws':holes=screw_holes(recognition['holes'],placements)
                    APP.log('BeanCAM: selected '+str(len(recognition['holes']))+' through bores; '+str(len(recognition['larger']))+' larger circular features need Adaptive and finishing')
            best_effort('heartbeat',job)
            update('Starting toolpath generation','toolpaths')
            future=cam.generateAllToolpaths(False)
            wait_for_toolpaths(future,update)
            update('Checking generated toolpaths and stock','validating')
            operations=list(cam.allOperations)
            invalid=[o for o in operations if not o.hasToolpath or not o.isToolpathValid or o.hasError]
            if not operations or invalid:
                details='; '.join(o.name+': '+str(getattr(o,'error','') or 'no valid toolpath; check geometry selection') for o in invalid)
                raise RuntimeError('Missing or invalid generated toolpaths: '+(details[:3000] or 'No operations created'))
            validate_stock_coordinates(setup,stock,stock_body)
            update('Exporting editable Fusion archive','exporting')
            f3d=os.path.join(folder,'sheet-'+str(sheet)+'.f3d')
            if not design.exportManager.execute(design.exportManager.createFusionArchiveExportOptions(f3d)):raise RuntimeError('F3D export failed')
            if profile and profile.get('output',{}).get('split')=='operation-and-tool':
                indexed={}
                entries=[]
                for spec in profile['operations']:
                    name=operation_name(spec)
                    matched=[op for op in operations if op.name==name]
                    if len(matched)!=1:raise RuntimeError('Cannot match generated operation to recipe: '+name)
                    op=matched[0]
                    tool_number=op.parameters.itemByName('tool_number')
                    if not tool_number or abs(tool_number.value.value-spec['tool']['number'])>0.001:
                        raise RuntimeError('Fusion tool number differs from frozen profile')
                    indexed[spec['id']]=op
                    entries.append(dict(id=spec['id'],stage=stage_for(spec),tool=spec['tool']['number']))
                if len(indexed)!=len(operations):raise RuntimeError('Unmapped Fusion operations; refusing an incomplete split export')
                manifest=run_order(sheet,entries,profile,feature_records,skipped,holes)
                filenames=[f3d]
                for group in manifest['groups']:
                    update('Posting '+group['file'],'exporting')
                    collection=adsk.core.ObjectCollection.create()
                    for operation_id in group['operations']:collection.add(indexed[operation_id])
                    post=adsk.cam.PostProcessInput.create(group['file'][:-3],assets['post'],folder,adsk.cam.PostOutputUnitOptions.MillimetersOutput)
                    post.isOpenInEditor=False
                    if not cam.postProcess(collection,post):raise RuntimeError('Post processing failed: '+group['file'])
                    filenames.append(os.path.join(folder,group['file']))
                if profile.get('output',{}).get('combined') == COMBINED_MODE:
                    combined=combined_program(sheet,manifest['groups'])
                    with open(assets['post'],'rb') as f: source_post=f.read()
                    combined_post=os.path.join(folder,'beancam-combined.cps')
                    with open(combined_post,'w',encoding='utf-8') as f:
                        f.write(prepare_post(source_post,manifest['groups'],{spec['id']:operation_name(spec) for spec in profile['operations']}))
                    collection=adsk.core.ObjectCollection.create()
                    for group in manifest['groups']:
                        for operation_id in group['operations']:collection.add(indexed[operation_id])
                    update('Posting '+combined['file'],'exporting')
                    post=adsk.cam.PostProcessInput.create(combined['file'][:-3],combined_post,folder,adsk.cam.PostOutputUnitOptions.MillimetersOutput)
                    post.isOpenInEditor=False
                    if not cam.postProcess(collection,post):raise RuntimeError('Combined post processing failed')
                    filenames.append(os.path.join(folder,combined['file']))
                    manifest['combined']=combined
                    manifest['instructions'].append('Optional one-path file is an ALTERNATIVE to the individual files; never run both. Home the machine first. G53 machine zero must be the established home. Pause after bores parks XY for screws; other group pauses raise Z only. Do not change work offsets or tools during pauses.')
                manifest_path=os.path.join(folder,'sheet-'+str(sheet)+'-run-order.json')
                with open(manifest_path,'w') as f:json.dump(manifest,f,indent=2)
                filenames.append(manifest_path)
            else:
                update('Posting NC file','exporting')
                post=adsk.cam.PostProcessInput.create('sheet-'+str(sheet),assets['post'],folder,adsk.cam.PostOutputUnitOptions.MillimetersOutput);post.isOpenInEditor=False
                if not cam.postProcessAll(post):raise RuntimeError('Post processing failed')
                filenames=[f3d,os.path.join(folder,'sheet-'+str(sheet)+'.nc')]
            for filename in filenames:
                try:
                    with open(filename,'rb') as f:result.append(dict(name=os.path.basename(filename),bytes=base64.b64encode(f.read()).decode()))
                except FileNotFoundError as error:
                    # The post used another name/extension or split the program. No temp paths.
                    if not filename.endswith('.nc'):raise
                    raise RuntimeError('The post processor did not write '+os.path.basename(filename)+'. Check that the router post writes one .nc file per program.') from error
            doc.close(False)
            documents.remove(doc)
        best_effort('progress',job,stage='Uploading '+str(len(result))+' output files',progress=dict(phase='uploading'))
        send_complete(job,result)

def send_complete(job,files):
    try:report('complete',job,files=files)
    except NETWORK_ERRORS as error:
        # The server may already have accepted or rejected these outputs. A
        # retryable fail could requeue a finished job and hide the real reason;
        # leave the server's outcome (or lease expiry) to decide.
        message='Upload result unknown for '+job['id']+' ('+type(error).__name__+': '+str(error)+'); not reporting a failure'
        trace(message);APP.log('BeanCAM: '+message)

def validate_stock_coordinates(setup,stock,body):
    """Read back the actual WCS; refuse to post if Fusion chose a different corner."""
    tolerance=0.001  # cm (0.01 mm)
    bounds=body.boundingBox
    expected_min=(0,0,0);expected_max=(stock['w']/10,stock['h']/10,stock['t']/10)
    for point,expected in [(bounds.minPoint,expected_min),(bounds.maxPoint,expected_max)]:
        if any(not math.isfinite(a) or abs(a-b)>tolerance for a,b in zip((point.x,point.y,point.z),expected)):
            raise RuntimeError('Stock solid does not match the reviewed sheet bounds')
    # CAM's WCS matrix translation is in mm on the tested Fusion runner,
    # unlike the Design/BRep bounds above, which are in cm. Keep rotations
    # dimensionless and do not apply the Design conversion to this matrix.
    expected=[1,0,0,0,0,1,0,0,0,0,1,stock['t'],0,0,0,1]
    actual=setup.workCoordinateSystem.asArray()
    if len(actual)!=16 or any(not math.isfinite(a) or abs(a-b)>(0.01 if i in (3,7,11) else 1e-6)
                             for i,(a,b) in enumerate(zip(actual,expected))):
        raise RuntimeError('Fusion WCS differs from lower-left stock-top origin (CAM translation in mm): expected '+str(expected)+'; actual '+str(actual))

class Handler(adsk.core.CustomEventHandler):
    def notify(self,args):
        global CURRENT
        STALLED.clear()  # Fusion's main thread is running handlers again.
        event_job=getattr(args,'additionalInfo','')
        if CURRENT is None or TASK_ENTERED.is_set() or (event_job and event_job!=CURRENT['id']):
            trace('Ignoring stale Fusion task event')
            return
        TASK_ENTERED.set()
        job=CURRENT
        trace('Fusion task handler entered for '+str(job.get('id')))
        documents=[]
        try:generate(job,documents)
        except Exception as failure:
            error=traceback.format_exc();trace(error);APP.log(error)
            try:report('fail',job,error=error_summary(failure),retryable=transient(failure))
            except Exception:pass
        finally:
            try:
                if not CONFIG.get('keepFailedDocuments',False):
                    for doc in reversed(documents):
                        try:
                            if doc.isValid and doc.close(False) is False:
                                APP.log('BeanCAM: could not close a task document')
                        except Exception as error:
                            APP.log('BeanCAM document cleanup: '+str(error))
            finally:
                trace('Fusion task handler finished')
                # A timed-out dispatch may have released this job and the
                # poller claimed another; never clear that newer claim.
                if CURRENT is job:
                    CURRENT=None
                    BUSY.clear()

def run(context):
    global APP,CONFIG,EVENT,STOP
    APP=adsk.core.Application.get()
    try:
        path=os.path.join(os.path.dirname(__file__),'config.json')
        if not os.path.exists(path):
            trace('No config.json beside the add-in')
            APP.userInterface.messageBox('BeanCAM needs config.json beside BeanCAM.py. Make it with Configure-BeanCAM.html, then Run the add-in again.')
            return
        with open(path,encoding='utf-8-sig') as f:CONFIG=json.load(f)
        if not CONFIG.get('key'):raise RuntimeError('Set the runner key in config.json')
        CONFIG['runner']=str(CONFIG.get('runner') or '').strip()[:100] or default_runner()
        trace('Runner starting (version '+VERSION+') from '+os.path.dirname(__file__))
        EVENT='beanCAM_generation_'+uuid.uuid4().hex
        STOP=threading.Event();event=APP.registerCustomEvent(EVENT)
        if event is None:raise RuntimeError('Fusion did not register the BeanCAM task event')
        handler=Handler()
        if event.add(handler) is False:raise RuntimeError('Fusion did not attach the BeanCAM task handler')
        HANDLERS.append(handler);EVENTS.append(event)
        trace('Registered Fusion task event '+EVENT)
        threading.Thread(target=polling,args=(STOP,),daemon=True).start()
    except Exception:
        trace(traceback.format_exc())
        APP.userInterface.messageBox(traceback.format_exc())

def stop(context):
    trace('Runner stopping')
    STOP.set()  # This run's own stop event: its polling thread exits at the next wait.
    for event,handler in zip(EVENTS,HANDLERS):
        try:event.remove(handler)  # Detach before unregistering, as in Autodesk's custom event sample.
        except Exception:pass
    try:APP.unregisterCustomEvent(EVENT)
    except Exception:pass
    HANDLERS.clear()
    EVENTS.clear()
