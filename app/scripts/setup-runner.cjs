// Generate matching local credentials without printing them or replacing existing config.
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=path.join(root,'.env.local'),config=path.join(root,'fusion/BeanCAM/config.json');
let text=fs.existsSync(env)?fs.readFileSync(env,'utf8'):'';
const match=text.match(/^BEANCAM_RUNNER_KEY=(.+)$/m),key=match?match[1].trim().replace(/^["']|["']$/g,''):randomBytes(32).toString('hex');
if(!match){text=text.replace(/^BEANCAM_RUNNER_KEY=.*\n?/m,'');fs.writeFileSync(env,text+'\nBEANCAM_RUNNER_KEY='+key+'\n',{mode:0o600});}
if(!fs.existsSync(config)){fs.writeFileSync(config,JSON.stringify({url:'http://127.0.0.1:3002',key,runner:'bean-fusion-local'},null,2)+'\n',{mode:0o600});}
else if(JSON.parse(fs.readFileSync(config,'utf8')).key!==key){throw Error('Existing runner credential differs from .env.local; existing files preserved.');}
console.log('Local runner credentials ready. Restart the app, then add fusion/BeanCAM in Fusion Scripts and Add-ins.');
