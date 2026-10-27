// Upload size limits are enforced while the body is read, not after buffering it.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-limit-test-'));process.env.BEANCAM_DATA_DIR=folder;
const {readBody,limitedJson,MB,STEP_FILE_LIMIT}=require('../src/lib/request-limit.ts'),workspace=require('../src/app/api/workspace/route.ts');
const stream=(chunks,counter)=>new ReadableStream({pull(c){const next=chunks.shift();if(!next)return c.close();counter.read+=next.byteLength;c.enqueue(next)}});
(async()=>{
 // A body without Content-Length stops being read once it passes the limit.
 const counter={read:0},chunks=Array.from({length:50},()=>new Uint8Array(MB));
 const req=new Request('http://localhost/x',{method:'POST',body:stream(chunks,counter),duplex:'half'});
 await assert.rejects(readBody(req,5*MB,'Too big'),/Too big/);assert(counter.read<=7*MB,`read ${counter.read} bytes`);
 // A declared Content-Length over the limit is refused before reading.
 const declared=new Request('http://localhost/x',{method:'POST',headers:{'content-length':String(10*MB)},body:'{}'});
 await assert.rejects(readBody(declared,MB,'Too big'),/Too big/);
 assert.deepEqual(await limitedJson(new Request('http://localhost/x',{method:'POST',body:'{"a":1}'})),{a:1});
 await assert.rejects(limitedJson(new Request('http://localhost/x',{method:'POST',body:'{'})),/Invalid request/);
 // Workspace upload: an over-20 MB STEP is refused with a plain message.
 const big=new File([new Uint8Array(STEP_FILE_LIMIT+1)],'huge.step'),form=new FormData();form.append('files',big);
 const r=await workspace.POST(new Request('http://localhost/api/workspace',{method:'POST',body:form}));
 assert.equal(r.status,400);assert.match((await r.json()).error,/huge\.step is over 20 MB\./);
 console.log('PASS: request bodies stop reading at their limit; declared oversize bodies are refused; over-20 MB STEP files get a plain message.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
