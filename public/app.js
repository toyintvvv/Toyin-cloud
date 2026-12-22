const $=s=>document.querySelector(s), app=$('#app');
let me=null,tab=(()=>{try{const saved=localStorage.getItem('mtcloud:last-tab');return ['home','launch','servers','token','providers','admin'].includes(saved)?saved:'home'}catch{return 'home'}})(),limits={};
async function api(url,opts={}){const r=await fetch('/api'+url,{...opts,headers:{'Content-Type':'application/json',...(opts.headers||{})}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||'Request failed');return d}
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function footer(){return `<footer class="foot">toyinvps · Fly.io infrastructure</footer>`}
function shell(content,footerHtml=footer()){app.innerHTML=`<header class="top"><a class="brand" href="#"><span class="brand-mark">◉</span><span>toyinvps</span></a><div class="session"><span class="who">${me?esc(me.username):''}</span>${me?'<button class="btn ghost small" id="logout">Log out</button>':''}</div></header>${me?`<nav class="dock">${[['home','Home'],['launch','Launch'],['servers','Servers'],['token','Fly token']].map(([id,label])=>`<a href="#" data-tab="${id}" ${tab===id?'aria-current="page"':''}>${label}</a>`).join('')}</nav>`:''}<main class="wrap">${content}</main>${footerHtml}`;document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=e=>{e.preventDefault();tab=b.dataset.tab;try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()});if($('#logout'))$('#logout').onclick=async()=>{await api('/auth/logout',{method:'POST',body:'{}'});me=null;try{localStorage.removeItem('mtcloud:last-tab')}catch{};authPage()}}

function flash(id,text,type='err'){const e=document.getElementById(id);if(e){e.textContent=text;e.className=`flash ${type}`}}
function authPage(){app.innerHTML=`<header class="top"><a class="brand" href="#"><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="6" fill="#5ee7ff"/><ellipse cx="16" cy="16" rx="14" ry="6" fill="none" stroke="#a48bff" stroke-width="2" transform="rotate(-28 16 16)"/></svg><span>toyinvps</span></a></header><main class="wrap"><section class="panel narrow"><div class="eyebrow">Secure cloud control panel</div><h1>Welcome back</h1><p class="muted">Log in with the username and password provided by the owner.</p><form id="authform"><label>Username<input name="identifier" required minlength="3" maxlength="32" autocomplete="username" autocapitalize="none" placeholder="Your username"></label><label>Password<input name="password" type="password" required minlength="10" autocomplete="current-password" placeholder="Your password"></label><button class="btn wide" id="loginbtn">Log in</button><div id="err" class="flash err" hidden></div></form></section></main>${footer()}`;$('#authform').onsubmit=async e=>{e.preventDefault();const b=$('#loginbtn');b.disabled=true;b.textContent='Signing in…';try{const r=await api('/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});me=r.user;tab='home';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};await refresh()}catch(err){flash('err',err.message);$('#err').hidden=false}finally{b.disabled=false;b.textContent='Log in'}}}
async function render(){if(!me){authPage();return}if(tab==='home')return home();if(tab==='launch')return launch();if(tab==='servers')return servers();if(tab==='providers')return providersPage();if(tab==='token')return tokenPage();if(tab==='admin')return adminPage()}
async function refresh(){
 // Render may cold-start after sleep/redeploy. Temporary gateway/network failures
 // must never be treated as a logout or cause the saved browser session to be erased.
 let lastError;
 for(let attempt=0;attempt<18;attempt++){
  try{const r=await api('/me');me=r.user;limits=r.limits;render();return}
  catch(error){lastError=error;const message=String(error.message||'');
   if(/Please sign in|Session expired|Account not found|suspended|access has expired/i.test(message)){me=null;authPage();return}
   if(attempt===0)app.innerHTML=`<main class="wrap"><section class="panel narrow"><div class="eyebrow">Restoring your cloud session</div><h1>Reconnecting…</h1><p class="muted">The service may be waking up. Your saved account, Fly connection and servers are being reloaded. Please keep this page open.</p><div class="fleet-loading">Checking persistent session…</div></section></main>`;
   await new Promise(resolve=>setTimeout(resolve,Math.min(1000+attempt*750,8000)));
  }
 }
 app.innerHTML=`<main class="wrap"><section class="panel narrow"><h1>Could not restore session</h1><p class="muted">${esc(lastError?.message||'The service is not responding yet.')}</p><button class="btn wide" id="retry-session">Try again</button></section></main>`;
 $('#retry-session').onclick=()=>refresh();
}
async function home(){shell(`<section class="mission"><div class="mission-head"><h1>Mission control</h1><button class="btn launch-main" onclick="tab='launch';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()">Launch server</button></div><div class="mission-line"></div><div class="metric-label">Active servers</div><div class="metric-value" id="active-count">—</div><div class="account-block"><div class="metric-label">Fly account</div><b class="${me.flyConnected?'linked':'not-linked'}">${me.flyConnected?'Linked':'Not linked'}</b><a href="#" id="change-token">Change token</a></div><div class="access-block"><div class="metric-label">Your access</div><b>${me.expiresAt?'until '+new Date(me.expiresAt).toLocaleString():'No expiry set'}</b></div></section><section class="fleet-section"><h2>Your fleet</h2><div id="fleet-grid" class="fleet-grid"><div class="fleet-loading">Loading servers…</div></div></section>`);$('#change-token').onclick=e=>{e.preventDefault();tab='token';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()};try{const d=await api('/machines');const machines=d.machines||[];const machineLimit=limits.machines;const machineLimitText=machineLimit===null?'Unlimited':String(machineLimit);$('#active-count').textContent=`${machines.filter(m=>m.state==='started').length} of ${machineLimitText}`;$('#fleet-grid').innerHTML=machines.length?machines.slice(0,8).map(m=>{const created=Date.parse(m.created_at||'');const elapsed=Number.isFinite(created)?Math.max(0,Date.now()-created):0;const days=Math.floor(elapsed/86400000),hours=Math.floor(elapsed%86400000/3600000);return `<article class="fleet-card"><div class="round-clock"><svg viewBox="0 0 100 100"><circle class="clock-track" cx="50" cy="50" r="43"/><circle class="clock-progress" cx="50" cy="50" r="43"/></svg><div class="clock-copy"><strong>${days}d ${hours}h</strong><span>online</span></div></div><b class="fleet-name">${esc(m.machine_name)}</b><small>${esc(m.state||'unknown')}</small></article>`}).join('')+`<article class="fleet-card empty-slot" onclick="tab='launch';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()"><div class="plus">＋</div><b>Empty slot</b><small>${machineLimit===null?'Unlimited':Math.max(0,machineLimit-machines.length)+' available'}</small></article>`:`<article class="fleet-card empty-slot" onclick="tab='launch';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()"><div class="plus">＋</div><b>Empty slot</b><small>Launch your first server</small></article>`}catch(e){$('#fleet-grid').innerHTML=`<div class="flash err">${esc(e.message)}</div>`}}

function launch(){
 if(!me.flyConnected){shell(`<section class="panel narrow"><h1>Connect Fly.io</h1><p class="muted">Connect your Fly.io organization before creating a server.</p><button class="btn" onclick="tab='token';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};render()">Connect Fly.io</button></section>`);return}
 shell(`<section class="panel launch-panel"><div class="eyebrow">Ubuntu 24.04</div><div class="head"><h1>Create VPS</h1><span class="badge">Fly.io</span></div>
 <form id="launchform">
  <label>Name<input name="name" placeholder="my-server" required pattern="[a-z][a-z0-9-]{2,25}"></label>
  <label>Region<select name="region"><option value="ams">Amsterdam, Netherlands (ams)</option><option value="lhr">London, United Kingdom (lhr)</option><option value="fra">Frankfurt, Germany (fra)</option><option value="iad">Ashburn, USA (iad)</option><option value="ord">Chicago, USA (ord)</option><option value="sjc">San Jose, USA (sjc)</option><option value="sea">Seattle, USA (sea)</option><option value="nrt">Tokyo, Japan (nrt)</option><option value="sin">Singapore (sin)</option><option value="bom">Mumbai, India (bom)</option><option value="jnb">Johannesburg, South Africa (jnb)</option><option value="gru">São Paulo, Brazil (gru)</option><option value="syd">Sydney, Australia (syd)</option></select></label>
  <label>CPU type<select name="cpuKind"><option value="shared">Shared CPU</option><option value="performance">Performance CPU</option></select></label>
  <label>vCPU<select name="cpu"><option value="1">1 vCPU</option><option value="2" selected>2 vCPU</option><option value="4">4 vCPU</option><option value="8">8 vCPU</option><option value="16">16 vCPU</option></select></label>
  <label>Memory<select name="memory"><option value="4096" selected>4 GB (minimum)</option><option value="8192">8 GB</option><option value="12288">12 GB</option><option value="16384">16 GB</option><option value="20480">20 GB</option><option value="24576">24 GB</option><option value="28672">28 GB</option><option value="32768">32 GB</option><option value="40960">40 GB</option><option value="49152">48 GB</option><option value="57344">56 GB</option><option value="65536">64 GB</option><option value="81920">80 GB</option><option value="98304">96 GB</option><option value="114688">112 GB</option><option value="131072">128 GB (maximum)</option></select></label>
  <p class="launch-note">This form enforces a minimum of 4 GB RAM and 20 GB disk for Panel + Wings; add more disk for game-server images and files. Maximum persistent disk: 500 GB per volume. Availability depends on your Fly.io organization, region and billing status.</p>
  <label>Disk<select name="disk"><option value="20" selected>20 GB (minimum)</option><option value="50">50 GB</option><option value="100">100 GB</option><option value="250">250 GB</option><option value="500">500 GB</option></select></label>
  <fieldset class="ip-options"><legend>Network</legend>
   <label class="radio-card"><input type="radio" name="ipMode" value="dual" checked><span><b>IPv4 + IPv6</b><small>Works from any network. This allocates a dedicated IPv4 address.</small></span></label>
  </fieldset>
  <label>Lifespan in days<input id="lifespan" name="lifespanDays" type="number" min="1" max="3650" value="30"></label>
  <div class="day-picks">${[1,3,7,14,30].map(n=>`<button type="button" class="day-pick ${n===30?'selected':''}" data-days="${n}">${n} ${n===1?'day':'days'}</button>`).join('')}</div>
  <p class="launch-note">When the time ends the server is deleted from your Fly account, including its disk. You can renew before then. Open ports: SSH 22, HTTP 80, HTTPS 443, SFTP 2022, and game ports 19132, 25565, 27015 (TCP + UDP). Wings listens internally on 8080 behind HTTPS 443. This Fly profile is limited to these three game ports.</p>
  <label class="billing-consent"><input id="billing-consent" type="checkbox" required><span>I authorize this server to be created in my connected Fly.io organization and understand that compute, storage and selected IP usage may incur charges. The server and attached disk will be deleted after the selected lifespan.</span></label>
  <p id="launchmsg" class="flash" hidden></p><div id="launchresult"></div>
  <button class="btn wide" id="launchbtn">Launch server</button>
 </form></section>`);
 const memorySelect=$('#launchform select[name="memory"]'),cpuKindSelect=$('#launchform select[name="cpuKind"]'),cpuSelect=$('#launchform select[name="cpu"]');
 memorySelect.onchange=()=>{const required=Math.ceil(Number(memorySelect.value)/8192);if(Number(memorySelect.value)>16384)cpuKindSelect.value='performance';if(Number(memorySelect.value)>Number(cpuSelect.value)*8192){const tier=[1,2,4,8,16].find(n=>n>=required)||16;cpuSelect.value=String(tier);}};
 cpuSelect.onchange=()=>{if(Number(memorySelect.value)>Number(cpuSelect.value)*8192){memorySelect.value='16384';}};
 cpuKindSelect.onchange=()=>{if(cpuKindSelect.value==='shared'&&Number(memorySelect.value)>16384)memorySelect.value='16384';};
 document.querySelectorAll('.day-pick').forEach(b=>b.onclick=()=>{document.querySelectorAll('.day-pick').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');$('#lifespan').value=b.dataset.days});
 $('#lifespan').oninput=()=>document.querySelectorAll('.day-pick').forEach(x=>x.classList.toggle('selected',x.dataset.days===$('#lifespan').value));
 $('#launchform').onsubmit=async e=>{e.preventDefault();
  const consent=$('#billing-consent');if(!consent||!consent.checked){flash('launchmsg','Please confirm that you understand Fly.io will bill your connected organization for this server and any selected public IPv4 usage.');$('#launchmsg').hidden=false;consent?.focus();return;}
  const b=$('#launchbtn');b.disabled=true;b.textContent='Launching…';$('#launchmsg').hidden=true;
  try{const form=Object.fromEntries(new FormData(e.target));form.confirmBilling='yes';if(form.ipMode==='dual')form.confirmIpv4='yes';
   const d=await api('/machines',{method:'POST',body:JSON.stringify(form)});const m=d.machine;const result=$('#launchresult');
   result.innerHTML=`<section class="panel server-ready"><div class="eyebrow">Provisioning complete</div><h2>Your server is ready</h2><div class="facts"><div><span>VPS</span><b>${esc(m.name)}</b></div><div><span>Status</span><b>${esc(m.state)}</b></div><div><span>Operating system</span><b>Ubuntu 24.04</b></div><div><span>CPU</span><b>${m.cpu} vCPU</b></div><div><span>Memory</span><b>${m.memoryMb/1024} GB</b></div><div><span>Storage</span><b>${m.diskGb} GB</b></div><div><span>Public IPv4</span><b>${esc(m.publicIp||'Not allocated')}</b></div><div><span>Public IPv6</span><b>${esc(m.publicIpv6||'Not allocated')}</b></div><div><span>IP mode</span><b>${esc(m.ipMode||'dual')}</b></div><div><span>Lifespan</span><b>${m.lifespanDays} days</b></div><div><span>Expires</span><b>${esc(m.expiresAt||'—')}</b></div><div><span>Username</span><b>root</b></div><div><span>SSH port</span><b>${m.sshPort}</b></div></div><div class="key-download"><p><b>Root login password</b></p><p><code id="new-root-password">${esc(m.rootPassword)}</code> <button class="btn ghost small" id="copy-root-password">Copy</button></p><button class="btn" id="download-key" data-machine="${esc(m.dbId||m.recordId||m.id)}" data-filename="${esc(m.keyFileName)}">Download private key</button></div><div class="copy-row"><code>${esc(m.sshCommand)}</code><button class="btn ghost" id="copy-ssh">Copy SSH</button></div></section>`;
   $('#download-key').onclick=()=>downloadSshKey($('#download-key').dataset.machine,$('#download-key').dataset.filename);$('#copy-ssh').onclick=()=>navigator.clipboard.writeText(m.sshCommand);$('#copy-root-password').onclick=()=>navigator.clipboard.writeText(m.rootPassword);
   flash('launchmsg','Server created successfully. Save your root password and private key.','ok');$('#launchmsg').hidden=false;e.target.reset();
  }catch(err){flash('launchmsg',err.message,'err');$('#launchmsg').hidden=false}finally{b.disabled=false;b.textContent='Launch server'}
 };
}
function copyText(value,button){
 const done=()=>{if(button){const old=button.textContent;button.textContent='Copied';setTimeout(()=>button.textContent=old,1200)}};
 if(navigator.clipboard?.writeText) navigator.clipboard.writeText(value).then(done).catch(()=>fallbackCopy(value,done)); else fallbackCopy(value,done);
}
function fallbackCopy(value,done){const t=document.createElement('textarea');t.value=value;t.style.position='fixed';t.style.opacity='0';document.body.appendChild(t);t.select();try{document.execCommand('copy');done()}finally{t.remove()}}
async function downloadSshKey(id,filename){
 const r=await fetch(`/api/machines/${encodeURIComponent(id)}/ssh-key`);
 if(!r.ok){let d={};try{d=await r.json()}catch{}throw Error(d.error||'Could not download SSH key.')}
 const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename||'server.pem';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
}
function remainingLabel(expiresAt){const ms=Date.parse(expiresAt||'');if(!Number.isFinite(ms))return 'No expiry';const left=ms-Date.now();if(left<=0)return 'Expired';const days=Math.floor(left/86400000),hours=Math.floor(left%86400000/3600000),mins=Math.floor(left%3600000/60000);return `${days}d ${hours}h ${mins}m`;}
function clockMarkup(m){const expiry=Date.parse(m.expires_at||'');const created=Date.parse(m.created_at||'');const total=Math.max(1,(Number(m.lifespan_days)||30)*86400000);const remain=Math.max(0,expiry-Date.now());const ratio=Math.max(0,Math.min(1,remain/total));const dash=270,offset=dash*(1-ratio);return `<div class="server-clock" data-expiry="${Number.isFinite(expiry)?expiry:0}" data-total="${total}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="clock-track" cx="50" cy="50" r="43"/><circle class="clock-progress" cx="50" cy="50" r="43" style="stroke-dasharray:${dash};stroke-dashoffset:${offset}"/></svg><div class="clock-copy"><strong class="clock-time">${esc(remainingLabel(m.expires_at))}</strong><span>left</span></div></div>`}
async function servers(){
 shell(`<section class="servers-page"><div class="head"><h1>My VPS</h1><button class="btn ghost small" id="reload">Refresh</button></div><div id="list" class="muted">Loading your servers…</div></section>`);
 $('#reload').onclick=servers;
 try{
  const d=await api('/machines'),el=$('#list');
  if(!d.machines.length){el.innerHTML='<div class="empty">No servers yet. Create your first VPS.</div>';return}
  el.innerHTML=d.machines.map(m=>{
   const host=m.public_ip||m.public_ipv6||'Not allocated';
   const ssh=`ssh ${m.public_ip?'':'-6 '}-p ${m.ssh_port||22} root@${m.public_ip||m.public_ipv6||''}`;
   const ready=m.state==='started';
   const cpuLabel=`${Number(m.cpu)||'—'} vCPU / ${Number(m.memory_mb)?(Number(m.memory_mb)/1024).toLocaleString(undefined,{maximumFractionDigits:1})+' GB':'—'} (${esc(m.cpu_kind||'shared')})`;
   const diskLabel=Number(m.disk_gb)?`${Number(m.disk_gb)} GB disk`:'Disk unavailable';
   const regionLabel=String(m.region||'Unknown').toUpperCase();
   const sshCommand=`ssh ${m.public_ip?'':'-6 '}-p ${Number(m.ssh_port)||22} root@${m.public_ip||m.public_ipv6||''}`;
   const expiryLabel=m.expires_at?new Date(m.expires_at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})+' UTC':'Not set';
   return `<article class="vps-card" data-server-id="${m.id}">
    <div class="vps-title"><div><h2>${esc(m.machine_name)}</h2><span class="vps-status ${ready?'online':''}"><i></i>${ready?'started':esc(m.state||'unknown')}</span></div>${clockMarkup(m)}</div>
    <div class="server-specs"><span>${cpuLabel}</span><span>${esc(diskLabel)}</span><span>Region ${esc(regionLabel)}</span></div>
    <p class="server-expiry">Expires ${esc(expiryLabel)}</p>
    <div class="server-connect">
     <div class="detail-line"><span>SSH command</span><div class="detail-value"><code>${esc(sshCommand)}</code><button class="mini-btn copy-value" data-copy="${esc(sshCommand)}">Copy</button></div></div>
     <div class="detail-line"><span>Host</span><div class="detail-value"><code>${esc(host)}</code><button class="mini-btn copy-value" data-copy="${esc(host)}">Copy</button></div></div>
     <div class="detail-line"><span>Port and user</span><b class="mono">${Number(m.ssh_port)||22}, root</b></div>
     <div class="detail-line password-line"><span>Password</span><div class="detail-value"><code class="password-value" data-password="">••••••••••••••••</code><button class="mini-btn reveal-password" data-id="${m.id}">Show</button><button class="mini-btn copy-password" data-id="${m.id}">Copy</button></div></div>
    </div>
    <p class="ssh-hint">SSH is ready 1–2 minutes after boot. App <a href="https://fly.io/apps/${encodeURIComponent(m.app_name)}" target="_blank" rel="noopener">${esc(m.app_name)}</a> is billed by Fly.io to your connected organization.</p>
    <div class="add-time"><h3>Add time</h3><div class="renew-picks">${[1,3,7,14,30].map(n=>`<button type="button" class="renew-pick" data-days="${n}">+${n} day${n===1?'':'s'}</button>`).join('')}</div><div class="renew-custom"><input type="number" min="1" max="3650" inputmode="numeric" placeholder="Other days" class="other-days"><button class="mini-btn renew-btn" data-id="${m.id}">Renew</button></div><p class="renew-expiry">Expires <b>${m.expires_at?esc(new Date(m.expires_at).toLocaleString()):'—'}</b></p></div>
    <div class="vps-bottom"><button class="delete-server" data-id="${m.id}">Delete server</button></div>
    <div class="server-feedback" aria-live="polite"></div>
   </article>`;
  }).join('');
  el.querySelectorAll('.copy-value').forEach(b=>b.onclick=()=>copyText(b.dataset.copy,b));
  el.querySelectorAll('.reveal-password').forEach(b=>b.onclick=async()=>{
   const card=b.closest('.vps-card'),value=card.querySelector('.password-value');
   if(value.dataset.password){value.textContent='••••••••••••••••';value.dataset.password='';b.textContent='Show';return}
   b.disabled=true;try{const d=await api(`/machines/${b.dataset.id}/root-password`);value.dataset.password=d.password;value.textContent=d.password;b.textContent='Hide'}catch(e){card.querySelector('.server-feedback').textContent=e.message}finally{b.disabled=false}
  });
  el.querySelectorAll('.copy-password').forEach(b=>b.onclick=async()=>{const card=b.closest('.vps-card');try{let value=card.querySelector('.password-value').dataset.password;if(!value){const d=await api(`/machines/${b.dataset.id}/root-password`);value=d.password}copyText(value,b)}catch(e){card.querySelector('.server-feedback').textContent=e.message}});
  el.querySelectorAll('.renew-pick').forEach(b=>b.onclick=()=>{const row=b.closest('.vps-card');row.querySelectorAll('.renew-pick').forEach(x=>x.classList.toggle('selected',x===b));row.querySelector('.other-days').value=b.dataset.days});
  el.querySelectorAll('.renew-btn').forEach(b=>b.onclick=async()=>{const card=b.closest('.vps-card'),input=card.querySelector('.other-days'),days=Number(input.value);if(!Number.isInteger(days)||days<1||days>3650){input.focus();card.querySelector('.server-feedback').textContent='Enter a number of days between 1 and 3650.';return}if(!confirm(`Add ${days} day${days===1?'':'s'} to ${card.querySelector('h2').textContent}? The saved expiry date will be extended.`))return;b.disabled=true;b.textContent='Renewing…';try{const result=await api(`/machines/${b.dataset.id}/renew`,{method:'POST',body:JSON.stringify({days})});card.querySelector('.server-feedback').textContent=`Renewed successfully. New expiry: ${new Date(result.expiresAt).toLocaleString()}`;await servers()}catch(e){card.querySelector('.server-feedback').textContent=e.message;b.disabled=false;b.textContent='Renew'}});
  el.querySelectorAll('.delete-server').forEach(b=>b.onclick=async()=>{const card=b.closest('.vps-card');if(!confirm(`Delete ${card.querySelector('h2').textContent}? Its Fly Machine, attached disk and app will be permanently deleted.`))return;b.disabled=true;b.textContent='Deleting…';try{await api(`/machines/${b.dataset.id}/delete`,{method:'POST',body:'{}'});await servers()}catch(e){card.querySelector('.server-feedback').textContent=e.message;b.disabled=false;b.textContent='Delete server'}});
  const updateClocks=()=>el.querySelectorAll('.server-clock').forEach(clock=>{const left=Number(clock.dataset.expiry)-Date.now();const text=clock.querySelector('.clock-time');if(left<=0){text.textContent='Expired';clock.querySelector('.clock-progress').style.strokeDashoffset=270;return}const days=Math.floor(left/86400000),hours=Math.floor(left%86400000/3600000),mins=Math.floor(left%3600000/60000);text.textContent=days?`${days}d ${hours}h`:`${hours}h ${mins}m`;const total=Math.max(1,Number(clock.dataset.total));clock.querySelector('.clock-progress').style.strokeDashoffset=270*(1-Math.max(0,Math.min(1,left/total))) });
  updateClocks();if(window.serverClockTimer)clearInterval(window.serverClockTimer);window.serverClockTimer=setInterval(updateClocks,60000);
 }catch(e){$('#list').textContent=e.message}
}
function tokenPage(){
 const connected=!!me.flyConnected;
 shell(`<section class="panel narrow token-panel">
  <h1>Link your Fly account</h1>
  <p class="token-intro">Servers are created on your Fly.io account and billed by Fly. Get an API token in one of two ways:</p>
  <ul class="token-steps">
   <li>Run <code>fly tokens create org</code></li>
   <li>Create a personal access token at <a href="https://fly.io/user/personal_access_tokens" target="_blank" rel="noopener">fly.io/user/personal_access_tokens</a></li>
  </ul>
  ${connected?`<div class="token-status">Your Fly account is linked. This encrypted token stays saved when you leave, log out, or sign back in. It is removed only when you tap <b>Unlink account</b>. Saving a new token replaces the current one.</div>`:''}
  <form id="tokenform">
   <label>Fly API token<input name="token" type="password" placeholder="" required autocomplete="off"></label>
   <button class="btn wide" id="connectbtn">Save token</button>
   <p id="tokenmsg" class="flash" hidden></p>
  </form>
  ${connected?`<p class="token-storage">The token is stored encrypted and only used to create, check and delete your servers.</p><button class="btn danger wide" id="disconnect-fly">Unlink account</button>`:''}
 </section>`,
 `<footer class="foot token-foot">Servers run on your Fly.io account, and Fly bills that usage to you.</footer>`);
 $('#tokenform').onsubmit=async e=>{
  e.preventDefault();const b=$('#connectbtn');b.disabled=true;b.textContent='Saving…';
  try{
   const d=await api('/fly/connect',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});
   flash('tokenmsg',`Connected to ${d.orgName||d.orgSlug}.`,'ok');$('#tokenmsg').hidden=false;e.target.reset();
   await refresh();tab='token';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};tokenPage();
  }catch(err){flash('tokenmsg',err.message);$('#tokenmsg').hidden=false}
  finally{b.disabled=false;b.textContent='Save token'}
 };
 if($('#disconnect-fly'))$('#disconnect-fly').onclick=async()=>{
  const b=$('#disconnect-fly');b.disabled=true;b.textContent='Unlinking…';
  try{await api('/fly/disconnect',{method:'POST',body:'{}'});await refresh();tab='token';try{localStorage.setItem('mtcloud:last-tab',tab)}catch{};tokenPage()}
  catch(err){flash('tokenmsg',err.message);$('#tokenmsg').hidden=false;b.disabled=false;b.textContent='Unlink account'}
 };
}
async function providersPage(){return tokenPage()}
async function adminPage(){shell(`<section class="panel"><div class="eyebrow">Restricted owner area</div><h1>Customer accounts</h1><p class="muted">Create, change passwords, set access days and delete accounts through the Telegram owner bot. Only the configured Telegram owner ID can run those commands.</p><div class="flash warn">Telegram commands: <code>/create username password days [email]</code>, <code>/setdays username days</code>, <code>/resetpass username newpassword</code>, <code>/delete username</code>.</div><div id="users">Loading…</div></section>`);try{const d=await api('/admin/users');$('#users').innerHTML=d.users.map(u=>`<div class="user-row"><div><b>${esc(u.username)}</b><div class="muted small">${esc(u.role)} · ${u.expires_at?'Expires '+esc(new Date(u.expires_at).toLocaleString()):'No expiry'}</div></div><span class="badge">${esc(u.org_slug||'No Fly.io org')}</span></div>`).join('')||'No accounts'}catch(e){$('#users').textContent=e.message}}
(async()=>{await refresh()})();
