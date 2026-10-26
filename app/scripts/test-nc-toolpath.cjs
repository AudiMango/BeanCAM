// Posted-NC reader for the 3D toolpath viewer: geometry, modes, timing and BeanCAM program structure.
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {parseToolpath,toolAt,segmentsDone,MOVE_RAPID,MOVE_CUT,MOVE_PLUNGE,MOVE_AIR,defaultRapidRates}=require('../src/lib/nc-toolpath.ts');
const near=(a,b,eps=1e-6)=>assert(Math.abs(a-b)<=eps,`${a} != ${b}`);
const seg=(p,i)=>Array.from(p.positions.subarray(i*6,i*6+6));
const last=p=>seg(p,p.segmentCount-1);

// Modal motion, kinds and unknown start positions.
let p=parseToolpath('G21 G90 G17\nG0 X10 Y10\nZ5\nG1 Z-2 F100\nX20\nY20\nG0 Z5\nX30');
assert.equal(p.segmentCount,5,'first XY move from an unknown Z is not drawn');
assert.deepEqual(Array.from(p.kinds),[MOVE_PLUNGE,MOVE_CUT,MOVE_CUT,MOVE_RAPID,MOVE_RAPID]);
assert.deepEqual(seg(p,1),[10,10,-2,20,10,-2]);assert.equal(p.lines[1],4);
p=parseToolpath('G0 X0 Y0 Z5\nG1 X10 F500');assert.equal(p.kinds[0],MOVE_AIR,'feed above stock top');
// Units and incremental moves.
p=parseToolpath('G20 G90\nG0 X1 Y1 Z0\nG1 X2 Z-0.1 F10\nG91 X1');near(last(p)[3],76.2,1e-4);near(p.feeds[0],254,1e-6);
assert.throws(()=>parseToolpath('G91\nG1 X1 Y1 Z1 F100'),/unknown position/);
// Arcs: CCW, CW full circle, radius form, absolute centres, other planes, helical.
p=parseToolpath('G21\nG0 X10 Y0 Z-1\nG3 X0 Y10 I-10 J0 F100');assert(p.segmentCount>10);near(last(p)[4],10);assert(Array.from({length:p.segmentCount},(_,i)=>seg(p,i)).every(s=>s[3]>=-1e-6&&s[4]>=-1e-6));
p=parseToolpath('G0 X10 Y0 Z-1\nG2 X10 Y0 I-10 J0 F100');const ys=Array.from({length:p.segmentCount},(_,i)=>seg(p,i)[4]);assert(ys.some(y=>y<0)&&ys.some(y=>y>0));
p=parseToolpath('G0 X0 Y0 Z-1\nG3 X10 Y0 R5 F100');assert(p.segmentCount>20);
p=parseToolpath('G0 X10 Y0 Z-1\nG90.1 G3 X0 Y10 I0 J0 F100');near(last(p)[3],0);
p=parseToolpath('G0 X10 Y4 Z1\nG18 G3 X9 Z0 I-1 K0 F100');near(last(p)[3],9);near(last(p)[4],4);near(last(p)[5],0);
p=parseToolpath('G0 X3 Y10 Z1\nG19 G2 Y9 Z0 J-1 K0 F100');near(last(p)[3],3);near(last(p)[4],9);near(last(p)[5],0);
// A YZ-plane arc bulges in Z, not in X (the grblHAL lead-in on Part 48).
p=parseToolpath('G0 X17 Y30 Z0.4\nG19 G3 Y30.4 Z0 J0.4 K0 F540');assert(Array.from({length:p.segmentCount},(_,i)=>seg(p,i)).every(s=>Math.abs(s[3]-17)<1e-6));assert(Array.from({length:p.segmentCount},(_,i)=>seg(p,i)[5]).some(z=>z<0.4-1e-3&&z>1e-3));
// Helical bore: Z descends linearly while XY circles.
p=parseToolpath('G0 X20.5 Y20 Z0\nG3 X20.5 Y20 Z-3 I-0.5 J0 F300');near(last(p)[5],-3,1e-5);
for(let i=1;i<p.segmentCount;i++)assert(seg(p,i)[5]<seg(p,i-1)[5]+1e-9);
const mid=seg(p,Math.floor(p.segmentCount/2));near(Math.hypot(mid[3]-20,mid[4]-20),0.5,1e-4);
// Rejections: offsets, cycles, bad arcs, macros, rotary axes, subprograms, unreadable words.
for(const text of ['G92 X10','G81 X1 Y1','G0 X0 Y0 Z-1\nG2 X20 Y0 R1','G0 X0 Y0 Z-1\nG1 X#1 Y20','G0 X0 Y0 Z-1\nG1 X[2+3]','G0 X0 Y0 Z-1\nG1 A90','O123\nG0 X0 Y0 Z-1\nG1 X1','G0 X0 Y0 Z-1\nG1 XNaN','G55\nG0 X1 Y1 Z1','G93 G1 X1'])assert.throws(()=>parseToolpath(text),undefined,text);
assert.throws(()=>parseToolpath('G21\nG90'),/No drawable/);
console.log('PASS: 3D modal motion, units, incremental moves, CW/CCW/full/R/absolute-centre arcs in XY/XZ/YZ, helical bores, move kinds and unsupported-mode rejection.');

// Time estimates: per-axis rapid limits, feed capped by axis limits, dwells.
p=parseToolpath('G21 G90\nG0 X0 Y0 Z0\nG0 X50.8 Y25.4 Z-25.4\nG1 X100 F1000\nG1 Z-100 F10000\nG4 P2\nG1 X101',{rapid:{xy:5080,z:2540}});
near(p.endTimes[0],0.6,1e-9);near(p.endTimes[1]-p.startTimes[1],49.2/1000*60,1e-9);near(p.endTimes[2]-p.startTimes[2],74.6/2540*60,1e-9,'plunge capped at Z rapid limit');
near(p.startTimes[3]-p.endTimes[2],2,1e-9);near(p.totals.dwellTime,2);near(p.totals.time,p.endTimes[3]);
assert.deepEqual(defaultRapidRates,{xy:5080,z:2540});
p=parseToolpath('G20\nG0 X0 Y0 Z0\nG1 X1 F10');near(p.totals.time,6,1e-9);
p=parseToolpath('G0 X0 Y0 Z0\nG1 X10');assert(p.warnings.some(w=>/no feed rate/.test(w)));
// Playback helpers.
p=parseToolpath('G0 X0 Y0 Z0\nG1 X60 F60\nX120');assert.equal(segmentsDone(p.endTimes,0),0);assert.equal(segmentsDone(p.endTimes,60),1);
let at=toolAt(p,30);assert.equal(at.segment,0);near(at.point[0],30,1e-4);at=toolAt(p,90);assert.equal(at.segment,1);near(at.point[0],90,1e-4);near(toolAt(p,1e9).point[0],120,1e-4);
assert.equal(toolAt(p,60).segment,0,'a boundary reports the move just finished');p=parseToolpath('G0 X0 Y0 Z0\nG1 X60 F60\nG4 P5\nX120');at=toolAt(p,62);assert.equal(at.segment,0);near(at.point[0],60,1e-4);
console.log('PASS: time estimates use 200/100 ipm defaults, per-axis rapid and feed caps, inch feeds and dwells; playback position interpolates within moves.');

// Machine coordinates and homes are gaps, never invented lines.
p=parseToolpath('G0 X1 Y1 Z-1\nG1 X2 F100\nG53 G0 Z0\nG0 X5 Y5\nZ1\nG1 Z-1\nG28 G91 Z0');
assert.equal(p.segmentCount,2,'moves from an unknown Z after G53 are not drawn');assert.deepEqual(last(p),[5,5,1,5,5,-1]);
assert.equal(p.events.filter(e=>e.kind==='gap').length,2);assert.equal(p.warnings.length,2);
// Stock checks.
p=parseToolpath('G0 X5 Y5 Z1\nG1 Z-7 F100\nX-5\nG0 Z5',{stock:{w:50,h:50,t:6.35}});assert(p.warnings.some(w=>/below the stock bottom/.test(w)));assert(p.warnings.some(w=>/outside the stock outline \(first at line 3\)/.test(w)));
p=parseToolpath('G0 X5 Y5 Z1\nG1 Z-6.35 F100\nX40',{stock:{w:50,h:50,t:6.35}});assert.equal(p.warnings.length,0,'through cuts to the stock bottom are expected');
console.log('PASS: G53/G28 moves become undrawn gaps; below-bottom and outside-stock cutting is reported.');

// BeanCAM one-path structure: sections, pauses with messages, tool header and stock bounds.
const fixture=fs.readFileSync(path.join(__dirname,'fixtures/synthetic-one-path-t2.nc'),'utf8');
p=parseToolpath(fixture,{stock:{w:100,h:80,t:6.35}});
assert.deepEqual(p.sectionList.map(s=>[s.stage,s.feature]),[['bores',null],['pocket-roughing',1],['outside-contours',1]]);
assert.deepEqual(p.events.filter(e=>e.kind==='pause').map(e=>e.message),['INSTALL SCREWS - resume when clear','CHECK OPERATION - resume when clear']);
assert.deepEqual(p.headerTools,{2:4});assert(Array.from(p.tools).every(t=>t===2));assert.equal(p.totals.pauses,2);near(p.totals.dwellTime,6);
near(p.bounds.min[2],-6.35);assert.equal(p.warnings.length,1,p.warnings.join());assert(/G53/.test(p.warnings[0]));
const sections=Array.from(p.sections);for(let i=1;i<sections.length;i++)assert(sections[i]>=sections[i-1],'sections are in program order');
assert(Array.from(p.kinds).includes(MOVE_PLUNGE)&&Array.from(p.kinds).includes(MOVE_AIR));
for(let i=1;i<p.segmentCount;i++)assert(p.startTimes[i]>=p.endTimes[i-1]-1e-9,'time never runs backwards');
const crlf=parseToolpath(fixture.replace(/\n/g,'\r\n'),{stock:{w:100,h:80,t:6.35}});assert.equal(crlf.segmentCount,p.segmentCount);assert.deepEqual(crlf.sectionList.map(s=>s.name),p.sectionList.map(s=>s.name));assert.deepEqual(crlf.events.map(e=>e.message),p.events.map(e=>e.message),'Windows line endings (as posted by Fusion) read identically');
console.log('PASS: synthetic BeanCAM one-path program: bores → pocket → outside sections, screw/check pauses, T2 4 mm header, no false stock warnings; CRLF line endings.');

// Optional: a real local output (never committed), e.g. BEANCAM_SAMPLE_NC=../sheet-1-one-path-t2.nc
if(process.env.BEANCAM_SAMPLE_NC){const started=Date.now();p=parseToolpath(fs.readFileSync(process.env.BEANCAM_SAMPLE_NC,'utf8'));assert(p.segmentCount>0);console.log(`PASS: local sample ${path.basename(process.env.BEANCAM_SAMPLE_NC)}: ${p.segmentCount} segments, ${p.sectionList.length} sections, ${p.totals.pauses} pauses, ${Math.round(p.totals.time)} s estimated, read in ${Date.now()-started} ms.`)}
