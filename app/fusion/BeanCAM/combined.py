"""Optional same-tool program planning and grblHAL native-post pause hooks."""
import json

MODE = 'same-tool-pauses-v1'

def combined_program(sheet, groups):
    if not groups or len({g['tool'] for g in groups}) != 1:
        raise ValueError('One path manufacturing requires the same cutter for every group on the sheet')
    tool = groups[0]['tool']
    return dict(file=f'sheet-{sheet}-one-path-t{tool}.nc', tool=tool,
                groups=[g['sequence'] for g in groups], pauseBetweenGroups=True,
                parkAfterBores=True, machineHome=dict(x=0,y=0,z=0))


def prepare_post(source, groups, names):
    """Wrap the reviewed 3-axis grblHAL post, never splice already posted NC."""
    if isinstance(source, bytes): source = source.decode('utf-8-sig')
    marker = '  retracted = false; // specifies that the tool has been retracted to the safe plane'
    required = ('function onSection()', 'function onClose()', 'function writeRetract()',
                'function setProperty(property, value)', 'safePositionMethod', 'spindleDelay', 'grblHAL')
    if any(s not in source for s in required) or source.count(marker) != 1:
        raise ValueError('One path manufacturing requires the reviewed compatible grblHAL post')
    if len({g['tool'] for g in groups}) != 1: raise ValueError('A combined program cannot contain a tool change')
    mapping = {}
    for g in groups:
        for operation in g['operations']:
            if operation not in names: raise ValueError('Missing operation identity for combined post')
            mapping[names[operation]] = dict(sequence=g['sequence'],stage=g['stage'],tool=g['tool'])
    source = source.replace(marker, '  retracted = beanCAMBoundaryRetracted; beanCAMBoundaryRetracted = false;')
    return source + '\n' + HOOKS.replace('__BEANCAM_GROUPS__', json.dumps(mapping,separators=(',',':')))


HOOKS = r'''
// BeanCAM same-tool-pauses-v1: machine home is G53 X0 Y0 Z0, not G28 or G54 zero.
var beanCAMGroups = __BEANCAM_GROUPS__;
var beanCAMPreviousGroup;
var beanCAMBoundaryRetracted = false;
var beanCAMOriginalSection = onSection;
var beanCAMOriginalOpen = onOpen;
function beanCAMMachineZ() {
  gMotionModal.reset();
  writeBlock(gFormat.format(90), gFormat.format(53), gFormat.format(0), "Z0");
  zOutput.reset(); retracted = true;
}
// The source post forces G28 for Z even in G53 mode. Combined mode explicitly uses G53.
writeRetract = function() {
  if (!arguments.length) {error("No retract axis"); return;}
  for (var n=0;n<arguments.length;n++) {
    if (arguments[n] == Z) {beanCAMMachineZ();}
    else if (arguments[n] == X || arguments[n] == Y) {
      if (!retracted) {error("Retract Z before XY"); return;}
      writeBlock(gFormat.format(90),gFormat.format(53),gFormat.format(0),arguments[n] == X ? "X0" : "Y0");
      xOutput.reset(); yOutput.reset();
    } else {error("Unsupported retract axis"); return;}
  }
};
onOpen = function() {
  setProperty("safePositionMethod", "G53");
  setProperty("initPositioning", false);
  setProperty("splitFile", "none");
  beanCAMOriginalOpen();
};
onSection = function() {
  var name = getParameter("operation-comment", "");
  var group = beanCAMGroups[name];
  if (!group) {error("Unmapped operation in combined program: " + name); return;}
  if (!isSameDirection(currentSection.workPlane.forward, new Vector(0,0,1)) || currentSection.isMultiAxis()) {
    error("One path manufacturing only supports fixed 3-axis operations"); return;
  }
  if (tool.number != group.tool || (beanCAMPreviousGroup && group.tool != beanCAMPreviousGroup.tool)) {
    error("Tool change in combined program"); return;
  }
  if (currentSection.workOffset != 0 && currentSection.workOffset != 1) {
    error("One path manufacturing requires the reviewed G54 stock setup"); return;
  }
  if (beanCAMPreviousGroup && (currentSection.workOffset != getPreviousSection().workOffset ||
      (currentSection.getForceToolChange && currentSection.getForceToolChange()))) {
    error("Work-offset or forced tool change in combined program"); return;
  }
  if (beanCAMPreviousGroup && group.sequence != beanCAMPreviousGroup.sequence) {
    var resume = getCurrentPosition();
    if (!isFinite(resume.x) || !isFinite(resume.y)) {error("Unknown return position"); return;}
    writeComment("BEANCAM PAUSE AFTER " + beanCAMPreviousGroup.stage);
    beanCAMMachineZ();
    onCommand(COMMAND_STOP_SPINDLE);
    setCoolant(COOLANT_OFF);
    if (beanCAMPreviousGroup.stage == "bores") {
      writeBlock(gFormat.format(90),gFormat.format(53),gFormat.format(0),"X0","Y0");
      writeComment("INSTALL SCREWS - resume when clear");
    } else {writeComment("CHECK OPERATION - resume when clear");}
    onCommand(COMMAND_STOP);
    // Re-establish the modal state and raised Z before ANY return XY, including after jogging.
    writeBlock(gFormat.format(90),gFormat.format(21),gFormat.format(17),gFormat.format(94),gFormat.format(54));
    beanCAMMachineZ();
    writeBlock(gFormat.format(0),"X"+xyzFormat.format(resume.x),"Y"+xyzFormat.format(resume.y));
    xOutput.reset(); yOutput.reset(); zOutput.reset();
    sOutput.reset();
    writeBlock(sOutput.format(spindleSpeed),mFormat.format(tool.clockwise ? 3 : 4));
    if (getProperty("spindleDelay") > 0) {onDwell(getProperty("spindleDelay"));}
    gMotionModal.reset(); gAbsIncModal.reset(); gPlaneModal.reset();
    beanCAMBoundaryRetracted = true;
  }
  beanCAMOriginalSection();
  beanCAMPreviousGroup = group;
};
onClose = function() {
  beanCAMMachineZ();
  onCommand(COMMAND_STOP_SPINDLE);
  setCoolant(COOLANT_OFF);
  onImpliedCommand(COMMAND_END);
  writeBlock(mFormat.format(30));
};
'''
