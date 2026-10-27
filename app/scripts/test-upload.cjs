const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-upload-'));process.env.BEANCAM_DATA_DIR=folder;
const workspace=require('../src/app/api/workspace/route.ts');
const upload=files=>{const form=new FormData();for(const f of files)form.append('files',f);return workspace.POST(new Request('http://localhost/api/workspace',{method:'POST',body:form}))};
(async()=>{
 assert.equal((await upload([])).status,400);
 assert.equal((await upload([new File(['text'],'invalid.txt')])).status,400);
 assert.equal((await upload([new File(['bad STEP'],'bad.step')])).status,400);
 const fixture=path.join(process.cwd(),'data/test-parts/1833-26-P-4001.step');
 if(!fs.existsSync(fixture))throw Error('Local STEP fixture required for upload regression check');
 const valid=new File([fs.readFileSync(fixture)],'valid.STEP');
 assert.equal((await upload([valid,new File(['invalid'],'broken.step')])).status,400);
 assert.equal((await (await workspace.GET()).json()).parts.length,0,'Failed batch must not retain earlier files');
 assert.deepEqual(await (await upload([valid])).json(),{ok:true,added:['valid.STEP'],skipped:[]});
 assert.deepEqual(await (await upload([valid])).json(),{ok:true,added:[],skipped:['valid.STEP']},'identical files are not added twice');
 const data=await (await workspace.GET()).json();assert.equal(data.parts.length,1);assert(data.parts[0].meshes.length>0);
 console.log('PASS: real STEP parsing, empty/wrong-file rejection, atomic failed batches and successful retry in isolated storage.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
