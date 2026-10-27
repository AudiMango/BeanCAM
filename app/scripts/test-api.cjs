const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
require.extensions['.ts']=(m,file)=>m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-test-'));process.env.BEANCAM_DATA_DIR=folder;process.env.BEANCAM_RUNNER_KEY='test-only-key';
const workspace=require('../src/app/api/workspace/route.ts'),processing=require('../src/app/api/processing/route.ts'),runner=require('../src/app/api/runner/route.ts'),{db}=require('../src/lib/store.ts'),{problems,arrange}=require('../src/lib/domain.ts');
const mesh=[{positions:[0,0,0,20,0,0,20,10,0,0,10,0,0,0,3,20,0,3,20,10,3,0,10,3],indices:[0,1,2,0,2,3,4,5,6,4,6,7]}],source={id:'part',name:'test.step',meshes:mesh};let d=db();d.prepare('INSERT INTO parts VALUES(?,?,?,?)').run('part','test.step',Buffer.from('test geometry'),JSON.stringify(mesh));d.close();
const stock={w:100,h:100,t:3,gap:5,margin:5,material:'test'},setup={qty:{part:1},stock,placed:arrange([source],{part:1},stock).placed,machining:{template:'',post:'',origin:'lower-left-top'}};
const get=()=>processing.GET(new Request('http://localhost/api/processing'));
const post=(route,body,auth=false)=>route.POST(new Request('http://localhost/api/test',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer test-only-key'}:{})},body:JSON.stringify(body)}));
async function run(){
assert.deepEqual(problems(setup,[source]),[]);assert(problems({...setup,placed:[...setup.placed,{...setup.placed[0],id:'overlap'}]},[source]).length);
assert.equal((await post(workspace,{action:'save',name:' ',setup})).status,400);assert.equal((await post(workspace,{action:'save',name:'Missing',setup:{...setup,qty:{missing:1}}})).status,400);assert.equal((await post(workspace,{action:'save',name:'Saved test',setup})).status,200);const saved=(await (await workspace.GET()).json()).setups[0];assert.deepEqual(saved.parts,[{id:'part',name:'test.step',quantity:1}]);assert.deepEqual(JSON.parse(saved.json),{...setup,includedParts:saved.parts});
for(const kind of ['post','template']){const f=new FormData();f.append('kind',kind);f.append('file',new File(['fixture'],kind==='post'?'test.cps':'test.f3dhsm-template'));assert.equal((await processing.POST(new Request('http://localhost/api/processing',{method:'POST',body:f}))).status,200)}
for(const a of (await (await get()).json()).assets)setup.machining[a.kind]=a.id;
assert.equal((await post(processing,{action:'settings',stock:{...stock,minimumWeb:1,operations:[{name:'Contour',diameter:6,radialAllowance:0,leadReach:0,external:true}]},machining:setup.machining})).status,200);const settings=await (await get()).json();assert.equal(settings.machine.clearance.operations[0].diameter,6);assert.deepEqual(settings.machine.machining,setup.machining);
async function enqueue(){const r=await post(processing,{action:'generate',name:'Test job',setup}),b=await r.json();assert.equal(r.status,200,JSON.stringify(b));return b.id}
const id=await enqueue();
const secondSetup={...setup,qty:{part:2},placed:arrange([source],{part:2},stock).placed};
const secondResponse=await post(processing,{action:'generate',name:'Second job',setup:secondSetup});assert.equal(secondResponse.status,200);const secondId=(await secondResponse.json()).id;
let queued=await (await get()).json();assert.equal(queued.online,false);assert.deepEqual(queued.jobs.map(j=>j.status),['queued','queued']);assert.deepEqual(queued.jobs.find(j=>j.id===secondId).parts,[{id:'part',name:'test.step',quantity:2}]);
// The returned names belong to saved snapshots even if the source library changes.
d=db();d.prepare('UPDATE parts SET name=? WHERE id=?').run('renamed.step','part');d.close();
assert.equal((await (await get()).json()).jobs.find(j=>j.id===id).parts[0].name,'test.step');assert.equal((await (await workspace.GET()).json()).setups[0].parts[0].name,'test.step');
assert.equal((await post(runner,{runner:'test',action:'claim'})).status,400);
let claim=await (await post(runner,{runner:'test',action:'claim'},true)).json();assert.equal(claim.job.id,id);assert.deepEqual(claim.job.snapshot.placed,setup.placed);
let live=(await (await get()).json()).jobs.find(j=>j.id===id);assert.equal(live.progress.phase,'preparing');assert(live.progress.startedAt>0);assert(live.heartbeatAt>0);
const startedAt=live.progress.startedAt;
const progressRequest={runner:'test',id,token:claim.job.token,action:'progress',stage:'Sheet 1/1 · Generating toolpaths',progress:{phase:'toolpaths',sheet:1,sheets:1,completed:2,total:4}};
assert.equal((await post(runner,{...progressRequest,token:'wrong'},true)).status,400);
assert.equal((await post(runner,{...progressRequest,progress:{phase:'toolpaths',completed:5,total:4}},true)).status,400);
assert.equal((await post(runner,progressRequest,true)).status,200);
live=(await (await get()).json()).jobs.find(j=>j.id===id);assert.equal(live.stage,progressRequest.stage);assert.equal(live.progress.completed,2);assert.equal(live.progress.total,4);assert.equal(live.progress.startedAt,startedAt);
assert.equal((await post(runner,{...progressRequest,stage:'Exporting',progress:{phase:'exporting',sheet:1,sheets:1}},true)).status,200);
live=(await (await get()).json()).jobs.find(j=>j.id===id);assert.equal(live.progress.completed,undefined);assert.equal(live.progress.phase,'exporting');
const secondClaim=(await (await post(runner,{runner:'second',action:'claim'},true)).json()).job;assert.equal(secondClaim.id,secondId);assert.equal((await post(processing,{action:'cancel',id:secondId})).status,200);
const c={runner:'test',id,token:claim.job.token};assert.equal((await (await post(runner,{runner:'second',action:'claim'},true)).json()).job,null);assert.equal((await post(runner,{...c,action:'heartbeat'},true)).status,200);assert.equal((await post(runner,{...c,action:'complete',files:[]},true)).status,400);
const files=['sheet-1.f3d','sheet-1.nc'].map(name=>({name,bytes:Buffer.from('API fixture, not machining output').toString('base64')}));assert.equal((await post(runner,{...c,action:'complete',files},true)).status,200);assert.equal((await post(runner,{...c,action:'complete',files},true)).status,400);
const data=await (await get()).json();assert.equal(data.artifacts.length,2);assert.equal(await (await processing.GET(new Request('http://localhost/api/processing?download='+data.artifacts[0].id))).text(),'API fixture, not machining output');
const cancelId=await enqueue();claim=await (await post(runner,{runner:'test',action:'claim'},true)).json();assert.equal((await post(processing,{action:'cancel',id:cancelId})).status,200);assert.equal((await post(runner,{runner:'test',id:cancelId,token:claim.job.token,action:'complete',files},true)).status,400);
const staleId=await enqueue();claim=await (await post(runner,{runner:'test',action:'claim'},true)).json();d=db();d.prepare('UPDATE jobs SET lease=0 WHERE id=?').run(staleId);d.close();assert.equal((await post(runner,{runner:'test',id:staleId,token:claim.job.token,action:'complete',files},true)).status,400);assert.equal((await (await get()).json()).jobs.find(j=>j.id===staleId).status,'queued','an expired lease requeues the job');const reclaimed=await (await post(runner,{runner:'test',action:'claim'},true)).json();assert.equal(reclaimed.job.id,staleId);d=db();assert.equal(d.prepare('SELECT status FROM jobs WHERE id=?').get(staleId).status,'running');d.close();assert.equal((await post(processing,{action:'cancel',id:staleId})).status,200);
setup.stock.rotations=[0,45,90];setup.placed[0].rot=45;setup.sheetCount=2;const rotatedId=await enqueue();claim=await (await post(runner,{runner:'test',action:'claim'},true)).json();assert.equal(claim.job.id,rotatedId);assert.equal(claim.job.snapshot.placed[0].rot,45);assert.equal(claim.job.snapshot.sheetCount,2);
console.log('PASS: offline multi-job queue, FIFO pickup, frozen part names/quantities, saved setup contents, layout checks, save/reopen, machine defaults, asset uploads, angled submission, authentication, exclusive claims, heartbeat, artifact requirements, downloads, cancellation, expired leases.');}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(folder,{recursive:true,force:true}));
