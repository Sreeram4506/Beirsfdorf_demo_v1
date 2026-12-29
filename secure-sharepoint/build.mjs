import {build} from 'esbuild';
import {cp,mkdir,rm} from 'node:fs/promises';
await rm('dist',{recursive:true,force:true});
await mkdir('dist',{recursive:true});
await cp('public','dist',{recursive:true});
await build({entryPoints:{app:'src/app.mjs',redirect:'src/redirect.mjs'},outdir:'dist',bundle:true,format:'esm',minify:true,target:'es2022',legalComments:'linked'});
