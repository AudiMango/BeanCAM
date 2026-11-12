// Crash recovery and retries: expired runner leases requeue jobs (3 attempts),
// temporary runner failures requeue, others fail; manual Retry adds a linked job.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-recovery-test-'));process.env.BEANCAM_DATA_DIR=folder;process.env.BEANCAM_ALLOW_UNCHECKED='true';process.env.BEANCAM_RUNNER_KEY='test-only-key';
const {db}=require('../src/lib/store.ts'),runner=require('../src/app/api/runner/route.ts'),processing=require('../src/app/api/processing/route.ts');
const post=(route,body,auth=false)=>route.POST(new Request('http://localhost/api/test',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer test-only-key'}:{})},body:JSON.stringify(body)}));
const call=async(action,data={})=>{const r=await post(runner,{runner:'recovery-test',action,...data},true);return {status:r.status,body:await r.json()}};
const jobs=async()=>(await (await processing.GET(new Request('http://localhost/api/processing'))).json()).jobs;
const job=async id=>(await jobs()).find(j=>j.id===id);
const expire=id=>{const d=db();d.prepare('UPDATE jobs SET lease=0 WHERE id=?').run(id);d.close()};
const snapshot={qty:{part:1},placed:[],stock:{w:100,h:100,t:3},parts:[{id:'part',name:'test.step'}],machining:{template:'template',post:'post',origin:'lower-left-top'}};
(async()=>{
 let d=db();d.prepare('INSERT INTO parts VALUES(?,?,?,?)').run('part','test.step',Buffer.from('step'),'[]');
 for(const kind of ['template','post'])d.prepare('INSERT INTO assets VALUES(?,?,?,?,?)').run(kind,kind,kind,Buffer.from(kind),'');
 const insert=(id,created)=>d.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?)').run(id,'Recovery test',JSON.stringify(snapshot),'queued','Waiting for Fusion',null,0,created,null);
 insert('crash','2026-01-01T00:00:00Z');d.close();

 // A runner that stops responding: requeued twice, then failed after the third attempt.
 for(const attempt of [1,2,3]){
  const claim=await call('claim');assert.equal(claim.body.job.id,'crash');expire('crash');
  const j=await job('crash');assert.equal(j.attempts.length,attempt);assert.equal(j.attempts.at(-1).reason,'runner-disconnected');
  if(attempt<3){assert.equal(j.status,'queued');assert.equal(j.stage,`Requeued after runner stopped responding (attempt ${attempt+1} of 3)`);assert.equal(j.progress,null,'progress resets for the new attempt')}
  else{assert.equal(j.status,'failed');assert.equal(j.error,'Stopped after 3 attempts. Last: The Fusion runner stopped responding.')}
  assert.equal(j.attempts.at(-1).error,'The Fusion runner stopped responding.');
  assert.equal((await call('complete',{id:'crash',token:claim.body.job.token,files:[]})).status,400,'a stale runner cannot publish');
 }
 assert.equal((await job('crash')).maxAttempts,3);
 console.log('PASS: expired runner leases requeue the job with an attempt log, then fail after three attempts; stale runners cannot publish.');

 // Runner-reported failures: temporary ones requeue, others fail immediately.
 d=db();insert('flaky','2026-01-02T00:00:00Z');d.close();
 let claim=await call('claim');assert.equal(claim.body.job.id,'flaky');
 assert.equal((await call('fail',{id:'flaky',token:claim.body.job.token,error:'Toolpath upload failed: connection reset',retryable:'yes'})).status,400,'retry flag must be boolean');
 assert.equal((await call('fail',{id:'flaky',token:claim.body.job.token,error:'Toolpath upload failed: connection reset',retryable:true})).status,200);
 let j=await job('flaky');assert.equal(j.status,'queued');assert.match(j.stage,/temporary failure \(attempt 2 of 3\)/);
 claim=await call('claim');assert.equal(claim.body.job.id,'flaky');
 await call('fail',{id:'flaky',token:claim.body.job.token,error:'Generation failed: Traceback (most recent call last):\n  File "C:\\Users\\student\\runner.py", line 9\nGeometryReview: Stepped pocket needs review\n'});
 j=await job('flaky');assert.equal(j.status,'failed');assert.equal(j.error,'GeometryReview: Stepped pocket needs review','tracebacks keep only the final exception');assert.equal(j.attempts.at(-1).error,j.error);assert.deepEqual(j.attempts.map(a=>a.reason),['temporary-failure','failed']);
 console.log('PASS: only failures the runner marks temporary are requeued; geometry and validation failures fail at once.');

 // Manual retry keeps the failed attempt and links a new job; no duplicates.
 let r=await post(processing,{action:'retry',id:'flaky'});const retried=(await r.json()).id;assert.equal(r.status,200);
 const next=await job(retried);assert.equal(next.status,'queued');assert.equal(next.retryOf,'flaky');assert.deepEqual(next.parts,[{id:'part',name:'test.step',quantity:1}]);assert.equal((await job('flaky')).status,'failed','failed attempt stays in history');
 r=await post(processing,{action:'retry',id:'flaky'});assert.equal(r.status,400);assert.match((await r.json()).error,/already queued/);
 r=await post(processing,{action:'retry',id:retried});assert.equal(r.status,400,'queued jobs cannot be retried');assert.equal((await r.json()).error,'Only failed or cancelled jobs can be retried');
 assert.equal((await post(processing,{action:'cancel',id:retried})).status,200);
 r=await post(processing,{action:'retry',id:retried});assert.equal(r.status,200,'cancelled jobs can be retried');
 d=db();d.prepare('DELETE FROM parts WHERE id=?').run('part');d.close();
 r=await post(processing,{action:'retry',id:'crash'});assert.equal(r.status,400);assert.match((await r.json()).error,/test\.step was removed/);
 console.log('PASS: Retry queues a linked copy of the frozen job, keeps the failed one, refuses duplicates, active jobs and removed sources.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
