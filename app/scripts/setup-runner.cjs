// Generate matching local credentials without printing them or replacing existing config.
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=path.join(root,'.env.local'),config=path.join(root,'fusion/BeanCAM/config.json');
let text=fs.existsSync(env)?fs.readFileSync(env,'utf8'):'';
const match=text.match(/^BEANCAM_RUNNER_KEY=(.+)$/m),saved=match&&match[1].trim().replace(/^["']|["']$/g,''),key=saved||randomBytes(32).toString('hex');
// Check everything before writing anything: a conflict leaves both files untouched.
const hasConfig=fs.existsSync(config);
if(hasConfig&&JSON.parse(fs.readFileSync(config,'utf8').replace(/^\uFEFF/,''))?.key!==key){throw Error('Existing runner credential differs from .env.local; existing files preserved.');}
// The mode option only applies to new files; chmod also tightens an existing .env.local (unsupported on Windows).
const write=(file,data)=>{fs.writeFileSync(file,data,{mode:0o600});try{fs.chmodSync(file,0o600)}catch{}};
if(!saved){text=text.replace(/^BEANCAM_RUNNER_KEY=.*\n?/m,'');write(env,text+'\nBEANCAM_RUNNER_KEY='+key+'\n');}
if(!hasConfig){write(config,JSON.stringify({url:'http://127.0.0.1:3002',key,runner:'bean-fusion-local'},null,2)+'\n');}
console.log('Local runner credentials ready. Restart the app, then add fusion/BeanCAM in Fusion Scripts and Add-ins.');
