// Local developer utility: preserve the original library without changing its contents.
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{createHash,randomUUID}=require('node:crypto');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const input=process.argv[2];if(!input)throw Error('Provide a local Fusion library path');process.env.BEANCAM_DATA_DIR||=path.join(__dirname,'../data');
const {readToolLibrary}=require('../src/lib/tool-library.ts'),{db}=require('../src/lib/store.ts'),bytes=fs.readFileSync(input),tools=readToolLibrary(bytes),hash=createHash('sha256').update(bytes).digest('hex'),d=db();
try{if(!d.prepare("SELECT id FROM assets WHERE hash=? AND kind='tools'").get(hash))d.prepare('INSERT INTO assets VALUES(?,?,?,?,?)').run(randomUUID(),path.basename(input),'tools',bytes,hash);console.log('Imported '+tools.length+' tools; '+tools.filter(t=>[4,5,6].some(v=>Math.abs(v-t.diameter)<.01)).length+' focus cutters. Original library retained unchanged.')}finally{d.close()}
