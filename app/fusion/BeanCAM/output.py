"""Pure planning for numbered operation/tool NC files and run instructions."""
STAGES=('bores','pocket-roughing','pocket-finishing','internal-contours','outside-contours')

def operation_name(spec):
    return 'BeanCAM_'+spec['id'].replace('~','_')

def stage_for(spec):
    return spec.get('stage') or ('bores' if spec['strategy']=='bore' else 'pocket-roughing' if spec['strategy']=='adaptive2d' else 'internal-contours')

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
        'Secure the stock to the machine bed. No extra CAM clamp allowance is applied.',
        'Run every bore NC file before proceeding.',
        'Stop after the last bore file. Install workholding screws through the bored part holes into the spoilboard.',
        'Run remaining numbered files in sequence. Outside contours are last.',
    ] if screws else ['Run the numbered operation/tool files in sequence.'])

def screw_holes(holes,placements):
    """Bored holes as screw candidates: centre (work mm), diameter and placed part."""
    result=[]
    for hole in holes:
        index=hole['model']
        if not isinstance(index,int) or not 0<=index<len(placements):
            raise RuntimeError('Bored hole does not belong to a placed part')
        result.append(dict(placement=placements[index]['id'],x=round(hole['x'],4),
                           y=round(hole['y'],4),diameter=round(hole['diameter'],4),
                           **({'counterbored':True} if hole.get('counterbored') else {})))
    return result
