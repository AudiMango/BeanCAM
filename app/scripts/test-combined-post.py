"""Exercise native-post hook ordering with a JS host, without simulating actual CAM."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('combined',root/'fusion/BeanCAM/combined.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
groups=[dict(sequence=1,stage='bores',tool=2,operations=['b1','b2']),dict(sequence=2,stage='pocket-roughing',tool=2,operations=['p1','p2']),dict(sequence=3,stage='outside-contours',tool=2,operations=['o'])]
plan=m.combined_program(1,groups);assert plan['file']=='sheet-1-one-path-t2.nc'
try:m.combined_program(1,[groups[0],{**groups[1],'tool':3}])
except ValueError:pass
else:raise AssertionError('Mixed cutters accepted')
try:m.prepare_post('unsupported',groups,{})
except ValueError:pass
else:raise AssertionError('Unsupported post accepted')
base='''// grblHAL safePositionMethod spindleDelay
function onOpen() {}
function setProperty(property, value) { props[property]=value; }
function writeRetract() {}
function onClose() {}
function onSection() {
  retracted = false; // specifies that the tool has been retracted to the safe plane
  if (index==0) {writeRetract(Z);}
  if (retracted) {writeBlock("G0", "X"+ (100+index), "Y200");writeBlock("G0","Z38.1");}
  writeBlock("SECTION",name); position={x:10+index,y:20+index,z:3};
}
'''
code=m.prepare_post(base,groups,{id:id for g in groups for id in g['operations']})
harness=r'''
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
let log=[];const format=prefix=>({format:n=>prefix+n,reset:()=>{}});
const modal=prefix=>{let previous;return {format:n=>{if(n===previous)return '';previous=n;return prefix+n},reset:()=>{previous=undefined}}};
const c={props:{spindleDelay:2},index:0,name:'b1',position:{x:10,y:20,z:3},retracted:false,
 X:0,Y:1,Z:2,tool:{number:2,clockwise:true},spindleSpeed:20000,
 currentSection:{workPlane:{forward:{}},isMultiAxis:()=>false,workOffset:1},
 isSameDirection:()=>true,Vector:function(){},getPreviousSection:()=>({workOffset:1}),
 getParameter:()=>c.name,getCurrentPosition:()=>c.position,getProperty:key=>c.props[key],
 gAbsIncModal:modal('G'),gFormat:format('G'),gMotionModal:modal('G'),gPlaneModal:modal('G'),
 xOutput:format('X'),yOutput:format('Y'),zOutput:format('Z'),sOutput:format('S'),mFormat:format('M'),xyzFormat:format(''),
 COMMAND_STOP_SPINDLE:'stop',COMMAND_STOP:'pause',COMMAND_END:'end',COOLANT_OFF:0,
 onCommand:v=>log.push(v==='stop'?'M5':v==='pause'?'M0':v),setCoolant:()=>log.push('M9'),
 onImpliedCommand:()=>{},onDwell:v=>log.push('G4 P'+v),writeComment:v=>log.push('('+v+')'),
 writeBlock:(...a)=>log.push(a.join(' ')),error:v=>{throw Error(v)}};
vm.createContext(c);vm.runInContext(fs.readFileSync(process.argv[2],'utf8'),c);c.onOpen();
assert.equal(c.props.initPositioning,false);assert.equal(c.props.splitFile,'none');
for (const [i,name] of ['b1','b2','p1','p2','o'].entries()){c.index=i;c.name=name;c.onSection()}
c.onClose();
assert.equal(log.filter(v=>v==='M0').length,2);assert.equal(log.filter(v=>/G53 G0 X0 Y0/.test(v)).length,1);
assert(!log.some(v=>/G28/.test(v)));assert.equal(log.at(-1),'M30');
for (let i=0;i<log.length;i++) if(log[i]==='M0'){
 assert(log.slice(0,i).some(v=>v==='M5'));
 assert(/G53 G0 Z0/.test(log[i+2]),log.slice(i,i+7).join('\n'));
 assert(/^G0 X/.test(log[i+3]));assert.equal(log[i+4],'S20000 M3');assert.equal(log[i+5],'G4 P2');
 assert(/^G0 X/.test(log[i+6]));assert.equal(log[i+7],'G0 Z38.1');
}
c.name='o';c.tool.number=3;assert.throws(()=>c.onSection(),/Tool change/);
console.log('PASS: native post hooks: one pause per group boundary, Z before park, post-bore XY park only, raised return before next descent, explicit spindle stop/restart/dwell, no G28, mixed-tool rejection.');
'''
with tempfile.TemporaryDirectory() as folder:
    post=Path(folder)/'post.js';post.write_text(code)
    js=Path(folder)/'test.cjs';js.write_text(harness)
    subprocess.run(['node',str(js),str(post)],check=True)
# Optional compatibility check against the local reviewed post, never mutate its asset.
post=root/'data/posts/grblHAL.cps'
if post.exists():assert 'beanCAMOriginalSection' in m.prepare_post(post.read_bytes(),groups,{id:id for g in groups for id in g['operations']})
