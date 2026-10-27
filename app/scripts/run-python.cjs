// Run Python test scripts with the first Python 3.9+ found; Windows often has no python3.
// Usage: node scripts/run-python.cjs a.py b.py ... (in order, stops at the first failure).
const {spawnSync}=require('node:child_process');
const CANDIDATES=[['python3'],['py','-3'],['python']];

/** [command, ...args] of a working Python 3.9+, or null. PYTHON (a path) overrides the search. */
function findPython(){
 for(const [command,...args] of process.env.PYTHON?[[process.env.PYTHON]]:CANDIDATES){
  const probe=spawnSync(command,[...args,'-c','import sys;print(sys.version_info>=(3,9))'],{encoding:'utf8',windowsHide:true});
  if(probe.status===0&&probe.stdout.trim()==='True')return [command,...args];
 }
 return null;
}
module.exports={findPython};

if(require.main===module){
 const python=findPython();
 if(!python){console.error('No Python 3.9+ found (tried '+(process.env.PYTHON?'PYTHON='+process.env.PYTHON:CANDIDATES.map(c=>c.join(' ')).join(', '))+'). Install Python 3 or set PYTHON to its path.');process.exit(1)}
 for(const script of process.argv.slice(2)){
  const result=spawnSync(python[0],[...python.slice(1),script],{stdio:'inherit'});
  if(result.status!==0){console.error('FAILED: '+script+(result.error?' ('+result.error.message+')':result.signal?' ('+result.signal+')':' (exit '+result.status+')'));process.exit(result.status||1)}
 }
}
