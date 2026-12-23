require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const path = require('path');
const nodemailer = require('nodemailer');
const net = require('node:net');

const fs = require('node:fs');
const required = ['FLY_TOKEN_ENCRYPTION_KEY'];
for (const key of required) if (!process.env[key]) { console.error(`FATAL: Missing required environment variable ${key}. Configure it in Railway Variables before deployment.`); process.exit(1); }
if (!/^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{64})$/.test(process.env.FLY_TOKEN_ENCRYPTION_KEY)) { console.error('FATAL: FLY_TOKEN_ENCRYPTION_KEY must be 32 hex characters (legacy AES-128) or 64 hex characters (AES-256). Keep the existing value unchanged when upgrading.'); process.exit(1); }
const sessionSecret = String(process.env.SESSION_SECRET || process.env.JWT_SECRET || '');
if (sessionSecret.length < 32) { console.error('FATAL: Set SESSION_SECRET (or legacy JWT_SECRET) to at least 32 characters.'); process.exit(1); }
const dataDir = path.resolve(process.env.DATA_DIR || '/data');
const dbPath = process.env.SQLITE_PATH || path.join(dataDir, 'data.sqlite');
const requirePersistent = String(process.env.REQUIRE_PERSISTENT_DATA ?? (process.env.NODE_ENV === 'production' ? 'true' : 'false')).toLowerCase() === 'true';
const boundedLimit = (name, fallback, hardMax) => {
  const parsed = Number(process.env[name] || fallback);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, hardMax) : fallback;
};
const resourceLimits = {
  cpus: boundedLimit('MAX_CPUS_PER_MACHINE', 16, 16),
  memoryMb: boundedLimit('MAX_MEMORY_MB_PER_MACHINE', 131072, 131072),
  diskGb: boundedLimit('MAX_DISK_GB_PER_MACHINE', 500, 500)
};
if (dbPath !== ':memory:') {
  const resolvedDb = path.resolve(dbPath);
  if (requirePersistent && resolvedDb !== dataDir && !resolvedDb.startsWith(dataDir + path.sep)) {
    console.error(`FATAL: SQLITE_PATH must be inside DATA_DIR (${dataDir}); current path is ${resolvedDb}.`);
    process.exit(1);
  }
  if (requirePersistent) {
    // /proc/self/mountinfo is whitespace-delimited, but repeated spaces and
    // malformed/empty lines make split(' ')[4] unsafe. Mount paths also use
    // octal escapes (for example, \040 for a space).
    let mountInfo;
    try {
      mountInfo = fs.readFileSync('/proc/self/mountinfo', 'utf8');
    } catch (error) {
      console.error(`FATAL: Cannot inspect /proc/self/mountinfo to verify persistent storage (${error.message}). Refusing to start because durable storage cannot be confirmed.`);
      process.exit(1);
    }
    const decodeMountPath = value => value
      .replace(/\\040/g, ' ')
      .replace(/\\011/g, '\t')
      .replace(/\\012/g, '\n')
      .replace(/\\134/g, '\\');
    const mounts = mountInfo.split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => line.split(/\s+/))
      .filter(fields => fields.length >= 6 && fields[4])
      .map(fields => path.resolve(decodeMountPath(fields[4])));
    if (!mounts.includes(path.resolve(dataDir))) {
      console.error(`FATAL: Persistent volume is not mounted at ${dataDir}. Attach a persistent volume at this exact path. Refusing to start on ephemeral storage.`);
      process.exit(1);
    }
  }
  fs.mkdirSync(path.dirname(resolvedDb), { recursive: true });
  const marker = path.join(dataDir, '.m-toyin-cloud-initialized');
  if (fs.existsSync(marker) && !fs.existsSync(resolvedDb)) {
    console.error(`FATAL: Persistent database ${resolvedDb} is missing but the volume initialization marker exists. Do not start with an empty database; restore a backup to ${resolvedDb}.`);
    process.exit(1);
  }
}
const app = express();
app.set('trust proxy', 1);
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 10000');
if (dbPath !== ':memory:' && fs.existsSync(path.join(dataDir, '.m-toyin-cloud-initialized'))) {
  try {
    const integrity = db.pragma('quick_check', { simple: true });
    const existingTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    if (integrity !== 'ok' || !existingTables.has('users') || !existingTables.has('machines')) {
      throw new Error(`integrity=${integrity}; required customer tables are missing`);
    }
  } catch (error) {
    console.error(`FATAL: Existing persistent database failed validation (${error.message}). Restore a verified backup; refusing to initialize a replacement database.`);
    process.exit(1);
  }
}
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', fly_token TEXT, org_slug TEXT, expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS machines(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, app_name TEXT NOT NULL, machine_id TEXT NOT NULL, machine_name TEXT NOT NULL, region TEXT NOT NULL, state TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS provider_accounts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, provider TEXT NOT NULL, credentials TEXT NOT NULL, connected_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,provider), FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS cloud_servers(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, provider TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL, region TEXT, state TEXT, public_ip TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, metadata TEXT, FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
// Additive migrations keep existing installations and customer machines intact.
const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(c => c.name));
if (!userColumns.has('expires_at')) db.exec('ALTER TABLE users ADD COLUMN expires_at TEXT');
const machineColumns = new Set(db.prepare('PRAGMA table_info(machines)').all().map(c => c.name));
for (const [name, ddl] of Object.entries({
  public_ip: 'TEXT', public_ipv6: 'TEXT', volume_id: 'TEXT', cpu: 'INTEGER', cpu_kind: 'TEXT',
  memory_mb: 'INTEGER', disk_gb: 'INTEGER', ssh_port: 'INTEGER DEFAULT 22',
  private_key_enc: 'TEXT', key_file_name: 'TEXT', root_password_enc: 'TEXT',
  ip_mode: "TEXT DEFAULT 'dual'", lifespan_days: 'INTEGER', expires_at: 'TEXT'
})) if (!machineColumns.has(name)) db.exec(`ALTER TABLE machines ADD COLUMN ${name} ${ddl}`);
if (!machineColumns.has('order_id')) db.exec('ALTER TABLE machines ADD COLUMN order_id TEXT');
if (dbPath !== ':memory:') {
  const marker = path.join(dataDir, '.m-toyin-cloud-initialized');
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, `initialized=${new Date().toISOString()}\n`, { mode: 0o600, flag: 'wx' });
}
// Bootstrap an owner only on a fresh database. Existing owner credentials stay in the database
// and are never reset or revalidated against deployment variables on subsequent starts.
async function bootstrapOwner() {
  // Existing owner accounts are authoritative; bootstrap variables are not needed on upgrades.
  if (db.prepare("SELECT id FROM users WHERE role='owner' ORDER BY id LIMIT 1").get()) return;
  const email = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const username = String(process.env.OWNER_USERNAME || '').trim();
  const password = String(process.env.OWNER_PASSWORD || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('OWNER_EMAIL must be a valid email address (example: admin@example.com).');
  if (!/^[-_a-zA-Z0-9]{3,32}$/.test(username)) throw new Error('OWNER_USERNAME must be 3–32 letters, numbers, _ or -.');
  if (password.length < 12) throw new Error('OWNER_PASSWORD must be at least 12 characters.');
  const emailMatch = db.prepare('SELECT id FROM users WHERE lower(email)=?').get(email);
  if (emailMatch) throw new Error('OWNER_EMAIL already belongs to a non-owner account; resolve this conflict before bootstrapping.');
  if (db.prepare('SELECT id FROM users WHERE lower(username)=?').get(username.toLowerCase())) throw new Error('OWNER_USERNAME is already in use.');
  const hash = await bcrypt.hash(password, 12);
  db.prepare("INSERT INTO users(username,email,password_hash,role) VALUES(?,?,?,'owner')").run(username, email, hash);
}
const encKey = Buffer.from(process.env.FLY_TOKEN_ENCRYPTION_KEY, 'hex');
const encAlgorithm = encKey.length === 32 ? 'aes-256-gcm' : 'aes-128-gcm';
const flyApiBase = String(process.env.FLY_API_URL || 'https://api.machines.dev').replace(/\/+$/, '');
const flyGraphqlUrl = String(process.env.FLY_GRAPHQL_URL || 'https://api.fly.io/graphql');
function encrypt(value) { const iv=crypto.randomBytes(12), c=crypto.createCipheriv(encAlgorithm,encKey,iv); const body=Buffer.concat([c.update(value,'utf8'),c.final()]); return [iv.toString('hex'),c.getAuthTag().toString('hex'),body.toString('hex')].join(':'); }
function decrypt(value) { const [iv,tag,body]=value.split(':'); const d=crypto.createDecipheriv(encAlgorithm,encKey,Buffer.from(iv,'hex')); d.setAuthTag(Buffer.from(tag,'hex')); return Buffer.concat([d.update(Buffer.from(body,'hex')),d.final()]).toString('utf8'); }
function tokenFor(user) { return jwt.sign({id:user.id,role:user.role},sessionSecret,{expiresIn:'365d'}); }
function safeUser(u) { return {id:u.id,username:u.username,email:u.email,role:u.role,flyConnected:!!u.fly_token,orgSlug:u.org_slug||null,expiresAt:u.expires_at||null}; }
// Fly organization tokens are macaroons and MUST use the FlyV1 auth scheme.
// Personal tokens from `fly auth token` use Bearer instead. Preserve full token text.
function flyAuthorization(token) {
  // Accept raw tokens and tokens copied with an Authorization prefix.
  let value=String(token||'').trim();
  value=value.replace(/^Authorization\s*:\s*/i,'').trim();
  value=value.replace(/^Bearer\s+/i,'').trim();
  if(!value) throw new Error('The saved Fly.io token is empty. Reconnect your Fly.io account.');
  return /^FlyV1\s/i.test(value) ? value : `Bearer ${value}`;
}
function auth(req,res,next) { try { const raw=req.cookies.mtcloud; if(!raw) return res.status(401).json({error:'Please sign in.'}); req.auth=jwt.verify(raw,sessionSecret); req.user=db.prepare('SELECT * FROM users WHERE id=?').get(req.auth.id); if(!req.user) return res.status(401).json({error:'Account not found.'}); if(req.user.role==='suspended') return res.status(403).json({error:'This account has been suspended.'}); if(req.user.role!=='owner' && req.user.expires_at && Date.parse(req.user.expires_at)<=Date.now()) return res.status(403).json({error:'Your account access has expired. Contact the owner.'}); next(); } catch { return res.status(401).json({error:'Session expired. Please sign in again.'}); } }
function owner(req,res,next) { if(req.user.role!=='owner') return res.status(403).json({error:'Owner access required.'}); next(); }
async function fly(user, method, endpoint, body) { if(!user.fly_token) throw new Error('Connect your Fly.io organization token first.'); const token=decrypt(user.fly_token); const response=await fetch(flyApiBase+'/v1'+endpoint,{method,headers:{Authorization:flyAuthorization(token),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}); const text=await response.text(); let data={}; try{data=text?JSON.parse(text):{};}catch{data={message:text};} if(!response.ok) {
  if(response.status===401 || response.status===403) throw new Error(`Fly.io rejected the saved token (HTTP ${response.status}). Reconnect using a current organization token created for the same Fly.io organization. Paste the complete token exactly as copied (including the FlyV1 prefix if present); do not paste your Fly.io password. If the token was revoked or expired, create a new organization token and reconnect. Provider response: ${String(data.error||data.message||text||'unauthorized').slice(0,220)}`);
  throw new Error(data.error||data.message||`Fly.io API returned ${response.status}`);
} return data; }
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],scriptSrc:["'self'"],imgSrc:["'self'","data:"],connectSrc:["'self'"]}}}));
app.use(express.json({limit:'20kb'})); app.use(cookieParser());
app.use('/api/auth',rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false}));
app.use('/api/fly',rateLimit({windowMs:60*1000,limit:20,standardHeaders:true,legacyHeaders:false}));
app.use('/api/machines',rateLimit({windowMs:60*1000,limit:10,standardHeaders:true,legacyHeaders:false}));
app.use(express.static(path.join(__dirname,'..','public')));
app.post('/api/auth/login',async(req,res)=>{const {email,username,identifier,password}=req.body||{};const loginId=String(identifier||email||username||'').trim().toLowerCase();const u=db.prepare('SELECT * FROM users WHERE lower(email)=? OR lower(username)=?').get(loginId,loginId);if(!u||!await bcrypt.compare(password||'',u.password_hash))return res.status(401).json({error:'Incorrect username or password.'});if(u.role==='suspended')return res.status(403).json({error:'This account has been suspended.'});if(u.role!=='owner'&&u.expires_at&&Date.parse(u.expires_at)<=Date.now())return res.status(403).json({error:'Your account access has expired. Contact the owner.'});res.cookie('mtcloud',tokenFor(u),{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:365*864e5});res.json({user:safeUser(u)});});
// Logging out only clears the browser session. The user's encrypted Fly token remains in SQLite.
app.post('/api/auth/logout',(req,res)=>{res.clearCookie('mtcloud');res.json({ok:true});});
// This explicit user action is the ONLY route that clears a user's saved Fly token.
app.post('/api/fly/disconnect',auth,(req,res)=>{try{db.prepare('UPDATE users SET fly_token=NULL,org_slug=NULL WHERE id=?').run(req.user.id);res.json({ok:true,message:'Fly.io disconnected from this account.'});}catch(e){res.status(500).json({error:e.message});}});
app.get('/api/health',(req,res)=>res.json({ok:true,service:'m-toyin-cloud',database:'connected',persistentDataRequired:requirePersistent,dataDirectory:dataDir}));
app.get('/api/me',auth,(req,res)=>res.json({user:safeUser(req.user),limits:{machines:req.user.role==='owner'?null:5,cpus:resourceLimits.cpus,memoryMb:resourceLimits.memoryMb,diskGb:resourceLimits.diskGb}}));
app.post('/api/fly/connect',auth,async(req,res)=>{try{
  const {token}=req.body||{};
  if(typeof token!=='string'||token.trim().length<20||token.trim().length>10000)return res.status(400).json({error:'Paste a valid Fly.io organization token.'});
  const cleanToken=token.trim();
  // Fly's organization listing is exposed through its GraphQL API. An org-scoped
  // token should expose the organization it was created for; no slug is entered by the user.
  const orgResponse=await fetch(flyGraphqlUrl,{method:'POST',headers:{Authorization:flyAuthorization(cleanToken),'Content-Type':'application/json'},body:JSON.stringify({query:'{ organizations { nodes { rawSlug name } } }'})});
  const orgPayload=await orgResponse.json().catch(()=>({}));
  if(!orgResponse.ok||orgPayload.errors?.length)return res.status(400).json({error:'Fly.io could not read organizations for this token. Use an active organization-scoped token and try again.'});
  let orgs=(orgPayload.data?.organizations?.nodes||[]).filter(o=>o.rawSlug);
  if(process.env.FLY_ORG_SLUG) orgs=orgs.filter(o=>String(o.rawSlug).toLowerCase()===String(process.env.FLY_ORG_SLUG).trim().toLowerCase());
  if(!orgs.length)return res.status(400).json({error:'No Fly.io organization was found for this token. Create an organization token from the Fly.io organization you want to use.'});
  // An organization-scoped token is expected to identify one organization.
  // If a personal token exposes several, require a scoped token rather than guessing.
  if(orgs.length!==1)return res.status(400).json({error:'This token can access multiple organizations, so the target is ambiguous. Create an organization-scoped token for the one organization you want; the panel will detect it automatically.'});
  const org=orgs[0],slug=String(org.rawSlug).trim();
  if(req.user.org_slug && req.user.org_slug!==slug && db.prepare('SELECT COUNT(*) n FROM machines WHERE user_id=?').get(req.user.id).n) return res.status(409).json({error:'This account already has servers in its currently connected Fly.io organization. Delete those servers before switching to a different organization, or reconnect a token for the same organization.'});
  const verify=await fetch(`${flyApiBase}/v1/apps?org_slug=${encodeURIComponent(slug)}`,{headers:{Authorization:flyAuthorization(cleanToken)}});
  if(!verify.ok){const t=await verify.text();return res.status(400).json({error:`Fly.io found organization “${org.name||slug}” but could not verify app access (${verify.status}). Check that this is an organization token with app-management permissions. ${t.slice(0,140)}`});}
  db.prepare('UPDATE users SET fly_token=?,org_slug=? WHERE id=?').run(encrypt(cleanToken),slug,req.user.id);
  res.json({ok:true,orgSlug:slug,orgName:org.name||slug});
}catch(e){res.status(500).json({error:e.message});}});
// Fly.io credentials are encrypted and stored separately per user; the owner can disconnect their own account.
async function flyGraphql(user, query, variables) {
  const token = decrypt(user.fly_token);
  const response = await fetch(flyGraphqlUrl, {
    method: 'POST',
    headers: { Authorization: flyAuthorization(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.errors?.length) {
    throw new Error(payload.errors?.map(x => x.message).join('; ') || `Fly.io IP allocation failed (${response.status}).`);
  }
  return payload.data;
}
async function allocateFlyIp(user, appName, type) {
  const query = `mutation($input: AllocateIPAddressInput!) { allocateIpAddress(input: $input) { ipAddress { address type } } }`;
  const data = await flyGraphql(user, query, { input: { appId: appName, type } });
  return data?.allocateIpAddress?.ipAddress?.address || null;
}
function sshString(value) { const b=Buffer.isBuffer(value)?value:Buffer.from(value); const len=Buffer.alloc(4); len.writeUInt32BE(b.length); return Buffer.concat([len,b]); }
function generateSshCredentials(serverName) {
  const pair=crypto.generateKeyPairSync('ed25519');
  const der=pair.publicKey.export({format:'der',type:'spki'});
  const raw=der.subarray(der.length-32);
  const wire=Buffer.concat([sshString('ssh-ed25519'),sshString(raw)]);
  const publicKey=`ssh-ed25519 ${wire.toString('base64')} mt-cloud-${serverName}`;
  const privateKey=pair.privateKey.export({format:'pem',type:'pkcs8'}).toString();
  return {publicKey,privateKey};
}
function generateRootPassword() {
  // 24 random bytes encoded as URL-safe text: unique, high-entropy per Machine.
  return crypto.randomBytes(24).toString('base64url');
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitForMachineStarted(user, appName, machineId, timeoutMs=90000) {
  const until=Date.now()+timeoutMs; let lastState='unknown';
  while(Date.now()<until) {
    const m=await fly(user,'GET',`/apps/${appName}/machines/${machineId}`);
    lastState=m.state||lastState;
    if(lastState==='started') { await sleep(2500); return m; }
    if(['stopped','destroyed'].includes(lastState)) throw new Error(`Fly.io created the Machine but it entered state “${lastState}”. Check the Fly.io app logs before retrying.`);
    await sleep(2000);
  }
  throw new Error(`Fly.io did not report the Machine as started within ${Math.round(timeoutMs/1000)} seconds (last state: ${lastState}). Check Fly.io capacity and image access.`);
}
async function waitForSshBanner(host, port=22, timeoutMs=75000) {
  const deadline=Date.now()+timeoutMs;
  let lastError='SSH service has not become reachable yet';
  while(Date.now()<deadline) {
    await new Promise(resolve=>{
      const socket=net.createConnection({host,port});
      let done=false;
      const finish=()=>{if(done)return;done=true;socket.destroy();resolve();};
      const timer=setTimeout(()=>{lastError='Timed out waiting for the SSH banner';finish();},5000);
      socket.once('data',chunk=>{
        clearTimeout(timer);
        if(/^SSH-\d+\.\d+-/.test(chunk.toString('utf8'))) lastError='';
        else lastError='Port 22 answered but did not return an SSH protocol banner';
        finish();
      });
      socket.once('connect',()=>{});
      socket.once('error',err=>{clearTimeout(timer);lastError=err.code||err.message;finish();});
      socket.once('close',()=>{clearTimeout(timer);finish();});
    });
    if(!lastError)return;
    await sleep(2500);
  }
  throw new Error(`Machine booted, but public SSH root:22 did not become ready: ${lastError}. Verify the VPS image was rebuilt and the Fly TCP mapping is public 22 → guest 2222.`);
}

async function sendMachineReadyEmail(user, machine) {
  if (String(user.email||'').endsWith('@accounts.invalid')) return false;
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !MAIL_FROM) return false;
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({ host: SMTP_HOST, port, secure: port === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
  const sshTarget = machine.publicIp ? `ssh -p ${machine.sshPort} root@${machine.publicIp}` : `ssh -6 -p ${machine.sshPort} root@${machine.publicIpv6}`;
  await transporter.sendMail({
    from: MAIL_FROM, to: user.email, subject: `Your M•Toyin Cloud server ${machine.name} is ready`,
    text: `Your server is ready.\n\nServer: ${machine.name}\nStatus: ${machine.state}\nOperating system: Ubuntu 24.04 Fly Machine guest\nGame ports (TCP+UDP): ${machine.gamePorts}\nCPU: ${machine.cpu} vCPU\nMemory: ${machine.memoryMb} MB\nPersistent storage: ${machine.diskGb} GB mounted at /data\nPublic IPv4: ${machine.publicIp || 'Not allocated'}\nPublic IPv6: ${machine.publicIpv6 || 'Not allocated'}\nUsername: root\nSSH port: ${machine.sshPort}\nAuthentication: root password (retrieve securely from the dashboard) and automatically generated SSH private key\n\nSSH command:\n${sshTarget}\n\nRetrieve the generated root password from the My VPS page in your dashboard.\n\nImportant: This is an Ubuntu 24.04 Fly Machine microVM with guest-root access, not a conventional KVM VPS. Docker Engine is included and starts under Supervisor; Wings is conditional on live Docker/cgroup/network checks. KVM and nested virtualization are unavailable. Store important files under /data because the root filesystem is ephemeral. Fly.io bills your connected organization directly.`,
    html: `<h2>Your M•Toyin Cloud server is ready</h2><p><b>${machine.name}</b> is running.</p><table><tr><td>OS</td><td>Ubuntu 24.04 environment</td></tr><tr><td>CPU</td><td>${machine.cpu} vCPU</td></tr><tr><td>RAM</td><td>${machine.memoryMb} MB</td></tr><tr><td>Storage</td><td>${machine.diskGb} GB at /data</td></tr><tr><td>IPv4</td><td>${machine.publicIp || 'Not allocated'}</td></tr><tr><td>IPv6</td><td>${machine.publicIpv6 || 'Not allocated'}</td></tr><tr><td>Username</td><td>root</td></tr><tr><td>SSH port</td><td>${machine.sshPort}</td></tr><tr><td>Game allocations</td><td>TCP/UDP ${machine.gamePorts}</td></tr><tr><td>Authentication</td><td>Root password (retrieve from dashboard) and automatically generated SSH key</td></tr></table><p><code>${sshTarget}</code></p><p>Keep data in /data. This is a Fly Machine microVM, not a KVM VPS. Docker Engine is included; Wings is enabled only if live compatibility checks pass. KVM and nested virtualization are unavailable. Fly.io bills your connected organization directly.</p>`
  });
  return true;
}
app.get('/api/machines',auth,async(req,res)=>{
  try {
    const rows=db.prepare('SELECT * FROM machines WHERE user_id=? ORDER BY id DESC').all(req.user.id);
    const result=[];
    for(const m of rows){
      try {
        const live=await fly(req.user,'GET',`/apps/${m.app_name}/machines/${m.machine_id}`);
        const guest=live.config?.guest||{};
        let actualDiskGb = Number(m.disk_gb) || null;
        let volumeState = 'unknown';
        if (m.volume_id) {
          try {
            const volume = await fly(req.user, 'GET', `/apps/${m.app_name}/volumes/${m.volume_id}`);
            if (Number.isFinite(Number(volume.size_gb)) && Number(volume.size_gb) > 0) actualDiskGb = Number(volume.size_gb);
            volumeState = volume.state || (volume.id ? 'attached' : 'unknown');
          } catch (volumeError) {
            console.warn(`Could not refresh Fly.io volume ${m.volume_id}:`, volumeError.message);
            volumeState = 'unavailable';
          }
        }
        const updated={...m,state:live.state||m.state,region:live.region||m.region,
          cpu:guest.cpus||m.cpu,cpu_kind:guest.cpu_kind||m.cpu_kind,
          memory_mb:guest.memory_mb||m.memory_mb,disk_gb:actualDiskGb,volume_state:volumeState,game_ports:String(process.env.GAME_PORTS||'19132,25565,27015'),
          key_available:!!m.private_key_enc,key_file_name:m.key_file_name||`${m.machine_name}.pem`};
        const {private_key_enc,root_password_enc,...publicUpdated}=updated;
        result.push(publicUpdated);
        db.prepare('UPDATE machines SET state=?,region=?,cpu=?,cpu_kind=?,memory_mb=? WHERE id=?').run(updated.state,updated.region,updated.cpu,updated.cpu_kind,updated.memory_mb,m.id);
      } catch (providerError) { const {private_key_enc,root_password_enc,...publicMachine}=m; result.push({...publicMachine,state:'unknown',provider_unavailable:true,volume_state:m.volume_id?'cached':'unknown',key_available:!!m.private_key_enc,key_file_name:m.key_file_name||`${m.machine_name}.pem`}); console.warn(`Could not refresh Fly.io state for Machine ${m.machine_id}:`,providerError.message); }
    }
    res.json({machines:result});
  } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/machines',auth,async(req,res)=>{
  let appName=null, volumeId=null, machineId=null, appCreated=false;
  try {
    if (!req.user.fly_token || !req.user.org_slug) return res.status(400).json({error:'Connect your own Fly.io organization token before creating a server. Fly.io bills that connected organization directly.'});
    const vpsImage=String(process.env.VPS_IMAGE||'').trim();
    if (!vpsImage) return res.status(503).json({error:'Ubuntu image is not configured. Publish the vps-image GitHub Actions workflow, make the GHCR package public, then set VPS_IMAGE to its exact image tag in Render.'});
    const {name,region,cpu,cpuKind,memory,disk,ipMode='dual',lifespanDays=30,confirmBilling,confirmIpv4}=req.body||{};
    const count=db.prepare('SELECT COUNT(*) n FROM machines WHERE user_id=?').get(req.user.id).n;
    const maxMachines=req.user.role==='owner'?Infinity:5, maxCpu=resourceLimits.cpus, maxMem=resourceLimits.memoryMb, maxDisk=resourceLimits.diskGb;
    const cpus=Number(cpu), mem=Number(memory), diskGb=Number(disk), kind=String(cpuKind||'shared'), ipModeValue=String(ipMode), days=Number(lifespanDays);
    if(count>=maxMachines)return res.status(400).json({error:`Your account limit is ${maxMachines} machines.`});
    if(!/^[a-z][a-z0-9-]{2,25}$/.test(name||''))return res.status(400).json({error:'Server name must be 3–26 lowercase letters/numbers/hyphens and start with a letter.'});
    if(!['ams','lhr','fra','iad','ord','sjc','sea','syd','nrt','sin','bom','jnb','gru'].includes(region))return res.status(400).json({error:'Choose a supported region.'});
    if(![1,2,4,8,16].includes(cpus)||cpus>maxCpu||!Number.isInteger(mem)||mem<4096||mem>maxMem||!['shared','performance'].includes(kind)||!Number.isInteger(diskGb)||diskGb<20||diskGb>maxDisk)return res.status(400).json({error:'Pterodactyl-ready machines require at least 4 GB RAM and 20 GB disk (maximum 128 GB RAM and 500 GB disk).'});
    if(mem>16384 && kind!=='performance')return res.status(400).json({error:'More than 16 GB RAM requires Performance CPU on Fly.io.'});
    if(kind==='performance' && mem>cpus*8192)return res.status(400).json({error:`${mem/1024} GB RAM requires at least ${Math.ceil(mem/8192)} Performance vCPUs on Fly.io. Select the matching vCPU tier.`});
    if(ipModeValue!=='dual')return res.status(400).json({error:'This Pterodactyl-ready machine profile requires IPv4 + IPv6 networking with a dedicated public IPv4 address for UDP game traffic.'});
    if(!Number.isInteger(days)||days<1||days>3650)return res.status(400).json({error:'Lifespan must be between 1 and 3650 days.'});
    if(confirmBilling!=='yes' || (ipModeValue==='dual' && confirmIpv4!=='yes'))return res.status(400).json({error:'Confirm Fly.io billing and any applicable public IPv4 charges.'});
    // Fly port ranges all route to one internal port; they are NOT one-to-one
    // mappings for Wings allocations. Expose explicit same-number TCP/UDP ports.
    const gamePortParts=String(process.env.GAME_PORTS||'19132,25565,27015').split(',').map(x=>x.trim());
    if(!gamePortParts.length||gamePortParts.some(x=>!/^\d+$/.test(x))) return res.status(400).json({error:'GAME_PORTS must be a comma-separated list of numeric ports.'});
    const gamePorts=gamePortParts.map(Number);
    if(gamePorts.length>3||gamePorts.some(p=>!Number.isInteger(p)||p<1025||p>65535)||new Set(gamePorts).size!==gamePorts.length) return res.status(400).json({error:'GAME_PORTS must contain 1–3 unique ports between 1025 and 65535.'});
    const gamePortServices=gamePorts.flatMap(port=>[{protocol:'tcp',internal_port:port,ports:[{port}]},{protocol:'udp',internal_port:port,ports:[{port}]}]);
    if(gamePortServices.length+5>11) return res.status(400).json({error:'This Toyin Fly profile allows at most three game ports alongside its five management mappings (SSH, HTTP, HTTPS, Wings API 8080 and SFTP).'});
    const credentials=generateSshCredentials(name);
    const rootPassword=generateRootPassword();
    appName=`mtc${req.user.id}${crypto.randomBytes(4).toString('hex')}`.slice(0,30);
    await fly(req.user,'POST','/apps',{app_name:appName,org_slug:req.user.org_slug}); appCreated=true;
    let publicIp=null, publicIpv6=null;
    if(ipModeValue==='dual') {
      publicIp=await allocateFlyIp(req.user,appName,'v4');
      if(!publicIp) throw new Error('Fly.io did not return a public IPv4 address. No Machine was launched. Check IP allocation permissions and billing.');
      try { publicIpv6=await allocateFlyIp(req.user,appName,'v6'); } catch (ip6Error) { console.warn('Optional IPv6 allocation failed:',ip6Error.message); }
    } else {
      publicIpv6=await allocateFlyIp(req.user,appName,'v6');
      if(!publicIpv6) throw new Error('Fly.io did not return a public IPv6 address. No Machine was launched.');
    }
    const volumeName=`data${req.user.id}${crypto.randomBytes(3).toString('hex')}`.slice(0,30);
    const volume=await fly(req.user,'POST',`/apps/${appName}/volumes`,{name:volumeName,region,size_gb:diskGb,encrypted:true,auto_backup_enabled:true});
    volumeId=volume.id;
    if(!volumeId) throw new Error('Fly.io did not return a volume ID. The incomplete app was rolled back.');
    const machinePayload={
      name,region,skip_launch:false,
      config:{image:vpsImage,env:{SSH_AUTHORIZED_KEY:credentials.publicKey,SSH_ROOT_PASSWORD:rootPassword,VPS_SERVER_NAME:name,TOYIN_VPS_MEMORY_MB:String(mem),TOYIN_VPS_DISK_GB:String(diskGb),TOYIN_VPS_CPU_COUNT:String(cpus),TOYIN_VPS_GAME_PORTS:gamePorts.join(','),TOYIN_VPS_IP_MODE:ipModeValue},guest:{cpu_kind:kind,cpus,memory_mb:mem},mounts:[{volume:volumeId,path:'/data'}],services:[{protocol:'tcp',internal_port:2222,ports:[{port:22}]},{protocol:'tcp',internal_port:2022,ports:[{port:2022}]},{protocol:'tcp',internal_port:80,ports:[{port:80,handlers:['http'],force_https:false}]},{protocol:'tcp',internal_port:443,ports:[{port:443}]},{protocol:'tcp',internal_port:8080,ports:[{port:8080}]},...gamePortServices],restart:{policy:'always'}}
    };
    // Fly may have no free host capacity for a large Machine on the host that
    // owns the newly-created volume. Retry only this explicit capacity failure;
    // never silently reduce the customer's selected CPU/RAM.
    let machine, capacityError;
    for(let attempt=0;attempt<3;attempt++){
      try {
        machine=await fly(req.user,'POST',`/apps/${appName}/machines`,machinePayload);
        capacityError=null;
        break;
      } catch(createError) {
        const message=String(createError.message||'');
        const capacity=/insufficient resources|not enough (?:host )?capacity|no capacity|failed_precondition/i.test(message);
        if(!capacity) throw createError;
        capacityError=createError;
        if(attempt<2) await sleep((attempt+1)*12000);
      }
    }
    if(capacityError) {
      throw new Error(`Fly.io has no available host capacity in ${region} for ${cpus} ${kind} vCPU and ${Math.round(mem/1024)} GB RAM with the attached volume. The app will be cleaned up. Try again later, choose another region, or select a smaller CPU/RAM size. Original provider message: ${capacityError.message}`);
    }
    machineId=machine.id;
    if(!machineId) throw new Error('Fly.io did not return a Machine ID. The incomplete app was rolled back.');
    const live=await waitForMachineStarted(req.user,appName,machineId);
    const sshHost=publicIp||publicIpv6;
    await waitForSshBanner(sshHost,22);
    const sshPort=22, state=live.state||'started'; // Public Fly TCP port 22 maps to guest sshd port 2222.
    const keyFileName=`${name}.pem`, expiresAt=new Date(Date.now()+days*86400000).toISOString();
    const orderId=`ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const result={orderId,id:machineId,appName,name,region,state,publicIp,publicIpv6,ipMode:ipModeValue,lifespanDays:days,expiresAt,username:'root',rootPassword,sshPort,sshCommand:`ssh ${publicIp?'':'-6 '}-p ${sshPort} root@${sshHost}`,keyFileName,privateKeyAvailable:true,cpu:cpus,cpuKind:kind,memoryMb:mem,diskGb,volumeId,gamePorts:gamePorts.join(", "),os:'Ubuntu 24.04'};
    const inserted=db.prepare('INSERT INTO machines(user_id,app_name,machine_id,machine_name,region,state,public_ip,public_ipv6,volume_id,cpu,cpu_kind,memory_mb,disk_gb,ssh_port,private_key_enc,key_file_name,root_password_enc,ip_mode,lifespan_days,expires_at,order_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(req.user.id,appName,machineId,name,region,state,publicIp,publicIpv6,volumeId,cpus,kind,mem,diskGb,sshPort,encrypt(credentials.privateKey),keyFileName,encrypt(rootPassword),ipModeValue,days,expiresAt,orderId);
    result.recordId=Number(inserted.lastInsertRowid);
    let emailSent=false;
    try { emailSent=await sendMachineReadyEmail(req.user,result); } catch(mailError) { console.error('VPS-ready email failed:',mailError.message); }
    let ownerTelegramSent=false;
    try { ownerTelegramSent=await sendOwnerMachineReadyTelegram(req.user,result); }
    catch(telegramError) { console.error(`Owner VPS notification failed for ${orderId}:`,telegramError.message); }
    res.json({ok:true,machine:result,emailSent,ownerTelegramSent,emailAvailable:!String(req.user.email||'').endsWith('@accounts.invalid'),emailConfigured:!!(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS&&process.env.MAIL_FROM),privateKeyDelivery:'encrypted-retrievable'});
  } catch(e) {
    if(appName){
      const cleanupErrors=[];
      if(machineId) try{await fly(req.user,'DELETE',`/apps/${appName}/machines/${machineId}?force=true`);}catch(cleanup){if(!/404|not found|does not exist/i.test(cleanup.message))cleanupErrors.push(`Machine cleanup: ${cleanup.message}`);}
      if(volumeId) try{await fly(req.user,'DELETE',`/apps/${appName}/volumes/${volumeId}`);}catch(cleanup){if(!/404|not found|does not exist/i.test(cleanup.message))cleanupErrors.push(`Volume cleanup: ${cleanup.message}`);}
      if(appCreated) try{await fly(req.user,'DELETE',`/apps/${appName}?force=true`);}catch(cleanup){if(!/404|not found|does not exist/i.test(cleanup.message))cleanupErrors.push(`App cleanup: ${cleanup.message}`);}
      if(cleanupErrors.length)e.message+=`\nCleanup needs attention in Fly.io: ${cleanupErrors.join('; ')}`;
    }
    res.status(400).json({error:e.message});
  }
});
app.post('/api/machines/:id/renew',auth,(req,res)=>{
  try {
    const id=Number(req.params.id), days=Number(req.body?.days);
    if(!Number.isSafeInteger(id)||id<1) return res.status(400).json({error:'Invalid server.'});
    if(!Number.isInteger(days)||days<1||days>3650) return res.status(400).json({error:'Choose between 1 and 3650 days.'});
    const m=db.prepare('SELECT * FROM machines WHERE id=? AND user_id=?').get(id,req.user.id);
    if(!m) return res.status(404).json({error:'Server not found.'});
    if(m.state==='expired'||!m.expires_at||Date.parse(m.expires_at)<=Date.now()) return res.status(410).json({error:'This server has expired or is already being deleted. Create a new server instead.'});
    const oldExpiry=Date.parse(m.expires_at);
    if(!Number.isFinite(oldExpiry)) return res.status(409).json({error:'The saved expiry date is invalid. Contact the owner.'});
    const nextExpiry=new Date(Math.max(Date.now(),oldExpiry)+days*86400000).toISOString();
    const update=db.prepare('UPDATE machines SET expires_at=?, lifespan_days=COALESCE(lifespan_days,0)+? WHERE id=? AND user_id=? AND expires_at=?');
    const changed=update.run(nextExpiry,days,id,req.user.id,m.expires_at).changes;
    if(!changed) return res.status(409).json({error:'The expiry date changed while renewing. Refresh and try again.'});
    res.json({ok:true,id,addedDays:days,expiresAt:nextExpiry,remainingMs:Math.max(0,Date.parse(nextExpiry)-Date.now())});
  } catch(e) { res.status(400).json({error:e.message}); }
});
app.get('/api/machines/:id/root-password',auth,(req,res)=>{
  const m=db.prepare('SELECT root_password_enc FROM machines WHERE id=? AND user_id=?').get(Number(req.params.id),req.user.id);
  if(!m)return res.status(404).json({error:'Server not found.'});
  if(!m.root_password_enc)return res.status(404).json({error:'No saved root password exists for this older server.'});
  try { res.set('Cache-Control','no-store, private, max-age=0'); res.json({username:'root',password:decrypt(m.root_password_enc),port:22}); }
  catch(e){res.status(500).json({error:'Could not decrypt the saved root password. Check that FLY_TOKEN_ENCRYPTION_KEY has not changed.'});}
});
app.get('/api/machines/:id/ssh-key',auth,(req,res)=>{
  const m=db.prepare('SELECT id,private_key_enc,key_file_name FROM machines WHERE id=? AND user_id=?').get(Number(req.params.id),req.user.id);
  if(!m)return res.status(404).json({error:'Server not found.'});
  if(!m.private_key_enc)return res.status(404).json({error:'This server was created before encrypted key recovery was added. Its original private key cannot be reconstructed; create a replacement key/server before deleting the old one.'});
  try {
    const key=decrypt(m.private_key_enc);
    res.set({'Content-Type':'application/x-pem-file; charset=utf-8','Content-Disposition':`attachment; filename="${String(m.key_file_name||'server.pem').replace(/[^a-zA-Z0-9._-]/g,'_')}"`,'Cache-Control':'no-store, private, max-age=0','Pragma':'no-cache'});
    res.send(key);
  } catch(e) { console.error('SSH key decrypt failed:',e.message); res.status(500).json({error:'Could not decrypt this SSH key. Check that FLY_TOKEN_ENCRYPTION_KEY has not changed.'}); }
});
app.post('/api/machines/:id/ssh-key/rotate',auth,async(req,res)=>{
  try {
    const m=db.prepare('SELECT * FROM machines WHERE id=? AND user_id=?').get(Number(req.params.id),req.user.id);
    if(!m)return res.status(404).json({error:'Server not found.'});
    const live=await fly(req.user,'GET',`/apps/${m.app_name}/machines/${m.machine_id}`);
    if(!live.config||typeof live.config!=='object')throw new Error('Fly.io did not return the current Machine configuration; no changes were made.');
    const credentials=generateSshCredentials(m.machine_name);
    const config={...live.config,env:{...(live.config.env||{}),SSH_AUTHORIZED_KEY:credentials.publicKey}};
    await fly(req.user,'POST',`/apps/${m.app_name}/machines/${m.machine_id}`,{config,...(live.version?{current_version:live.version}:{})});
    const keyFileName=m.key_file_name||`${m.machine_name}.pem`;
    // Save the new private key immediately after Fly accepts the config update.
    // If the reboot takes longer than expected, the customer can still retrieve it.
    db.prepare("UPDATE machines SET private_key_enc=?,key_file_name=?,state='updating' WHERE id=?").run(encrypt(credentials.privateKey),keyFileName,m.id);
    const started=await waitForMachineStarted(req.user,m.app_name,m.machine_id,120000);
    db.prepare("UPDATE machines SET state=? WHERE id=?").run(started.state||'started',m.id);
    res.json({ok:true,id:m.id,keyFileName,state:started.state||'started'});
  } catch(e) { res.status(400).json({error:`SSH key replacement failed: ${e.message}`}); }
});
async function machineAction(req,res,action){
  try{
    const m=db.prepare('SELECT * FROM machines WHERE id=? AND user_id=?').get(Number(req.params.id),req.user.id);
    if(!m)return res.status(404).json({error:'Server not found.'});
    let data;
    if(action==='delete'){
      const missing=e=>/404|not found|does not exist/i.test(e.message||'');
      try{await fly(req.user,'DELETE',`/apps/${m.app_name}/machines/${m.machine_id}?force=true`);}catch(e){if(!missing(e))throw new Error(`Machine deletion failed: ${e.message}`);}
      if(m.volume_id) try{await fly(req.user,'DELETE',`/apps/${m.app_name}/volumes/${m.volume_id}`);}catch(e){if(!missing(e))throw new Error(`Machine was removed, but its volume could not be deleted. The record was kept so you can retry. ${e.message}`);}
      try{await fly(req.user,'DELETE',`/apps/${m.app_name}?force=true`);}catch(e){if(!missing(e))throw new Error(`Machine and volume were removed, but the Fly.io app could not be deleted. Retry to finish cleanup. ${e.message}`);}
      db.prepare('DELETE FROM machines WHERE id=?').run(m.id);
    } else {
      data=await fly(req.user,'POST',`/apps/${m.app_name}/machines/${m.machine_id}/${action}`,{});
      let live;
      if(action==='start'||action==='restart') live=await waitForMachineStarted(req.user,m.app_name,m.machine_id,120000);
      else {
        const until=Date.now()+60000;
        do {
          live=await fly(req.user,'GET',`/apps/${m.app_name}/machines/${m.machine_id}`);
          if(live.state==='stopped') break;
          await sleep(1500);
        } while(Date.now()<until);
        if(live?.state!=='stopped') throw new Error(`Fly.io accepted the stop request but did not report stopped state (last state: ${live?.state||'unknown'}). Refresh the server status in a moment.`);
      }
      db.prepare('UPDATE machines SET state=? WHERE id=?').run(live.state||'unknown',m.id);
      data={...data,state:live.state||'unknown'};
    }
    res.json({ok:true,data});
  }catch(e){res.status(400).json({error:e.message});}
}
app.post('/api/machines/:id/:action',auth,(req,res)=>{const a=req.params.action;if(!['start','stop','restart','delete'].includes(a))return res.status(400).json({error:'Unsupported action.'});machineAction(req,res,a);});

app.get('/api/admin/users',auth,owner,(req,res)=>res.json({users:db.prepare('SELECT id,username,email,role,org_slug,expires_at,created_at FROM users ORDER BY id DESC').all()}));
app.post('/api/admin/users/:id/suspend',auth,owner,(req,res)=>{const target=db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id));if(!target||target.role==='owner')return res.status(400).json({error:'Cannot suspend this account.'});db.prepare("UPDATE users SET role='suspended' WHERE id=?").run(target.id);res.json({ok:true});});
async function telegramCall(method, body) {
  const response=await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||!payload.ok) throw new Error(payload.description||`Telegram ${method} failed (${response.status})`);
  return payload.result;
}

async function sendOwnerMachineReadyTelegram(customer, machine) {
  const token=String(process.env.BOT_TOKEN||'').trim();
  const ownerId=String(process.env.OWNER_ID||'').trim();
  if(!token || !/^\d+$/.test(ownerId)) {
    console.warn('Owner VPS notification skipped: configure BOT_TOKEN and numeric OWNER_ID.');
    return false;
  }
  const ip=machine.publicIp || machine.publicIpv6 || 'Not assigned';
  const expiry=new Date(machine.expiresAt);
  const expiryText=Number.isNaN(expiry.getTime()) ? String(machine.expiresAt||'Not set') :
    expiry.toLocaleString('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})+' UTC';
  const memoryGb=Number(machine.memoryMb)/1024;
  const sshHost=machine.publicIp || machine.publicIpv6 || 'IP_NOT_ASSIGNED';
  const message=[
    '🔑 YOUR VPS IS READY!',
    '────────────────────────────',
    `🧾 Order: ${machine.orderId} · ${String(machine.name||'VPS').toUpperCase()}`,
    '',
    `🌐 IP: ${ip}`,
    '👤 SSH user: root',
    `🔑 Password: ${machine.rootPassword}`,
    `🔌 Port: ${machine.sshPort||22}`,
    `🐧 OS: ${machine.os||'Ubuntu 24.04'}`,
    `📍 Region: ${machine.region}`,
    `🧠 ${Number.isInteger(memoryGb)?memoryGb:memoryGb.toFixed(1)} GB · ⚙️ ${machine.cpu} vCPU · 💾 ${machine.diskGb} GB SSD`,
    `⏳ Expires: ${expiryText}`,
    '',
    `ssh root@${sshHost} -p ${machine.sshPort||22}`,
    '',
    '⚠️ Change your password after the first login. Customer credentials are also available under My Products.'
  ].join('\n');
  await telegramCall('sendMessage',{chat_id:ownerId,text:message,disable_web_page_preview:true});
  return true;
}
async function ownerBotCommand(message) {
  const chatId=String(message.chat?.id||'');
  const senderId=String(message.from?.id||'');
  const raw=String(message.text||'').trim();
  if(!raw.startsWith('/')) return;
  const [command,...args]=raw.split(/\s+/);
  const cmd=command.split('@')[0].toLowerCase();
  const reply=async text=>telegramCall('sendMessage',{chat_id:chatId,text,disable_web_page_preview:true});
  if(message.chat?.type!=='private') return;
  if(cmd==='/id') return reply(`Your Telegram user ID: ${senderId}\nThis chat ID: ${chatId}`);
  if(!/^\d+$/.test(String(process.env.OWNER_ID||''))) return reply('Owner commands are disabled. Set OWNER_ID in Render first. Send /id to retrieve your Telegram IDs.');
  if(senderId!==String(process.env.OWNER_ID)) return;
  if(process.env.CHAT_ID && chatId!==String(process.env.CHAT_ID)) return;
  if(cmd==='/start'||cmd==='/help') return reply('M•Toyin Cloud owner bot\n\n/create <username> <password> <days> [email]\n/setdays <username> <days>\n/resetpass <username> <newpassword>\n/delete <username>\n/users\n\nOnly the configured OWNER_ID can use these commands. Passwords must be at least 10 characters. Days: 1–3650.');
  if(cmd==='/create') {
    const [username,password,daysText,emailArg]=args; const days=Number(daysText);
    if(!username||!/^[-_a-zA-Z0-9]{3,32}$/.test(username)||!password||password.length<10||password.length>128||!Number.isInteger(days)||days<1||days>3650||(emailArg&&!/^\S+@\S+\.\S+$/.test(emailArg))) return reply('Usage: /create username password days [email]\nUsername: 3–32 letters/numbers/_/-; password: 10–128 characters; days: 1–3650; email optional.');
    if(username.toLowerCase()===String(process.env.OWNER_USERNAME).toLowerCase()) return reply('That username is reserved for the owner.');
    if(db.prepare('SELECT id FROM users WHERE lower(username)=?').get(username.toLowerCase())) return reply('That username already exists.');
    const expiresAt=new Date(Date.now()+days*86400000).toISOString();
    const email=emailArg?emailArg.toLowerCase():`${username.toLowerCase()}@accounts.invalid`;
    if(db.prepare('SELECT id FROM users WHERE lower(email)=?').get(email)) return reply('That email address is already in use.');
    try { const hash=await bcrypt.hash(password,12); db.prepare("INSERT INTO users(username,email,password_hash,role,expires_at) VALUES(?,?,?,'user',?)").run(username,email,hash,expiresAt); return reply(`Account created.\nUsername: ${username}\nPassword: ${password}\nAccess: ${days} days\nExpires: ${expiresAt}${emailArg?`\nEmail: ${email}`:''}`); }
    catch(e){return reply(e.code==='SQLITE_CONSTRAINT_UNIQUE'?'Username/email already exists.':`Create failed: ${e.message}`);}
  }
  if(cmd==='/setdays') {
    const [username,daysText]=args; const days=Number(daysText);
    if(!username||!Number.isInteger(days)||days<1||days>3650) return reply('Usage: /setdays username days (1–3650).');
    const target=db.prepare("SELECT id,role FROM users WHERE lower(username)=?").get(username.toLowerCase());
    if(!target||target.role==='owner') return reply('Customer account not found.');
    const expiresAt=new Date(Date.now()+days*86400000).toISOString();
    db.prepare('UPDATE users SET expires_at=? WHERE id=?').run(expiresAt,target.id);
    return reply(`Updated ${username}: access now expires in ${days} days (${expiresAt}).`);
  }
  if(cmd==='/resetpass') {
    const [username,password]=args;
    if(!username||!password||password.length<10||password.length>128) return reply('Usage: /resetpass username newpassword\nPassword must be 10–128 characters with no spaces.');
    const target=db.prepare("SELECT id,role FROM users WHERE lower(username)=?").get(username.toLowerCase());
    if(!target||target.role==='owner') return reply('Customer account not found.');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(password,12),target.id);
    return reply(`Password updated for ${username}.`);
  }
  if(cmd==='/delete') {
    const [username]=args;
    if(!username) return reply('Usage: /delete username');
    const target=db.prepare("SELECT * FROM users WHERE lower(username)=?").get(username.toLowerCase());
    if(!target||target.role==='owner') return reply('Customer account not found or protected.');
    const machines=db.prepare('SELECT * FROM machines WHERE user_id=?').all(target.id);
    if(machines.length&&!target.fly_token) return reply('Cannot safely delete this account: it has recorded Machines but no Fly.io token is saved to clean them up. Reconnect the provider first.');
    const cleanupErrors=[];
    const appNames=new Set();
    for(const m of machines) {
      appNames.add(m.app_name);
      for(const [label,endpoint] of [['machine',`/apps/${m.app_name}/machines/${m.machine_id}?force=true`],...(m.volume_id?[['volume',`/apps/${m.app_name}/volumes/${m.volume_id}`]]:[])]) {
        try { await fly(target,'DELETE',endpoint); } catch(e) { if(!/404|not found|does not exist/i.test(e.message)) cleanupErrors.push(`${m.machine_name} ${label}: ${e.message}`); }
      }
    }
    if(!cleanupErrors.length) for(const appName of appNames) {
      try { await fly(target,'DELETE',`/apps/${appName}?force=true`); } catch(e) { if(!/404|not found|does not exist/i.test(e.message)) cleanupErrors.push(`${appName} app: ${e.message}`); }
    }
    if(cleanupErrors.length) return reply(`Account not deleted because Fly.io cleanup needs attention:\n${cleanupErrors.slice(0,5).join('\n')}`);
    db.prepare('DELETE FROM machines WHERE user_id=?').run(target.id);
    db.prepare('DELETE FROM provider_accounts WHERE user_id=?').run(target.id);
    db.prepare('DELETE FROM cloud_servers WHERE user_id=?').run(target.id);
    db.prepare('DELETE FROM users WHERE id=?').run(target.id);
    return reply(`Deleted account ${username}. Its recorded Fly.io Machines, volumes and apps were also removed.`);
  }
  if(cmd==='/users') {
    const rows=db.prepare("SELECT username,role,expires_at FROM users WHERE role!='owner' ORDER BY id DESC LIMIT 40").all();
    if(!rows.length) return reply('No customer accounts yet.');
    return reply(rows.map(u=>`${u.username} — ${u.role} — ${u.expires_at?`expires ${u.expires_at}`:'no expiry set'}`).join('\n'));
  }
  return reply('Unknown command. Send /help for owner commands.');
}
let expirySweepRunning=false;
async function enforceExpiredAccounts() {
  if(expirySweepRunning) return;
  expirySweepRunning=true;
  try {
    const expiredMachines=db.prepare("SELECT m.*,u.fly_token,u.org_slug FROM machines m JOIN users u ON u.id=m.user_id WHERE m.expires_at IS NOT NULL AND m.expires_at<=? AND (m.state IS NULL OR m.state!='expired')").all(new Date().toISOString());
    for(const m of expiredMachines) {
      if(!m.fly_token) { console.warn(`Expired Machine ${m.machine_id} has no connected Fly.io token; it may continue billing until the owner reconnects.`); continue; }
      try {
        try { await fly(m,'DELETE',`/apps/${m.app_name}/machines/${m.machine_id}?force=true`); } catch(e) { if(!/404|not found|does not exist/i.test(e.message)) throw e; }
        if(m.volume_id) try { await fly(m,'DELETE',`/apps/${m.app_name}/volumes/${m.volume_id}`); } catch(e) { if(!/404|not found|does not exist/i.test(e.message)) throw e; }
        try { await fly(m,'DELETE',`/apps/${m.app_name}?force=true`); } catch(e) { if(!/404|not found|does not exist/i.test(e.message)) throw e; }
        db.prepare("UPDATE machines SET state='expired',private_key_enc=NULL,root_password_enc=NULL WHERE id=?").run(m.id);
        console.log(`Expired VPS ${m.machine_name} deleted with its volume and Fly.io app.`);
      } catch(e) { console.error(`Could not fully delete expired VPS ${m.machine_name}; it will be retried:`,e.message); }
    }
    // Preserve the existing account-expiry safety behaviour for account-level expiry dates.
    const expired=db.prepare("SELECT * FROM users WHERE role IN ('user','suspended') AND expires_at IS NOT NULL AND expires_at<=?").all(new Date().toISOString());
    for(const u of expired) {
      if(!u.fly_token) continue;
      const machines=db.prepare("SELECT * FROM machines WHERE user_id=? AND (state IS NULL OR state!='expired') AND expires_at IS NULL").all(u.id);
      for(const m of machines) {
        try { const live=await fly(u,'GET',`/apps/${m.app_name}/machines/${m.machine_id}`); if(live.state!=='stopped') await fly(u,'POST',`/apps/${m.app_name}/machines/${m.machine_id}/stop`,{}); db.prepare("UPDATE machines SET state='expired' WHERE id=?").run(m.id); }
        catch(e) { console.error(`Could not stop expired user's Machine ${m.machine_id}:`,e.message); }
      }
    }
  } finally { expirySweepRunning=false; }
}
async function startTelegramOwnerBot() {
  const token=String(process.env.BOT_TOKEN||'').trim();
  if(!token){console.warn('Telegram owner bot disabled: set BOT_TOKEN.');return;}
  try { await telegramCall('deleteWebhook',{drop_pending_updates:false}); } catch(e) { console.warn('Telegram webhook cleanup warning:',e.message); }
  let offset=Number(db.prepare("SELECT value FROM app_state WHERE key='telegram_offset'").get()?.value||0);
  console.log('Telegram owner bot polling started.');
  while(true) {
    try {
      const updates=await telegramCall('getUpdates',{offset,timeout:25,allowed_updates:['message']});
      for(const update of updates||[]) {
        if(update.message) { try { await ownerBotCommand(update.message); } catch(e) { console.error('Telegram owner command failed:',e.message); } }
        offset=Math.max(offset,Number(update.update_id)+1);
        db.prepare("INSERT INTO app_state(key,value) VALUES('telegram_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(offset));
      }
    } catch(e) { console.error('Telegram polling error:',e.message); await sleep(5000); }
  }
}
app.use('/api',(err,req,res,next)=>{console.error(err);res.status(500).json({error:'Unexpected server error.'});});
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
const port=Number(process.env.PORT||3000);
bootstrapOwner().then(()=>{
  app.listen(port,'0.0.0.0',()=>{
  console.log(`${process.env.APP_NAME||'M•Toyin Cloud'} running on port ${port}`);
  enforceExpiredAccounts().catch(e=>console.error('Expiry check failed:',e.message));
  setInterval(()=>enforceExpiredAccounts().catch(e=>console.error('Expiry check failed:',e.message)),60000);
  const backupDatabase=async()=>{
    if(dbPath===':memory:') return;
    try {
      const backupDir=path.join(dataDir,'backups');
      fs.mkdirSync(backupDir,{recursive:true,mode:0o700});
      const stamp=new Date().toISOString().replace(/[:.]/g,'-');
      const target=path.join(backupDir,`data-${stamp}.sqlite`);
      await db.backup(target);
      fs.chmodSync(target,0o600);
      const verified=new Database(target,{readonly:true,fileMustExist:true});
      const integrity=verified.pragma('integrity_check',{simple:true});
      verified.close();
      if(integrity!=='ok') throw new Error(`SQLite integrity_check failed: ${integrity}`);
      const backups=fs.readdirSync(backupDir).filter(name=>/^data-.*\.sqlite$/.test(name)).sort().reverse();
      for(const old of backups.slice(14)) fs.rmSync(path.join(backupDir,old),{force:true});
      console.log(`Verified automatic database backup: ${target}`);
    } catch(error) { console.error('Automatic database backup failed:',error.message); }
  };
  setTimeout(backupDatabase,10*60*1000);
  setInterval(backupDatabase,24*60*60*1000);
  startTelegramOwnerBot().catch(e=>console.error('Telegram bot failed to start:',e.message));
});
}).catch(err=>{console.error('Owner bootstrap failed:',err.message);process.exit(1);});
