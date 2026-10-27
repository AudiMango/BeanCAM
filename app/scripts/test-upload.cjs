const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
// The fixture lives in the real data folder; uploads go to an isolated temporary one.
const testParts=path.join(process.env.BEANCAM_DATA_DIR||path.join(process.cwd(),'data'),'test-parts');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-upload-'));process.env.BEANCAM_DATA_DIR=folder;
const workspace=require('../src/app/api/workspace/route.ts');
const upload=files=>{const form=new FormData();for(const f of files)form.append('files',f);return workspace.POST(new Request('http://localhost/api/workspace',{method:'POST',body:form}))};
(async()=>{
 assert.equal((await upload([])).status,400);
 assert.deepEqual(await (await upload([new File(['text'],'invalid.txt')])).json(),{ok:true,added:[],skipped:[],failed:[{name:'invalid.txt',error:'invalid.txt is not a STEP file.'}]});
 assert.deepEqual(await (await upload([new File(['bad STEP'],'bad.step')])).json(),{ok:true,added:[],skipped:[],failed:[{name:'bad.step',error:'bad.step is not a STEP file.'}]});
 const fixture=path.join(testParts,'1833-26-P-4001.step');
 if(!fs.existsSync(fixture))throw Error('Local STEP fixture required for upload regression check: '+fixture+' (test-parts in BEANCAM_DATA_DIR or app/data)');
 const valid=new File([fs.readFileSync(fixture)],'valid.STEP'),list=()=>workspace.GET(new Request('http://localhost/api/workspace'));
 assert.deepEqual(await (await upload([valid,new File(['invalid'],'broken.step')])).json(),{ok:true,added:['valid.STEP'],skipped:[],failed:[{name:'broken.step',error:'broken.step is not a STEP file.'}]},'good files are kept when others fail');
 assert.deepEqual(await (await upload([valid])).json(),{ok:true,added:[],skipped:['valid.STEP'],failed:[]},'identical files are not added twice');
 const data=await (await list()).json();assert.equal(data.parts.length,1);assert(data.parts[0].meshes.length>0);
 console.log('PASS: real STEP parsing, empty/wrong-file rejection, per-file results that keep good files, and duplicate skipping in isolated storage.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
