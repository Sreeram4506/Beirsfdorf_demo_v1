import {PublicClientApplication,InteractionRequiredAuthError} from '@azure/msal-browser';
import {validateConfig,searchGraph,READ_SCOPE} from './search.mjs';
import {searchDemo} from './demo.mjs';
const $=id=>document.getElementById(id);
const ui={mode:$('mode'),accessTitle:$('access-title'),accessCopy:$('access-copy'),login:$('login'),logout:$('logout'),role:$('role'),demoRole:$('demo-role'),workspace:$('workspace'),form:$('form'),question:$('question'),search:$('search'),status:$('status'),results:$('results'),sourceTitle:$('source-title'),sourceInfo:$('source-info'),sourceText:$('source-text'),sourceLink:$('source-link'),clear:$('clear'),examples:$('examples')};
let config,msal,account,active,version=0;
function clearResults(message='Ask a question to find relevant evidence.') {
 version++; active?.abort(); active=null;ui.search.disabled=false;ui.results.replaceChildren();ui.status.textContent=message;ui.sourceTitle.textContent='Select a result';ui.sourceInfo.textContent='View a returned passage beside the search results.';ui.sourceText.textContent='';ui.sourceText.hidden=true;ui.sourceLink.removeAttribute('href');ui.sourceLink.hidden=true;
}
function clearSession(){clearResults();ui.question.value='';}
function showSource(hit,button) {
 for(const b of ui.results.querySelectorAll('button')){b.classList.remove('selected');b.setAttribute('aria-pressed','false');}
 button.classList.add('selected');button.setAttribute('aria-pressed','true');
 ui.sourceTitle.textContent=hit.title;ui.sourceInfo.textContent=config.demo?'Fictional sample · '+hit.folder:'Microsoft Search excerpt · '+(hit.modified?String(hit.modified).slice(0,10):'Original source available');
 ui.sourceText.textContent=hit.excerpt||'No excerpt returned. Open the original source to verify the content.';ui.sourceText.hidden=false;
 if(hit.url){ui.sourceLink.href=hit.url;ui.sourceLink.hidden=false;}else{ui.sourceLink.removeAttribute('href');ui.sourceLink.hidden=true;}
}
function render(hits) {
 ui.status.textContent=hits.length?`${hits.length} matching source${hits.length===1?'':'s'}. Review the original before relying on any claim.`:'No matching evidence was returned. Rephrase your question or ask the site owner about access. This does not establish that evidence is absent.';
 hits.forEach((hit,i)=>{const b=document.createElement('button');b.type='button';b.className='result';b.setAttribute('aria-pressed','false');const title=document.createElement('strong');const number=document.createElement('span');number.className='cite';number.textContent='['+(i+1)+']';title.append(number,document.createTextNode(hit.title));const passage=document.createElement('span');passage.className='excerpt';passage.textContent=hit.excerpt||'Open source for details.';b.append(title,passage);b.addEventListener('click',()=>showSource(hit,b));ui.results.append(b);});
 if(hits.length)ui.results.firstElementChild.click();
}
function isApprovedAccount(a){return a&&String(a.tenantId).toLowerCase()===config.tenantId.toLowerCase();}
function signedIn(a){
 if(!isApprovedAccount(a))throw new Error('Wrong organization');
 account=a;msal.setActiveAccount(a);ui.mode.textContent='SharePoint · signed in';ui.accessTitle.textContent='Connected to approved tenant';ui.accessCopy.textContent='Search uses your Microsoft work account and existing access. This app does not upload, store or send excerpts to an AI service.';ui.login.hidden=true;ui.logout.hidden=false;ui.workspace.hidden=false;
}
function signedOut(){
 account=null;clearSession();ui.workspace.hidden=true;ui.logout.hidden=true;ui.login.hidden=false;ui.mode.textContent='SharePoint · sign-in required';ui.accessTitle.textContent='Connect your work account';ui.accessCopy.textContent='Sign in using the approved company Microsoft account. Search is available only after authentication.';
}
async function login(){
 ui.login.disabled=true;try{const result=await msal.loginPopup({scopes:[READ_SCOPE],prompt:'select_account'});signedIn(result.account);}catch{signedOut();ui.accessCopy.textContent='Sign-in failed or was not approved. No SharePoint data has been retrieved.';}finally{ui.login.disabled=false;}
}
async function tokenForSearch() {
 if(!account||!isApprovedAccount(account))throw new Error('Sign in to search.');
 try{const result=await msal.acquireTokenSilent({scopes:[READ_SCOPE],account});if(!isApprovedAccount(result.account)||result.account.homeAccountId!==account?.homeAccountId)throw new Error('Account changed. Sign in again.');return result.accessToken;}
 catch(error){if(error instanceof InteractionRequiredAuthError)throw new Error('Microsoft needs renewed sign-in. Sign out and sign in again.');throw new Error('Could not obtain authorized Microsoft access. Sign in again.');}
}
async function doSearch(event){
 event.preventDefault();clearResults('Searching…');const seq=version;const question=ui.question.value;const controller=new AbortController();active=controller;ui.search.disabled=true;
 const timer=setTimeout(()=>controller.abort(),20000);
 try{
  const hits=config.demo?searchDemo(question,ui.role.value):await searchGraph({token:await tokenForSearch(),question,scope:config.scope,signal:controller.signal});
  if(seq!==version)return;
  render(hits);
 }catch(error){if(seq!==version)return;ui.status.textContent=error.name==='AbortError'?'Search timed out. Please retry.':error.message;}
 finally{clearTimeout(timer);if(seq===version){active=null;ui.search.disabled=false;}}
}
ui.form.addEventListener('submit',doSearch);ui.clear.addEventListener('click',clearSession);ui.role.addEventListener('change',clearSession);
ui.examples.addEventListener('click',e=>{const button=e.target.closest('[data-question]');if(button){ui.question.value=button.dataset.question;ui.form.requestSubmit();}});
ui.login.addEventListener('click',login);ui.logout.addEventListener('click',async()=>{const old=account;signedOut();ui.login.disabled=true;try{await msal.logoutPopup({account:old,postLogoutRedirectUri:location.origin+'/redirect.html',mainWindowRedirectUri:location.origin+'/'});}catch{ui.accessCopy.textContent='Local results cleared. Microsoft logout could not be confirmed; close this browser session before sharing the device.';}finally{ui.login.disabled=false;}});
window.addEventListener('pagehide',clearSession);
async function init(){
 try{
  const response=await fetch('/config.json',{cache:'no-store',credentials:'same-origin'});if(!response.ok)throw new Error('Configuration unavailable');config=validateConfig(await response.json());
  if(config.demo){ui.mode.textContent='FICTIONAL DEMO';ui.accessTitle.textContent='Demo with synthetic evidence';ui.accessCopy.textContent='No Microsoft connection or company files. Switch identities to see simulated access filtering.';ui.demoRole.hidden=false;ui.workspace.hidden=false;return;}
  msal=new PublicClientApplication({auth:{clientId:config.clientId,authority:'https://login.microsoftonline.com/'+config.tenantId,redirectUri:location.origin+'/redirect.html'},cache:{cacheLocation:'memoryStorage'},system:{loggerOptions:{piiLoggingEnabled:false,loggerCallback:()=>{}}}});await msal.initialize();signedOut();ui.examples.hidden=true;
 }catch{ui.mode.textContent='CONFIGURATION ERROR';ui.accessTitle.textContent='Live mode unavailable';ui.accessCopy.textContent='Company IT must configure the tenant, approved SharePoint path and application ID. Search is disabled.';ui.workspace.hidden=true;ui.login.hidden=true;}
}
init();
