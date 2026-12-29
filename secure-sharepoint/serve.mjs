import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {validateConfig} from './src/search.mjs';
const raw={tenantId:process.env.TENANT_ID||'',clientId:process.env.CLIENT_ID||'',sharepointScope:process.env.SHAREPOINT_SCOPE||''};
const config=validateConfig(raw);
const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||4182);
const staticFiles=new Map([['/',['index.html','text/html; charset=utf-8']],['/index.html',['index.html','text/html; charset=utf-8']],['/styles.css',['styles.css','text/css; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/redirect.html',['redirect.html','text/html; charset=utf-8']],['/redirect.js',['redirect.js','text/javascript; charset=utf-8']]]);
const CSP="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com; frame-src 'self' https://login.microsoftonline.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";
const server=http.createServer(async(req,res)=>{
 res.setHeader('Content-Security-Policy',CSP);res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','SAMEORIGIN');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');res.setHeader('X-Robots-Tag','noindex, nofollow');
 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
 if(req.url==='/config.json'){res.writeHead(200,{'Content-Type':'application/json'});res.end(req.method==='HEAD'?undefined:JSON.stringify(raw));return;}
 const file=staticFiles.get(req.url);if(!file){res.writeHead(404).end('Not found');return;}
 try{const data=await readFile(new URL('./dist/'+file[0],import.meta.url));res.writeHead(200,{'Content-Type':file[1]});res.end(req.method==='HEAD'?undefined:data);}catch{res.writeHead(503).end('Run npm run build first.');}
});
server.listen(port,host,()=>console.log('Repoans secure search: '+(config.demo?'fictional mode':'tenant-configured mode')+' on http://'+host+':'+port));
