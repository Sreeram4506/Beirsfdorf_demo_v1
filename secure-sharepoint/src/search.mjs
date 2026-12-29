export const GRAPH_SEARCH = 'https://graph.microsoft.com/v1.0/search/query';
export const READ_SCOPE = 'https://graph.microsoft.com/Sites.Read.All';
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseScope(value) {
  const u = new URL(value);
  if (u.protocol !== 'https:' || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(u.hostname) || u.port || u.username || u.password || u.search || u.hash) throw new Error('Invalid SharePoint scope');
  const path = decodeURIComponent(u.pathname).replace(/\/+$/, '');
  if (!/^\/(sites|teams)\/[^/]+(?:\/[^/]+)*$/i.test(path) || /["'\\<>\r\n\u0000-\u001f]/u.test(path) || path.split('/').some(p => p === '.' || p === '..')) throw new Error('Invalid site or library path');
  return { origin:u.origin, path, url:u.origin + path };
}
export function validateConfig(raw) {
  const {tenantId, clientId, sharepointScope} = raw || {};
  if (!tenantId && !clientId && !sharepointScope) return {demo:true};
  if (!guid.test(tenantId ?? '') || !guid.test(clientId ?? '') || !sharepointScope) throw new Error('Tenant configuration is incomplete');
  return {demo:false,tenantId,clientId,scope:parseScope(sharepointScope)};
}
export function withinScope(candidate, scope) {
  try {
    const u = new URL(candidate);
    if (u.origin !== scope.origin || u.username || u.password || u.hash || (u.search && !/^\?ID=\d+$/i.test(u.search))) return false;
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, '').toLowerCase();
    const root = scope.path.toLowerCase();
    return !/[\\\u0000-\u001f]/u.test(path) && !path.split('/').some(p => p === '.' || p === '..') && (path===root || path.startsWith(root+'/'));
  } catch { return false; }
}
const stop = new Set(['a','an','the','what','which','how','is','are','do','does','did','can','could','was','were','will','would','of','for','in','to','on','and','or','not','about','find','me','show','please','any','documents','document','report','reports','study','studies']);
export function keywords(input) {
  if (typeof input !== 'string' || input.length>300) throw new Error('Enter a question up to 300 characters.');
  const words = input.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  const selected = [...new Set(words.map(w=>w.toLowerCase()).filter(w=>!stop.has(w)))].slice(0,12);
  if (!selected.length) throw new Error('Enter a more specific search question.');
  return selected;
}
export function makeRequest(input, scope) {
  const words = keywords(input);
  return {requests:[{entityTypes:['driveItem','listItem'],query:{queryString:words.map(w=>`"${w}"`).join(' OR '),queryTemplate:`({searchTerms}) AND path:"${scope.url}"`},from:0,size:25}]};
}
export function plainExcerpt(value) {
  return String(value??'').replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/gi,m=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' ','&#39;':"'"}[m.toLowerCase()]??m)).replace(/\s+/g,' ').trim().slice(0,1600);
}
export function normalizeHits(response,scope) {
  const results=[];const seen=new Set();
  for(const result of response?.value??[]) for(const container of result?.hitsContainers??[]) for(const hit of container?.hits??[]) {
    const item=hit.resource??{}; const webUrl=item.webUrl;
    if (!withinScope(webUrl,scope)||seen.has(webUrl)||item.folder) continue;
    seen.add(webUrl); const title=String(item.name??item.fields?.title??item.fields?.Title??'SharePoint item').slice(0,240);
    results.push({title,url:webUrl,excerpt:plainExcerpt(hit.summary),modified:item.lastModifiedDateTime??null});
    if(results.length===25)return results;
  }
  return results;
}
export async function searchGraph({token,question,scope,signal,fetcher=fetch}) {
  if(typeof token!=='string'||!token) throw new Error('Sign in to search.');
  const response=await fetcher(GRAPH_SEARCH,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(makeRequest(question,scope)),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal});
  if(!response.ok) {
    if(response.status===401||response.status===403) throw new Error('Access denied or expired. Sign in again or ask company IT to check your permissions.');
    if(response.status===429||response.status===503) throw new Error('Microsoft Search is temporarily busy. Please try again later.');
    throw new Error('SharePoint search is unavailable. No results were retained.');
  }
  return normalizeHits(await response.json(),scope);
}
