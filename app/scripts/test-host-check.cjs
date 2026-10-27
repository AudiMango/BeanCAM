// DNS rebinding: every API route answers only for this computer's names and addresses
// (plus BEANCAM_ALLOWED_HOSTS); browser writes also need a matching Origin.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-host-'));process.env.BEANCAM_DATA_DIR=folder;process.env.BEANCAM_RUNNER_KEY='host-test-only';process.env.BEANCAM_ALLOWED_HOSTS=' BeanCAM.Team.example:3002 ,fd00::5,';
const {allowedHosts,HOST_MESSAGE}=require('../src/lib/host-check.ts');
const routes=Object.fromEntries(['processing','workspace','preview','profiles','runner','remove'].map(n=>[n,require(`../src/app/api/${n}/route.ts`)]));
const call=(route,method,headers={})=>routes[route][method](new Request(`http://localhost/api/${route}`,{method,headers:{'content-type':'application/json',authorization:'Bearer host-test-only',...headers},...(method==='POST'?{body:'{}'}:{})}));
(async()=>{
 const names=allowedHosts(),own=os.hostname().toLowerCase(),lan=Object.values(os.networkInterfaces()).flat().find(a=>a&&a.family==='IPv4'&&!a.internal)?.address;
 for(const name of ['localhost','127.0.0.1','[::1]',own,own.endsWith('.local')?own.slice(0,-6):own+'.local','beancam.team.example','[fd00::5]',...(lan?[lan]:[])])assert(names.has(name),`${name} is allowed`);
 const endpoints=[['processing','GET'],['processing','POST'],['workspace','GET'],['workspace','POST'],['preview','GET'],['profiles','GET'],['profiles','POST'],['runner','POST'],['remove','POST']];
 for(const [route,method] of endpoints){
  for(const host of ['attacker.example','attacker.example:3002','localhost.attacker.example','0.0.0.0:3002']){const r=await call(route,method,{host});assert.equal(r.status,403,`${method} /api/${route} refuses Host ${host}`);assert.deepEqual(await r.json(),{error:HOST_MESSAGE})}
  for(const host of ['localhost:3002','127.0.0.1:3002','[::1]:3002',`${own}:3002`,'BEANCAM.team.example:8080',...(lan?[lan+':3002']:[])])assert.notEqual((await call(route,method,{host})).status,403,`${method} /api/${route} answers Host ${host}`);
 }
 // Origin must name the same host; "null" (sandboxed or opaque pages) is refused without leaking a parse error.
 for(const [route,method] of endpoints.filter(([r,m])=>m==='POST'&&r!=='runner'))for(const origin of ['null','http://attacker.example:3002','not a url']){const r=await call(route,method,{host:'localhost:3002',origin});assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'Invalid request origin'},`${route} with Origin ${origin}`)}
 assert.notEqual((await call('processing','POST',{host:'localhost:3002',origin:'http://localhost:3002'})).status,403);
 assert.equal((await (await call('processing','POST',{host:'localhost:3002',origin:'http://localhost:3002'})).json()).error,'Unknown action','a same-origin request reaches the route');
 console.log('PASS: every API route refuses other Host names (403) and answers this computer\'s names, addresses and BEANCAM_ALLOWED_HOSTS on any port; Origin null or foreign is refused.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
