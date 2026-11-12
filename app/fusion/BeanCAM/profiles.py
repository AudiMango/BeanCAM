"""Apply a frozen BeanCAM profile to a temporary Fusion CAM template.

Pure XML transformation: no Fusion installation or local tool library is needed.
Geometry selection and workholding rules remain those of the base operation.
"""
import copy
import uuid
import xml.etree.ElementTree as ET

NS = 'http://www.hsmworks.com/namespace/hsmworks/document/template'
CONTOUR_RETRACT='0.5 in'
def q(name): return '{'+NS+'}'+name
def fmt(value): return format(value, '.12g')

def patch_template(path, frozen):
    ET.register_namespace('', NS)
    tree = ET.parse(path)
    root = tree.getroot()
    originals = list(root.findall(q('template')))
    if not frozen.get('operations'): raise ValueError('App operation template has no operations')
    replacements = []
    for spec in frozen['operations']:
        index = spec['source']
        if not isinstance(index, int) or index < 0 or index >= len(originals):
            raise ValueError('Base operation is missing')
        op = copy.deepcopy(originals[index])
        if op.get('strategy') != spec['strategy'] or spec['strategy'] not in ('contour2d', 'bore', 'adaptive2d'):
            raise ValueError('Unsupported app operation strategy')
        tool, profile = spec['tool'], spec['profile']
        op.set('description','BeanCAM_'+spec.get('id',str(index)).replace('~','_'))
        params = {p.get('name'): p for p in op.findall(q('parameter'))}
        def setparam(name, expression, required=False):
            if name not in params:
                if required: raise ValueError('Base template lacks parameter: '+name)
                return
            params[name].set('expression', expression)
        for key in ('rpm','feed','plunge','ramp','stepdown','stepover'):
            if not isinstance(profile.get(key), (int,float)) or profile[key] <= 0:
                raise ValueError('Incomplete material cutting profile: '+key)
        # Use explicit mm/rpm/mm/min expressions even for inch-authored templates.
        expressions = {
            'tool_type': "'flat end mill'", 'tool_unit': "'millimeters'",
            'tool_selectionMethod': "'specific'", 'autoToolSelection':'false',
            'tool_number': str(tool['number']), 'tool_diameterOffset': str(tool['number']),
            'tool_lengthOffset': str(tool['number']), 'tool_compensationOffset': str(tool['number']),
            'tool_diameter': fmt(tool['diameter'])+' mm',
            'tool_fluteLength': fmt(tool['fluteLength'])+' mm',
            'tool_overallLength': fmt(tool['overallLength'])+' mm',
            'tool_bodyLength': fmt(tool['bodyLength'])+' mm',
            'tool_shoulderLength': fmt(tool['shoulderLength'])+' mm',
            'tool_assemblyGaugeLength': fmt(tool['gaugeLength'])+' mm',
            'tool_shaftDiameter': fmt(tool['shaftDiameter'])+' mm',
            'tool_numberOfFlutes': str(tool['flutes']), 'tool_cornerRadius': '0 mm',
            'tool_taperAngle': '0 deg', 'tool_clockwise': 'true',
            'tool_spindleSpeed': fmt(profile['rpm'])+' rpm',
            'tool_rampSpindleSpeed': fmt(profile['rpm'])+' rpm',
            'tool_useFeedPerRevolution': 'false',
            'tool_feedCutting': fmt(profile['feed'])+' mm/min',
            'tool_feedPlunge': fmt(profile['plunge'])+' mm/min',
            'tool_feedRamp': fmt(profile['ramp'])+' mm/min',
            'tool_feedEntry': fmt(profile['feed'])+' mm/min',
            'tool_feedExit': fmt(profile['feed'])+' mm/min',
            'tool_feedTransition': fmt(profile['feed'])+' mm/min',
            'tool_coolant': "'"+profile['coolant']+"'",
            'use_tool_stepdown': 'true', 'tool_stepdown': fmt(profile['stepdown'])+' mm',
            'use_tool_stepover': 'true', 'tool_stepover': fmt(profile['stepover'])+' mm',
        }
        for name, value in expressions.items():
            setparam(name, value, name in ('tool_number','tool_diameter','tool_spindleSpeed','tool_feedCutting','tool_feedPlunge','tool_feedRamp'))
        for name in ('maximumStepdown', 'maximumRoughingStepdown'):
            setparam(name, fmt(profile['stepdown'])+' mm')
        setparam('doMultipleDepths','true')
        if frozen.get('recipe') and spec.get('stage')=='outside-contours':
            # Z-level spacing and ramp descent per revolution are separate.
            # Intersect the source ramp bound with the selected depth. Fusion's
            # Math.min uses semicolons; retain tighter custom expressions intact.
            # Older/custom sources may omit this optional ramp parameter.
            limit=spec['overrides'].get('maximumStepdown',profile['stepdown'])
            ramp_limit=params.get('maximumRampZStepdown')
            if ramp_limit is not None:
                existing=ramp_limit.get('expression')
                if not existing: raise ValueError('Base template has an empty ramp depth limit')
                setparam('maximumRampZStepdown','Math.min(('+existing+'); '+fmt(limit)+' mm)')
        # Author-approved BEAN strategy: 4 mm keeps its protective depth passes;
        # 5/6 mm Adaptive enters helically, then clears at full feature depth.
        # A person's explicit pocket stepdown still takes precedence.
        if (frozen.get('recipe') and spec.get('stage')=='pocket-roughing'
                and spec['strategy']=='adaptive2d'
                and any(abs(tool['diameter']-d)<.01 for d in (5,6))):
            setparam('doMultipleDepths','true' if 'maximumStepdown' in spec['overrides'] else 'false',True)
            setparam('rampType',"'helix'",True)
            # Fusion measures the tool-center circle: .8D sweeps a 1.8D
            # opening with center overlap; 1.8D would leave an uncut .8D core.
            setparam('helicalRampDiameter','tool_diameter * 0.8',True)
        if frozen.get('recipe') and spec.get('stage') in ('pocket-finishing','outside-contours'):
            # These run after the workholding screws are installed: retract above the heads
            # (team direction 2026-11-05) and fully retract between passes. Clearance height
            # stays relative to this retract height in the base template.
            setparam('retractHeight_mode',"'from stock top'",True)
            setparam('retractHeight_offset',CONTOUR_RETRACT,True)
            if 'retractionPolicy' in params:setparam('retractionPolicy',"'full'")
            else:
                params['retractionPolicy']=ET.SubElement(op,q('parameter'),{'expression':"'full'",'name':'retractionPolicy'})
        if frozen.get('recipe'):
            setparam('group_tabs','false')
            setparam('useTabs','false')
            setparam('tabs','false')
        setparam('maximumStepover',fmt(profile['stepover'])+' mm')
        setparam('optimalLoad',fmt(profile['stepover'])+' mm')
        for name,value in spec['overrides'].items():
            if name not in ('stockToLeave','verticalStockToLeave','maximumStepdown','maximumStepover'):
                raise ValueError('Unsupported operation override')
            setparam(name,fmt(value)+' mm',True)
        if 'stockToLeave' in spec['overrides'] or 'verticalStockToLeave' in spec['overrides']:
            setparam('useStockToLeave','true',True)
        old = op.find(q('tool'))
        if old is None: raise ValueError('Base operation has no milling tool')
        op.remove(old)
        preset_id = '{'+str(uuid.uuid5(uuid.NAMESPACE_URL, 'beancam-profile:'+profile['id']))+'}'
        op.set('toolPresetId',preset_id)
        node = ET.Element(q('tool'), {'guid':str(uuid.uuid5(uuid.NAMESPACE_URL, 'beancam:'+tool['id'])),'type':'flat end mill','unit':'millimeters','version':'1.5'})
        ET.SubElement(node,q('description')).text=tool['name']
        expr = ET.SubElement(node,q('expressions'))
        for name,value in expressions.items():
            if name.startswith('tool_'): ET.SubElement(expr,q('expression'),{'parameterKey':name,'value':value})
        ET.SubElement(node,q('nc'),{'number':str(tool['number']),'diameter-offset':str(tool['number']),'length-offset':str(tool['number']),'live-tool':'0','manual-tool-change':'0','break-control':'0','turret':'0'})
        ET.SubElement(node,q('coolant'),{'mode':profile['coolant']})
        ET.SubElement(node,q('material'),{'name':'unspecified'})
        ET.SubElement(node,q('body'),{'diameter':fmt(tool['diameter']),'flute-length':fmt(tool['fluteLength']),'overall-length':fmt(tool['overallLength']),'shaft-diameter':fmt(tool['shaftDiameter']),'body-length':fmt(tool['bodyLength']),'shoulder-length':fmt(tool['shoulderLength']),'assembly-gauge-length':fmt(tool['gaugeLength']),'number-of-flutes':str(tool['flutes']),'taper-angle':'0'})
        ET.SubElement(node,q('motion'),{'clockwise':'yes','feed-mode':'per-minute','spindle-rpm':fmt(profile['rpm']),'ramp-spindle-rpm':fmt(profile['rpm']),'cutting-feedrate':fmt(profile['feed']),'entry-feedrate':fmt(profile['feed']),'exit-feedrate':fmt(profile['feed']),'transition-feedrate':fmt(profile['feed']),'plunge-feedrate':fmt(profile['plunge']),'ramp-feedrate':fmt(profile['ramp'])})
        presets=ET.SubElement(node,q('presets'))
        preset=ET.SubElement(presets,q('preset'),{'id':preset_id,'name':profile['material'],'description':'BeanCAM frozen profile'})
        for name,value in expressions.items():
            if name in ('tool_spindleSpeed','tool_rampSpindleSpeed','tool_feedCutting','tool_feedPlunge','tool_feedRamp','tool_feedEntry','tool_feedExit','tool_feedTransition','tool_coolant','tool_stepdown','tool_stepover','tool_useFeedPerRevolution'): ET.SubElement(preset,q('parameter'),{'key':name,'expression':value,'value':value.split(' ')[0].strip("'")})
        op.insert(0,node)
        replacements.append(op)
    # Replace the base list with only the user's selected operations, in order.
    insert_at=list(root).index(originals[0]) if originals else len(root)
    for op in originals: root.remove(op)
    for offset,op in enumerate(replacements): root.insert(insert_at+offset,op)
    tree.write(path,encoding='utf-8',xml_declaration=True)
