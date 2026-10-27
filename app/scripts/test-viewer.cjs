// Exercise the real viewer effect with real Three.js geometry/cameras and a stub GPU.
// Reproduce mounting in a hidden dialog, then opening/resizing it for every saved STEP.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),ts=require('typescript'),THREE=require('three'),{DatabaseSync}=require('node:sqlite');
require('react/jsx-runtime');
require.extensions['.ts']=require.extensions['.tsx']=(m,file)=>m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
let effects=[],ref=0,container,resize,renders=0,disposed=0;
const react={useEffect:fn=>effects.push(fn),useRef:value=>({current:ref++===0?container:value}),useState:value=>[value,()=>{}]};
class Renderer{constructor(){this.domElement={setAttribute(){},addEventListener(){},removeEventListener(){},remove(){},style:{}}}setPixelRatio(){}setClearColor(){}setSize(w,h){assert(w>0&&h>0)}render(scene,camera){assert(camera.position.toArray().every(Number.isFinite),'Camera position must stay finite');assert(camera.projectionMatrix.elements.every(Number.isFinite),'Projection must stay finite');renders++}dispose(){disposed++}forceContextLoss(){}}
class Controls{constructor(){this.target=new THREE.Vector3()}update(){}addEventListener(){}dispose(){}}
const original=Module._load;Module._load=function(name,...args){if(name==='react')return react;if(name==='three')return {...THREE,WebGLRenderer:Renderer};if(name==='three/addons/controls/OrbitControls.js')return {OrbitControls:Controls};return original.call(this,name,...args)};
global.devicePixelRatio=1;global.ResizeObserver=class{constructor(fn){resize=fn}observe(){}disconnect(){}};
const Scene=require('../src/components/CadScene.tsx').default;Module._load=original;
const d=new DatabaseSync(path.join(process.env.BEANCAM_DATA_DIR||path.join(__dirname,'../data'),'beancam.sqlite'),{readOnly:true}),parts=d.prepare('SELECT name,mesh FROM parts').all();d.close();assert(parts.length>=3,'Needs at least 3 saved STEP parts: upload STEP files in BeanCAM first, or set BEANCAM_DATA_DIR to a data folder that has them');
for(let cycle=0;cycle<2;cycle++)for(const part of parts){effects=[];ref=0;resize=null;container={clientWidth:0,clientHeight:0,appendChild(){}};const before=renders;Scene({meshes:JSON.parse(part.mesh)});const cleanup=effects.map(fn=>fn());assert.equal(renders,before,'Hidden dialog must not render or fit');container.clientWidth=880;container.clientHeight=500;resize();assert(renders>before,'Opening dialog must fit and render');container.clientWidth=390;resize();cleanup.reverse().forEach(fn=>fn?.());console.log('PASS: '+part.name+' open / resize / close, cycle '+(cycle+1));}
assert.equal(disposed,parts.length*2);console.log('PASS: all renderer instances disposed; no invalid camera values on repeated previews.');
