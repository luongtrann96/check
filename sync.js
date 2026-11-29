// sync.js — Đồng bộ dữ liệu Checklist lên GitHub (dùng kèm index.html)
// Mỗi ngày = 1 tệp <thư mục>/YYYY-MM-DD.json trong repo dữ liệu. Token chỉ lưu trong trình duyệt.

// ===================== ĐỒNG BỘ GITHUB =====================
// Mỗi ngày = 1 tệp <thư mục>/YYYY-MM-DD.json trong repo. Bản mới hơn (theo thời điểm sửa) sẽ được dùng.
let gh = Object.assign({ owner:'luongtrann96', repo:'', branch:'main', dir:'checklist', token:'', on:false }, lsGet(GKEY) || {});
const ghReady = () => !!(gh.on && gh.owner && gh.repo && gh.token);
const shaOf = {};
let pushTimer = null, pushing = false, again = false, dirty = false, lastPull = 0, retryTimer = null;

const enc = p => p.split('/').map(encodeURIComponent).join('/');
function ghPath(iso){ const d = (gh.dir || '').trim().replace(/^\/+|\/+$/g, ''); return (d ? d + '/' : '') + iso + '.json'; }
function ghApi(cfg, p){ return 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner.trim()) + '/' + encodeURIComponent(cfg.repo.trim()) + p; }
function ghHeaders(cfg){ return { 'Authorization': 'Bearer ' + cfg.token.trim(), 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
const b64enc = s => { const b = new TextEncoder().encode(s); let x = ''; for (let i = 0; i < b.length; i++) x += String.fromCharCode(b[i]); return btoa(x); };
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob((s || '').replace(/\s/g, '')), c => c.charCodeAt(0)));
function httpErr(st){
  const e = new Error(st === 401 ? 'Token sai hoặc đã hết hạn' : st === 403 ? 'Token thiếu quyền ghi (cần Contents: Read and write)' :
    st === 404 ? 'Không tìm thấy repo hoặc nhánh' : (st === 409 || st === 422) ? 'Xung đột phiên bản' : 'GitHub báo lỗi ' + st);
  e.status = st; return e;
}
async function ghGet(iso){
  const r = await fetch(ghApi(gh, '/contents/' + enc(ghPath(iso)) + '?ref=' + encodeURIComponent(gh.branch || 'main')), { headers: ghHeaders(gh), cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw httpErr(r.status);
  const j = await r.json();
  let data = {}; try { data = JSON.parse(b64dec(j.content)); } catch(e) {}
  return { sha: j.sha, data };
}
async function ghPut(iso, obj, sha, keepalive){
  const body = { message: 'Checklist ' + iso, content: b64enc(JSON.stringify(obj, null, 1)), branch: gh.branch || 'main' };
  if (sha) body.sha = sha;
  const r = await fetch(ghApi(gh, '/contents/' + enc(ghPath(iso))), { method: 'PUT', keepalive: !!keepalive,
    headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(gh)), body: JSON.stringify(body) });
  if (!r.ok) throw httpErr(r.status);
  const j = await r.json(); return j.content && j.content.sha;
}

function schedulePush(){
  if (!ghReady()) { setSync('local'); return; }
  dirty = true; setSync('pending');
  clearTimeout(pushTimer); pushTimer = setTimeout(() => pushNow(), 1500);
}
async function pushNow(keepalive){
  clearTimeout(pushTimer);
  if (!ghReady() || !dirty) return;
  if (pushing) { again = true; return; }
  pushing = true; dirty = false; setSync('saving');
  const iso = state.d, snap = JSON.parse(JSON.stringify(state));
  try {
    try { shaOf[iso] = await ghPut(iso, snap, shaOf[iso], keepalive); }
    catch(e) {
      if (e.status === 409 || e.status === 422) { const r = await ghGet(iso); shaOf[iso] = await ghPut(iso, snap, r && r.sha, keepalive); }
      else throw e;
    }
    setSync(dirty ? 'pending' : 'ok');
  } catch(e) {
    dirty = true; setSync('err', e.message === 'Failed to fetch' ? 'Mất kết nối mạng' : e.message);
    clearTimeout(retryTimer); retryTimer = setTimeout(() => pushNow(), 20000);   // tự thử lại
  }
  pushing = false;
  if (again) { again = false; pushNow(); }
}
async function pullNow(force){
  if (!ghReady() || pushing || dirty) return;
  if (!force && Date.now() - lastPull < 8000) return;
  lastPull = Date.now();
  const iso = state.d;
  setSync('loading');
  try {
    const r = await ghGet(iso);
    if (iso !== state.d || dirty) { setSync(dirty ? 'pending' : 'ok'); return; }
    if (r) {
      shaOf[iso] = r.sha;
      const remote = norm(r.data, iso);
      if (remote.u > state.u) { state = remote; saveLocal(); rebuild(); }        // máy khác vừa sửa → lấy về
      else if (state.u > remote.u) { dirty = true; pushing = false; return pushNow(); } // máy này mới hơn → đẩy lên
    } else if (state.u > 0) { dirty = true; return pushNow(); }                    // chưa có tệp ngày này → tạo
    setSync('ok');
  } catch(e) { setSync('err', e.message === 'Failed to fetch' ? 'Mất kết nối mạng' : e.message); }
}

function setSync(kind, msg){
  const s = document.getElementById('syncStat'), dot = document.getElementById('ghDot');
  const map = {
    local:   ['💾 Chỉ lưu trên máy này — chưa bật đồng bộ GitHub', '#5b6b7b', '#9aa5b1'],
    pending: ['● Có thay đổi, sắp lưu lên GitHub…', '#b26a00', '#f39c12'],
    saving:  ['⟳ Đang lưu lên GitHub…', '#0f5aa6', '#1468c2'],
    loading: ['⟳ Đang tải dữ liệu từ GitHub…', '#0f5aa6', '#1468c2'],
    ok:      ['✓ Đã đồng bộ GitHub lúc ' + hms(new Date()), '#1e8e3e', '#1e8e3e'],
    err:     ['⚠ Lỗi đồng bộ: ' + (msg || '') + ' — dữ liệu vẫn lưu tạm trên máy', '#c62828', '#c62828'],
  }[kind];
  s.textContent = map[0]; s.style.color = map[1]; dot.style.background = map[2];
  s.title = kind === 'local' ? '' : 'Tệp: ' + gh.owner + '/' + gh.repo + '/' + ghPath(state.d);
}

// Tự lưu khi rời trang / tải lại; tự lấy bản mới khi quay lại trang
document.addEventListener('visibilitychange', () => { if (document.hidden) pushNow(true); else pullNow(); });
window.addEventListener('pagehide', () => pushNow(true));
window.addEventListener('focus', () => pullNow());
setInterval(() => pullNow(), 60000);

// ----- Hộp cài đặt -----
function openGh(){
  $('gOwner').value = gh.owner; $('gRepo').value = gh.repo; $('gBranch').value = gh.branch;
  $('gDir').value = gh.dir; $('gToken').value = gh.token; $('gMsg').innerHTML = '';
  $('ghModal').classList.remove('hidden');
}
function gMsg(html, color){ $('gMsg').innerHTML = html; $('gMsg').style.color = color; }
async function testGh(){
  const cfg = { owner: $('gOwner').value.trim(), repo: $('gRepo').value.trim(), branch: $('gBranch').value.trim() || 'main',
                dir: $('gDir').value.trim(), token: $('gToken').value.trim() };
  if (!cfg.owner || !cfg.repo || !cfg.token) { gMsg('Cần điền tài khoản, repo và token.', 'var(--danger)'); return; }
  gMsg('Đang kiểm tra…', 'var(--blue-700)');
  try {
    const r = await fetch(ghApi(cfg, ''), { headers: ghHeaders(cfg), cache: 'no-store' });
    if (!r.ok) throw httpErr(r.status);
    const j = await r.json();
    if (j.permissions && j.permissions.push === false) throw httpErr(403);
    gh = Object.assign(cfg, { on: true }); lsSet(GKEY, gh);
    credSave();
    let html = '✓ Kết nối thành công. Đã bật đồng bộ.';
    if (j.private === false) html += '<br><b style="color:var(--danger)">⚠ Repo này đang CÔNG KHAI: ai cũng đọc được ghi chú. Nên dùng repo riêng tư (Private).</b>';
    gMsg(html, 'var(--ok)');
    lastPull = 0; await pullNow(true);
  } catch(e) { gMsg('✗ ' + (e.message === 'Failed to fetch' ? 'Mất kết nối mạng' : e.message), 'var(--danger)'); }
}
$('btnGh').onclick = openGh;
$('ghX').onclick = () => $('ghModal').classList.add('hidden');
$('ghModal').onclick = e => { if (e.target.id === 'ghModal') $('ghModal').classList.add('hidden'); };
$('gTest').onclick = testGh;
$('gOff').onclick = () => { gh.on = false; lsSet(GKEY, gh); setSync('local'); gMsg('Đã tắt đồng bộ. Dữ liệu chỉ lưu trên máy này.', 'var(--muted)'); };


// ----- Lưu / tự lấy token từ trình quản lý mật khẩu của Chrome/Edge -----
// Chrome đồng bộ mật khẩu theo tài khoản Google → máy khác đăng nhập cùng tài khoản sẽ tự có token.
const CRED_PREFIX = 'checklist-github:';
async function credSave(){
  try {
    if (!window.PasswordCredential || !navigator.credentials) return;
    await navigator.credentials.store(new PasswordCredential({
      id: CRED_PREFIX + gh.owner + '/' + gh.repo + '@' + (gh.branch || 'main') + ':' + (gh.dir || ''),
      password: gh.token, name: 'Checklist · đồng bộ GitHub' }));
  } catch(e) {}
}
async function credLoad(){
  try {
    if (ghReady() || !window.PasswordCredential || !navigator.credentials) return false;
    const c = await navigator.credentials.get({ password: true, mediation: 'optional' });
    if (!c || !c.password || !String(c.id).startsWith(CRED_PREFIX)) return false;
    const m = String(c.id).slice(CRED_PREFIX.length).match(/^([^/]+)\/([^@]+)@([^:]*):(.*)$/);
    if (!m) return false;
    gh = { owner: m[1], repo: m[2], branch: m[3] || 'main', dir: m[4], token: c.password, on: true };
    lsSet(GKEY, gh);
    flash('Đã tự lấy token GitHub đã lưu trong trình duyệt.', 'var(--ok)');
    return true;
  } catch(e) { return false; }
}

// Khởi động: có sẵn cấu hình → đồng bộ; chưa có → thử lấy token đã lưu trong Chrome/Edge
(async () => {
  if (!ghReady()) await credLoad();
  setSync(ghReady() ? 'ok' : 'local');
  if (ghReady()) pullNow(true);
})();
