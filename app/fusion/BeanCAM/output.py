"""Pure planning for numbered operation/tool NC files and run instructions."""
STAGES=('bores','pocket-roughing','pocket-finishing','internal-contours','outside-contours')

def operation_name(spec):
    return 'BeanCAM_'+spec['id'].replace('~','_')

def stage_for(spec):
    return spec.get('stage') or ('bores' if spec['strategy']=='bore' else 'pocket-roughing' if spec['strategy']=='adaptive2d' else 'internal-contours')

def choose_tool(candidates, maximum_diameter):
    """Select the first fitting candidate; never infer fit from a failed toolpath."""
    if maximum_diameter is None:
        if len(candidates)==1: return candidates[0]
        raise ValueError('Feature-aware 6 mm / 5 mm tool selection needs the Fusion geometry adapter; no tool was guessed')
    for candidate in candidates:
        if candidate['tool']['diameter'] < maximum_diameter-0.001:
            return candidate
    raise ValueError('No permitted cutter fits this feature; review geometry')

def group_outputs(sheet, entries, screws=False):
    grouped={}
    for entry in entries:
        if entry['stage'] not in STAGES: raise ValueError('Unknown operation stage')
        key=(entry['stage'],entry['tool'])
        grouped.setdefault(key,[]).append(entry['id'])
    if screws and not any(key[0]=='bores' for key in grouped):
        raise ValueError('Bore operations are required before installing screw workholding')
    groups=[]
    for index,((stage,tool),ids) in enumerate(sorted(grouped.items(),key=lambda pair:(STAGES.index(pair[0][0]),pair[0][1]))):
        groups.append(dict(sequence=index+1,stage=stage,tool=tool,operations=ids,file=f'sheet-{sheet}-{index+1:02d}-{stage}-t{tool}.nc',installScrewsAfter=False))
    bores=[group for group in groups if group['stage']=='bores']
    if screws and bores: bores[-1]['installScrewsAfter']=True
    return dict(schema=1,sheet=sheet,groups=groups,instructions=[
        'Secure the stock using toe clamps. No extra CAM clamp allowance is applied.',
        'Run every bore NC file before proceeding.',
        'Stop after the last bore file. Install wood screws through part holes into the wasteboard.',
        'Run remaining numbered files in sequence. Outside contours are last.',
    ] if screws else ['Run the numbered operation/tool files in sequence.'])
