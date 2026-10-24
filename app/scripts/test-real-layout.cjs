// Local-only CAD smoke check; does not change source CAD or the application DB.
const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),path=require('node:path');
require.extensions['.ts']=(m,file)=>m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const {geometry,problems}=require('../src/lib/domain.ts'),{nest}=require('../src/lib/nesting.ts');
const database=new DatabaseSync(path.join(__dirname,'../data/beancam.sqlite'),{readOnly:true});
const parts=database.prepare('SELECT id,name,mesh FROM parts').all().map(p=>({id:p.id,name:p.name,meshes:JSON.parse(p.mesh)}));database.close();assert(parts.length>0,'Load STEP test parts first');
for(const part of parts){const started=performance.now(),g=geometry(part),stock={w:610,h:610,t:g.t,gap:8,margin:12,material:'test only',rotations:[0,90,180,270]},qty={[part.id]:3};const result=nest({parts:[{id:part.id,shape:g}],qty,stock});assert.equal(result.unplaced.length,0);assert.deepEqual(problems({...result,qty,stock},[part]),[]);console.log(part.name+': 3 copies, '+result.sheetCount+' sheets, '+result.resolution+' mm resolution, '+Math.round(performance.now()-started)+' ms');}
