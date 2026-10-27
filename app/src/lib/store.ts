import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
export function db(){const folder=process.env.BEANCAM_DATA_DIR||path.join(process.cwd(),'data');mkdirSync(folder,{recursive:true});const d=new DatabaseSync(path.join(folder,'beancam.sqlite'));d.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS parts(id TEXT PRIMARY KEY,name TEXT,bytes BLOB,mesh TEXT);
CREATE TABLE IF NOT EXISTS setups(id TEXT PRIMARY KEY,name TEXT,json TEXT,updated TEXT);
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,name TEXT,kind TEXT,bytes BLOB,hash TEXT);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,name TEXT,snapshot TEXT,status TEXT,stage TEXT,token TEXT,lease INTEGER,created TEXT,error TEXT);
CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY,job TEXT,name TEXT,kind TEXT,bytes BLOB,hash TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS runners(id TEXT PRIMARY KEY,seen INTEGER);`);return d;}
export function parts(d:DatabaseSync){return d.prepare('SELECT id,name,mesh FROM parts').all().map((p:any)=>({id:p.id,name:p.name,meshes:JSON.parse(p.mesh)}))}
/** Source meshes for a frozen job's parts (absent when a source was removed). */
export function partMeshes(d:DatabaseSync,snapshot:{parts?:{id:string}[]}){const meshes:Record<string,any>={};for(const p of snapshot.parts||[]){const row=d.prepare('SELECT mesh FROM parts WHERE id=?').get(p.id) as {mesh:string}|undefined;if(row)meshes[p.id]=JSON.parse(row.mesh)}return meshes}
export function guard(req:Request){const o=req.headers.get('origin');if(o&&new URL(o).host!==req.headers.get('host'))throw Error('Invalid request origin');}
