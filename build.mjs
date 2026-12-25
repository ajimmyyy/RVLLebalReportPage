import {build} from 'esbuild';
import {readFile, mkdir, copyFile} from 'node:fs/promises';
import {basename} from 'node:path';
const bundle = {bundle:true, minify:true, format:'esm', target:'es2022', legalComments:'none'};
const {outputFiles}=await build({...bundle, entryPoints:['web/main.tsx'], outdir:'assets', write:false,
  jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const assets={'/':await readFile('web/index.html','utf8')};
for(const file of outputFiles) assets['/'+basename(file.path)]=file.text;
for(const path of ['/main.js','/main.css']){
  if(!assets[path]?.trim()) throw new Error(`Missing or empty asset: ${path}`);
}
await build({...bundle, entryPoints:['api/index.js'], outfile:'dist/server/index.js',
  define:{SITE_ASSETS:JSON.stringify(assets)}});
await mkdir('dist/.openai',{recursive:true});
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
