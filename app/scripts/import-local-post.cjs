// Import a Fusion post and select it for new jobs, preserving existing snapshots.
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{createHash}=require('node:crypto');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {db}=require('../src/lib/store.ts'),processing=require('../src/app/api/processing/route.ts');
async function run(){
 const input=process.argv[2];if(!input||!input.endsWith('.cps'))throw Error('Provide a Fusion .cps post file');
 const bytes=fs.readFileSync(input),hash=createHash('sha256').update(bytes).digest('hex');
 if(!bytes.toString('utf8').includes('capabilities = CAPABILITY_MILLING'))throw Error('Not a milling post');
 let d=db(),asset=d.prepare("SELECT id FROM assets WHERE hash=? AND kind='post'").get(hash);d.close();
 if(!asset){const form=new FormData();form.append('kind','post');form.append('file',new File([bytes],path.basename(input)));const r=await processing.POST(new Request('http://localhost/api/processing',{method:'POST',body:form}));if(!r.ok)throw Error((await r.json()).error)}
 d=db();try{d.exec('BEGIN IMMEDIATE');asset=d.prepare("SELECT id,name FROM assets WHERE hash=? AND kind='post'").get(hash);if(!asset)throw Error('Imported post missing');
 d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run('default-post',asset.id);
 const row=d.prepare("SELECT value FROM settings WHERE key='machine'").get();
 if(row){const machine=JSON.parse(row.value);machine.machining={...machine.machining,post:asset.id};d.prepare("UPDATE settings SET value=? WHERE key='machine'").run(JSON.stringify(machine))}
 d.exec('COMMIT');const result=await (await processing.GET(new Request('http://localhost/api/processing?config=1'))).json();if(result.defaultPost!==asset.id||!result.assets.some(a=>a.id===asset.id))throw Error('Default post verification failed');
 console.log(JSON.stringify({name:asset.name,id:asset.id,bytes:bytes.length,sha256:hash,defaultVerified:true}));
 }finally{d.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
