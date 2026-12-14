/* Latinut ERP — capa de datos: login Google, configuración, Google Sheets e importación.
   La interfaz (gráficos, filtros, tabla) vive en index.html y usa las globales
   PERIODS, ORIS, ... ROWS que se cargan con setData(). */
'use strict';

const BASE_CFG = window.LATINUT_CONFIG || {};
const DOMAIN = (BASE_CFG.allowedDomain || 'latinutsa.com').toLowerCase();
const CFG_KEY = 'latinut.erp.cfg';
const SES_KEY = 'latinut.erp.session';
const SCOPES = 'openid email profile https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

// Columnas canónicas de la hoja "Datos" (en este orden se crea el encabezado)
const FIELDS = [
  {k:'periodo',    l:'Período (mes)',  req:1, syn:['periodo','period','mes','month','fecha','date','yyyymm','ano mes','año mes']},
  {k:'origen',     l:'País origen',    req:1, syn:['origen','origin','pais origen','pais de origen','country of origin','origin country']},
  {k:'destino',    l:'País destino',   req:1, syn:['destino','destination','pais destino','pais de destino','country of destination','destination country']},
  {k:'exportador', l:'Exportador',     req:1, syn:['exportador','exporter','shipper','exportadora']},
  {k:'importador', l:'Importador',     req:0, syn:['importador','importer','consignee','consignatario']},
  {k:'tipo',       l:'Tipo producto',  req:1, syn:['tipo','type','producto','product','tipo producto','tipo de producto']},
  {k:'calibre',    l:'Calibre',        req:0, syn:['calibre','size','caliber','calibre tamano','tamano']},
  {k:'fuente',     l:'Base de datos',  req:0, syn:['fuente','db','source','base','base de datos']},
  {k:'toneladas',  l:'Peso',           req:1, syn:['toneladas','tn','tons','tonnes','ton','weight','peso','peso neto','net weight','kg','kilos','kgs']},
  {k:'fob_usd',    l:'FOB USD',        req:0, syn:['fob_usd','fob usd','fob','valor fob','fob value','value usd','usd','fob us$']},
  {k:'fcl',        l:'FCLs',           req:0, syn:['fcl','fcls','containers','contenedores','contenedor']},
  {k:'cosecha',    l:'Cosecha',        req:0, syn:['cosecha','crop','harvest','crop year','campana']},
];
const HEADER = FIELDS.map(f => f.k);

let SESSION = null;          // {token, exp, email, name}
let SHEET_HEADER = HEADER;   // encabezado real de la hoja
let SHEET_STATE = 'none';    // none | ok | missing-tab | local
let RECORDS_KEYS = new Set();// "periodo|origen" existentes
let tokenClient = null;

// ── utilidades ───────────────────────────────────────────────
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normH = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_\-\.\/()]+/g, ' ').replace(/\s+/g, ' ').trim();
const normCat = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toUpperCase();

function getCfg() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) {}
  return {
    clientId: saved.clientId || BASE_CFG.clientId || '',
    sheetUrl: saved.sheetUrl || BASE_CFG.sheetUrl || '',
    tab: saved.tab || BASE_CFG.sheetTab || 'Datos',
  };
}
function saveCfg(c) { localStorage.setItem(CFG_KEY, JSON.stringify(c)); }
function sheetIdFrom(u) {
  u = String(u || '').trim();
  const m = u.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{25,}$/.test(u) ? u : null;
}

const MONTHS = {ene:1,jan:1,feb:2,mar:3,abr:4,apr:4,may:5,jun:6,jul:7,ago:8,aug:8,sep:9,set:9,oct:10,nov:11,dic:12,dec:12};
function normPeriod(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0');
  if (typeof v === 'number') {
    if (v > 190001 && v < 210013 && v % 100 >= 1 && v % 100 <= 12) return Math.floor(v / 100) + '-' + String(v % 100).padStart(2, '0');
    if (v > 20000 && v < 80000) { // serial de Excel/Sheets
      const d = new Date(Math.round((v - 25569) * 86400000));
      return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    }
    return null;
  }
  const s = String(v).trim().toLowerCase();
  let m;
  const mk = (y, mo) => (mo >= 1 && mo <= 12 && y >= 1990 && y <= 2100) ? y + '-' + String(mo).padStart(2, '0') : null;
  if ((m = s.match(/^(\d{4})[-\/. ](\d{1,2})(?:[-\/. ]\d{1,2})?/))) return mk(+m[1], +m[2]);
  if ((m = s.match(/^(\d{1,2})[-\/. ](\d{1,2})[-\/. ](\d{4})/))) return mk(+m[3], +m[2]);   // dd/mm/aaaa
  if ((m = s.match(/^(\d{1,2})[-\/. ](\d{4})$/))) return mk(+m[2], +m[1]);                  // mm/aaaa
  if ((m = s.match(/^(\d{4})(\d{2})$/))) return mk(+m[1], +m[2]);                            // aaaamm
  if ((m = s.match(/^([a-z]{3})[a-z]*[-\/. ]+(\d{2,4})$/)) && MONTHS[m[1]]) {
    const y = m[2].length === 2 ? 2000 + +m[2] : +m[2]; return mk(y, MONTHS[m[1]]);
  }
  return null;
}
function num(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  let s = String(v).replace(/[^\d.,\-]/g, '');
  if (!s) return 0;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc >= 0) s = (s.split(',').length === 2 && s.split(',')[1].length !== 3) ? s.replace(',', '.') : s.replace(/,/g, '');
  // "25.100" o "1.250.000" → separador de miles (formato argentino)
  else if (ld >= 0 && (s.split('.').length > 2 || /^-?\d{1,3}\.\d{3}$/.test(s))) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
const round1 = v => Math.round(v * 10) / 10;

// Encuentra qué columna del archivo corresponde a cada campo canónico
function autoMap(headers) {
  const nh = headers.map(normH);
  const map = {};
  const used = new Set();
  const pass = test => FIELDS.forEach(f => {
    if (map[f.k] != null) return;
    const i = nh.findIndex((h, j) => !used.has(j) && h && test(h, f));
    if (i >= 0) { map[f.k] = i; used.add(i); }
  });
  pass((h, f) => h === normH(f.k));
  pass((h, f) => f.syn.some(s => h === normH(s)));
  pass((h, f) => f.syn.some(s => normH(s).length > 3 && h.includes(normH(s))));
  return map;
}

// Convierte una fila cruda en un registro normalizado
// opts: {map, fixed, kg, autoFcl}
function toRecord(row, opts) {
  const g = k => {
    const i = opts.map[k];
    if (i != null && i !== '' && i >= 0) { const v = row[i]; if (v !== '' && v != null) return v; }
    return opts.fixed && opts.fixed[k] != null ? opts.fixed[k] : '';
  };
  const r = {
    periodo: normPeriod(g('periodo')),
    origen: normCat(g('origen')),
    destino: normCat(g('destino')),
    exportador: normCat(g('exportador')),
    importador: normCat(g('importador')),
    tipo: normCat(g('tipo')),
    calibre: String(g('calibre') ?? '').trim().toUpperCase(),
    fuente: String(g('fuente') ?? '').trim(),
    toneladas: num(g('toneladas')) / (opts.kg ? 1000 : 1),
    fob_usd: Math.round(num(g('fob_usd'))),
    fcl: num(g('fcl')),
    cosecha: String(g('cosecha') ?? '').trim(),
  };
  r.toneladas = round1(r.toneladas);
  if (!r.fcl && opts.autoFcl && r.toneladas > 0) r.fcl = round1(r.toneladas / (r.tipo === 'OIL' ? 22 : 25));
  r.fcl = round1(r.fcl);
  const errs = [];
  if (!r.periodo) errs.push('período');
  if (!r.origen) errs.push('origen');
  if (!r.destino) errs.push('destino');
  if (!r.exportador) errs.push('exportador');
  if (!r.tipo) errs.push('tipo');
  if (!(r.toneladas > 0)) errs.push('peso');
  r._err = errs.join(', ');
  return r;
}

// Registros → estructura compacta que usa la interfaz
function encode(recs) {
  const cat = k => [...new Set(recs.map(r => r[k]))].sort();
  const D = {
    periods: cat('periodo'), oris: cat('origen'), dsts: cat('destino'), exps: cat('exportador'),
    imps: cat('importador'), types: cat('tipo'), sizes: cat('calibre'), srcs: cat('fuente'), cosechas: cat('cosecha'),
  };
  const ix = a => new Map(a.map((v, i) => [v, i]));
  const P = ix(D.periods), O = ix(D.oris), DS = ix(D.dsts), E = ix(D.exps), I = ix(D.imps), T = ix(D.types), S = ix(D.sizes), F = ix(D.srcs), C = ix(D.cosechas);
  D.rows = recs.map(r => [P.get(r.periodo), O.get(r.origen), DS.get(r.destino), E.get(r.exportador), I.get(r.importador), T.get(r.tipo), S.get(r.calibre), F.get(r.fuente), Math.round(r.toneladas * 10), r.fob_usd, Math.round(r.fcl * 10), C.get(r.cosecha)]);
  return D;
}

function applyValues(values) {
  const header = (values[0] || []).map(String);
  const map = autoMap(header);
  const recs = [];
  let bad = 0;
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!row || !row.some(c => c !== '' && c != null)) continue;
    const r = toRecord(row, {map});
    // al leer la base no se descarta nada salvo filas sin período válido
    if (!r.periodo) { bad++; continue; }
    recs.push(r);
  }
  RECORDS_KEYS = new Set(recs.map(r => r.periodo + '|' + r.origen));
  setData(encode(recs));
  init();
  return {count: recs.length, bad, header, map};
}

// ── Google auth ─────────────────────────────────────────────
function waitForGoogle() {
  return new Promise((res, rej) => {
    let n = 0;
    const t = setInterval(() => {
      if (window.google && google.accounts && google.accounts.oauth2) { clearInterval(t); res(); }
      else if (++n > 100) { clearInterval(t); rej(new Error('No se pudo cargar el login de Google (¿sin conexión o bloqueador?).')); }
    }, 100);
  });
}
function loadSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(SES_KEY) || 'null');
    if (s && s.exp > Date.now() + 60000) return s;
  } catch (e) {}
  return null;
}
function login() {
  const cfg = getCfg();
  return new Promise(async (resolve, reject) => {
    try { await waitForGoogle(); } catch (e) { return reject(e); }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: cfg.clientId,
      scope: SCOPES,
      hd: DOMAIN,
      callback: async resp => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        try {
          const u = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {headers: {Authorization: 'Bearer ' + resp.access_token}}).then(r => r.json());
          const email = String(u.email || '').toLowerCase();
          if (!email.endsWith('@' + DOMAIN) || u.email_verified === false) {
            google.accounts.oauth2.revoke(resp.access_token, () => {});
            return reject(new Error(`La cuenta ${email || '(desconocida)'} no pertenece a @${DOMAIN}. Ingresá con tu cuenta de la empresa.`));
          }
          SESSION = {token: resp.access_token, exp: Date.now() + (resp.expires_in || 3600) * 1000, email, name: u.name || email};
          sessionStorage.setItem(SES_KEY, JSON.stringify(SESSION));
          resolve(SESSION);
        } catch (e) { reject(e); }
      },
      error_callback: err => reject(new Error(err && err.type === 'popup_closed' ? 'Se cerró la ventana de login.' : (err && (err.message || err.type)) || 'Error de login')),
    });
    tokenClient.requestAccessToken({prompt: ''});
  });
}
function logout() {
  if (SESSION && window.google && google.accounts) google.accounts.oauth2.revoke(SESSION.token, () => {});
  SESSION = null;
  sessionStorage.removeItem(SES_KEY);
  showGate('login');
}

async function api(path, opts = {}) {
  if (!SESSION || SESSION.exp < Date.now()) { SESSION = null; showGate('login', 'La sesión expiró. Volvé a ingresar.'); throw new Error('sesión expirada'); }
  const res = await fetch(API + path, {...opts, headers: {Authorization: 'Bearer ' + SESSION.token, 'Content-Type': 'application/json', ...(opts.headers || {})}});
  if (res.status === 401) { SESSION = null; sessionStorage.removeItem(SES_KEY); showGate('login', 'La sesión expiró. Volvé a ingresar.'); throw new Error('401'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error((body.error && body.error.message) || ('HTTP ' + res.status)); e.status = res.status; throw e; }
  return body;
}
const rangeOf = (tab, a1 = '') => encodeURIComponent(`'${tab.replace(/'/g, "''")}'` + (a1 ? '!' + a1 : ''));

// ── Carga desde Google Sheets ────────────────────────────────
async function loadFromSheet() {
  const cfg = getCfg();
  const id = sheetIdFrom(cfg.sheetUrl);
  showGate('loading', 'Leyendo la planilla…');
  try {
    const meta = await api(id + '?fields=properties.title,sheets.properties.title');
    window.SHEET_TITLE = meta.properties.title;
    const tabs = meta.sheets.map(s => s.properties.title);
    if (!tabs.includes(cfg.tab)) {
      // buscar una pestaña cuyo encabezado sea el del ERP, aunque tenga otro nombre
      const heads = await api(id + '/values:batchGet?' + tabs.map(t => 'ranges=' + rangeOf(t, '1:1')).join('&'));
      const found = (heads.valueRanges || []).findIndex(v => {
        const m = autoMap(((v.values || [])[0] || []).map(String));
        return m.periodo != null && m.toneladas != null && m.exportador != null;
      });
      if (found >= 0) { saveCfg({...cfg, tab: tabs[found]}); return loadFromSheet(); }
    }
    if (!tabs.includes(cfg.tab)) {
      SHEET_STATE = 'missing-tab';
      SHEET_HEADER = HEADER;
      applyValues([HEADER]);
      hideGate(); renderUser(); setTab('importar');
      return;
    }
    showGate('loading', 'Descargando datos de “' + meta.properties.title + '”…');
    const res = await api(id + '/values/' + rangeOf(cfg.tab) + '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
    const values = res.values || [];
    SHEET_STATE = 'ok';
    SHEET_HEADER = values.length ? values[0].map(String) : HEADER;
    showGate('loading', 'Procesando ' + Math.max(values.length - 1, 0).toLocaleString('es-AR') + ' filas…');
    await new Promise(r => setTimeout(r, 20));
    const info = applyValues(values.length ? values : [HEADER]);
    hideGate(); renderUser();
    if (!info.count) setTab('importar');
  } catch (e) {
    if (e.message === 'sesión expirada' || e.message === '401') return;
    let msg = e.message;
    if (e.status === 403) msg = 'Tu cuenta no tiene acceso a esta planilla. Pedile al dueño que la comparta con vos (o con todo @' + DOMAIN + ').';
    if (e.status === 404) msg = 'No se encontró la planilla. Revisá el link en la configuración.';
    showGate('config', msg);
  }
}

// ── Modo local (abrir un archivo sin conectarse) ─────────────
async function readFileAsTable(file) {
  const isText = /\.(csv|txt|tsv)$/i.test(file.name);
  const wb = isText
    ? XLSX.read(await file.text(), {type: 'string', raw: true})
    : XLSX.read(await file.arrayBuffer(), {type: 'array', cellDates: false});
  return wb;
}
function sheetRows(wb, name) {
  return XLSX.utils.sheet_to_json(wb.Sheets[name], {header: 1, raw: true, defval: ''});
}
async function openLocal(file) {
  showGate('loading', 'Leyendo ' + file.name + '…');
  try {
    const wb = await readFileAsTable(file);
    const values = sheetRows(wb, wb.SheetNames[0]);
    const info = applyValues(values);
    if (!info.count) throw new Error('No se encontraron filas válidas. El archivo debe tener las columnas: ' + HEADER.join(', '));
    SHEET_STATE = 'local';
    window.SHEET_TITLE = file.name;
    hideGate(); renderUser();
  } catch (e) { showGate('login', e.message); }
}

// ── Pantallas de acceso ──────────────────────────────────────
function gateHTML() {
  const g = document.createElement('div');
  g.className = 'gate'; g.id = 'gate';
  g.innerHTML = `<div class="gate-card">
    <div class="gate-brand">🥜 LATINUT</div><div class="gate-sub">ERP Intelligence</div>
    <div id="gate-body"></div>
    <div class="gate-err" id="gate-err"></div>
  </div>`;
  document.body.appendChild(g);
}
function showGate(mode, err) {
  const cfg = getCfg();
  $('gate').classList.remove('hidden');
  const b = $('gate-body');
  if (mode === 'loading') {
    b.innerHTML = `<div class="gate-center"><div class="spinner"></div><p>${esc(err || 'Cargando…')}</p></div>`;
    err = null;
  } else if (mode === 'config') {
    const needClient = !BASE_CFG.clientId;
    b.innerHTML = `<h2>Configuración</h2>
      <p>Pegá el link de la planilla de Google Sheets con los datos del ERP. Queda guardado en este navegador.</p>
      <label>Link de la planilla</label>
      <input type="text" id="cfg-url" placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(cfg.sheetUrl)}">
      <label>Pestaña con los datos</label>
      <input type="text" id="cfg-tab" value="${esc(cfg.tab)}">
      ${needClient ? `<label>ID de cliente OAuth (Google Cloud)</label>
      <input type="text" id="cfg-client" placeholder="xxxx.apps.googleusercontent.com" value="${esc(cfg.clientId)}">
      <div class="hint">Se carga una sola vez. Para no pedirlo, completalo en config.js.</div>` : ''}
      <button class="gate-btn" id="cfg-save">Guardar y continuar</button>
      ${SESSION ? '<span class="gate-link" id="cfg-cancel">Cancelar</span>' : ''}`;
    $('cfg-save').onclick = () => {
      const url = $('cfg-url').value.trim();
      const clientId = needClient ? $('cfg-client').value.trim() : cfg.clientId;
      if (!sheetIdFrom(url)) return gateErr('El link no parece una planilla de Google Sheets.');
      if (!/\.apps\.googleusercontent\.com$/.test(clientId)) return gateErr('Falta un ID de cliente OAuth válido (termina en .apps.googleusercontent.com).');
      saveCfg({sheetUrl: url, tab: $('cfg-tab').value.trim() || 'Datos', clientId});
      if (SESSION) loadFromSheet(); else showGate('login');
    };
    if ($('cfg-cancel')) $('cfg-cancel').onclick = hideGate;
  } else { // login
    b.innerHTML = `<h2>Ingresar</h2>
      <p>Acceso exclusivo para cuentas <b>@${esc(DOMAIN)}</b>.</p>
      <button class="gate-btn google" id="btn-login">
        <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Ingresar con Google</button>
      <span class="gate-link" id="lnk-cfg">⚙️ Configurar planilla</span>
      <span class="gate-link" id="lnk-local">Abrir un archivo local (sin conexión)</span>
      <input type="file" id="local-file" accept=".csv,.xlsx,.xls" style="display:none">`;
    $('btn-login').onclick = async () => {
      const c = getCfg();
      if (!c.clientId || !sheetIdFrom(c.sheetUrl)) return showGate('config', 'Primero configurá la planilla.');
      $('btn-login').disabled = true;
      try { await login(); await loadFromSheet(); }
      catch (e) { showGate('login', e.message); }
    };
    $('lnk-cfg').onclick = () => showGate('config');
    $('lnk-local').onclick = () => $('local-file').click();
    $('local-file').onchange = e => e.target.files[0] && openLocal(e.target.files[0]);
  }
  const ge = $('gate-err');
  ge.textContent = err || '';
  ge.classList.toggle('show', !!err);
}
function gateErr(m) { const ge = $('gate-err'); ge.textContent = m; ge.classList.add('show'); }
function hideGate() { $('gate').classList.add('hidden'); }

function renderUser() {
  const box = $('user-box');
  const who = SHEET_STATE === 'local' ? '📄 ' + (window.SHEET_TITLE || 'archivo local') : (SESSION ? SESSION.email : '');
  box.innerHTML = `<span class="user-email" title="${esc(who)}">${esc(who)}</span>
    ${SHEET_STATE !== 'local' ? '<button class="icon-btn" title="Copiar link para compañeros (con la planilla ya configurada)" id="ub-share">🔗</button><button class="icon-btn" title="Recargar datos" id="ub-reload">🔄</button><button class="icon-btn" title="Configuración" id="ub-cfg">⚙️</button>' : ''}
    <button class="icon-btn" title="Salir" id="ub-out">⏏</button>`;
  if ($('ub-reload')) $('ub-reload').onclick = loadFromSheet;
  if ($('ub-share')) $('ub-share').onclick = async () => {
    const c = getCfg();
    const link = location.origin + location.pathname + '?s=' + sheetIdFrom(c.sheetUrl) + '&t=' + encodeURIComponent(c.tab);
    try { await navigator.clipboard.writeText(link); $('ub-share').textContent = '✓'; setTimeout(() => $('ub-share') && ($('ub-share').textContent = '🔗'), 1500); }
    catch (e) { prompt('Copiá este link:', link); }
  };
  if ($('ub-cfg')) $('ub-cfg').onclick = () => showGate('config');
  $('ub-out').onclick = () => { SHEET_STATE = 'none'; logout(); };
}

// ── Pestaña Importar ─────────────────────────────────────────
const IMP = {wb: null, sheet: null, values: null, headers: [], map: {}, fixed: {}, kg: false, autoFcl: true, recs: null, allowDup: false, msg: null};

function renderImport() {
  const el = $('tab-importar');
  const cfg = getCfg();
  const lastP = PERIODS.length ? PERIODS[PERIODS.length - 1] : '—';
  const local = SHEET_STATE === 'local';
  const sheetLink = local ? esc(window.SHEET_TITLE) : `<a href="${esc(cfg.sheetUrl)}" target="_blank" rel="noopener">${esc(window.SHEET_TITLE || 'planilla')}</a> · pestaña “${esc(cfg.tab)}”`;
  let html = `<div class="imp-card">
    <div class="imp-title">📚 Base de datos conectada</div>
    <div class="imp-sub">${sheetLink}</div>
    <div class="imp-stats">
      <div><div class="imp-stat-val">${ROWS.length.toLocaleString('es-AR')}</div><div class="imp-stat-lbl">Registros</div></div>
      <div><div class="imp-stat-val">${PERIODS[0] || '—'}</div><div class="imp-stat-lbl">Desde</div></div>
      <div><div class="imp-stat-val">${lastP}</div><div class="imp-stat-lbl">Último mes</div></div>
      <div><div class="imp-stat-val">${ORIS.join(' · ') || '—'}</div><div class="imp-stat-lbl">Orígenes</div></div>
    </div>
    ${SHEET_STATE === 'missing-tab' ? `<div class="warn-box">La planilla no tiene la pestaña “${esc(cfg.tab)}”. Creala con el encabezado correcto para empezar a cargar datos.<br><br><button class="imp-btn gold" id="imp-init">Crear pestaña “${esc(cfg.tab)}”</button></div>` : ''}
    ${local ? `<div class="warn-box">Estás viendo un archivo local. Para importar a la planilla, ingresá con Google.</div>` : ''}
  </div>`;

  if (!local && SHEET_STATE === 'ok') {
    html += `<div class="imp-card">
      <div class="imp-title">⬆️ Agregar datos nuevos</div>
      <div class="imp-sub">Subí el Excel o CSV del mes. Se detectan las columnas automáticamente; revisá la asignación y la vista previa antes de confirmar.
        <a href="#" id="imp-tpl">Descargar plantilla</a></div>
      <div class="imp-row">
        <input type="file" id="imp-file" accept=".xlsx,.xls,.csv">
        ${IMP.wb && IMP.wb.SheetNames.length > 1 ? `<label style="font-size:12px">Hoja: <select id="imp-sheet" style="width:auto">${IMP.wb.SheetNames.map(n => `<option ${n === IMP.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div id="imp-map"></div>
    </div>
    <div id="imp-preview"></div>`;
  }
  el.innerHTML = html;

  if ($('imp-init')) $('imp-init').onclick = initTab;
  if ($('imp-tpl')) $('imp-tpl').onclick = e => { e.preventDefault(); downloadTemplate(); };
  if ($('imp-file')) $('imp-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    IMP.wb = await readFileAsTable(f); IMP.fileName = f.name; IMP.msg = null;
    pickSheet(IMP.wb.SheetNames[0]);
  };
  if ($('imp-sheet')) $('imp-sheet').onchange = e => pickSheet(e.target.value);
  if (IMP.values) { renderMapping(); renderPreview(); }
  else if (IMP.msg) $('imp-preview') && ($('imp-preview').innerHTML = IMP.msg);
}

function pickSheet(name) {
  IMP.sheet = name;
  // primera fila no vacía = encabezado
  const all = sheetRows(IMP.wb, name);
  let h = all.findIndex(r => r.filter(c => c !== '').length >= 3);
  if (h < 0) h = 0;
  IMP.headers = (all[h] || []).map(c => String(c).trim());
  IMP.values = all.slice(h + 1).filter(r => r.some(c => c !== '' && c != null));
  IMP.fixed = {};
  IMP.datamar = null;
  if (window.Datamar && Datamar.isDatamar(IMP.headers)) {
    // Export de Datamar: filtrar maní y derivados y pasar al formato del ERP
    const res = Datamar.convert(IMP.headers, IMP.values);
    IMP.datamar = res;
    IMP.headers = HEADER.slice();
    IMP.values = res.records.map(r => HEADER.map(k => r[k]));
    IMP.fixed = {fuente: '2025-26'};
  }
  IMP.map = autoMap(IMP.headers);
  IMP.kg = !IMP.datamar && IMP.map.toneladas != null && /\bkg|kilo/.test(normH(IMP.headers[IMP.map.toneladas]));
  IMP.allowDup = false;
  renderImport();
}

function renderMapping() {
  const opts = sel => `<option value="">— no está en el archivo —</option>` + IMP.headers.map((h, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${esc(h || '(columna ' + (i + 1) + ')')}</option>`).join('');
  $('imp-map').innerHTML = `<div style="margin-top:14px"><table class="map-table">
    <thead><tr><th>Campo del ERP</th><th>Columna del archivo</th><th>Valor fijo (si no hay columna)</th><th>Ejemplo</th></tr></thead>
    <tbody>${FIELDS.map(f => {
      const i = IMP.map[f.k];
      const ex = i != null && IMP.values[0] ? IMP.values[0][i] : '';
      return `<tr><td>${f.l} ${f.req ? '<span class="req">*</span>' : ''}</td>
        <td><select data-map="${f.k}">${opts(i)}</select></td>
        <td><input type="text" data-fixed="${f.k}" value="${esc(IMP.fixed[f.k] || '')}" ${i != null ? 'disabled placeholder="—"' : 'placeholder="ej: ' + (f.k === 'origen' ? 'ARGENTINA' : f.k === 'fuente' ? '2025-26' : f.k === 'periodo' ? '2026-10' : '') + '"'}></td>
        <td style="color:var(--gray2)">${esc(ex)}</td></tr>`;
    }).join('')}</tbody></table>
    <div class="imp-row" style="margin-top:12px;font-size:12px">
      <label><input type="checkbox" id="imp-kg" ${IMP.kg ? 'checked' : ''}> El peso viene en <b>kilos</b> (convertir a toneladas)</label>
      <label style="margin-left:18px"><input type="checkbox" id="imp-fcl" ${IMP.autoFcl ? 'checked' : ''}> Si falta FCL, calcularlo (Tn ÷ 25; aceite ÷ 22)</label>
    </div></div>`;
  document.querySelectorAll('[data-map]').forEach(s => s.onchange = () => {
    const v = s.value; if (v === '') delete IMP.map[s.dataset.map]; else IMP.map[s.dataset.map] = +v;
    renderMapping(); renderPreview();
  });
  document.querySelectorAll('[data-fixed]').forEach(s => s.onchange = () => { IMP.fixed[s.dataset.fixed] = s.value; renderPreview(); });
  $('imp-kg').onchange = e => { IMP.kg = e.target.checked; renderPreview(); };
  $('imp-fcl').onchange = e => { IMP.autoFcl = e.target.checked; renderPreview(); };
}

function renderPreview() {
  const recs = IMP.values.map(r => toRecord(r, {map: IMP.map, fixed: IMP.fixed, kg: IMP.kg, autoFcl: IMP.autoFcl}));
  const ok = recs.filter(r => !r._err), bad = recs.filter(r => r._err);
  IMP.recs = ok;
  // resumen por período y origen
  const sum = {};
  ok.forEach(r => { const k = r.periodo + '|' + r.origen; sum[k] = sum[k] || {n: 0, tn: 0, dup: RECORDS_KEYS.has(k)}; sum[k].n++; sum[k].tn += r.toneladas; });
  const dups = Object.keys(sum).filter(k => sum[k].dup);
  const newVals = (k, arr) => [...new Set(ok.map(r => r[k]).filter(v => v && !arr.includes(v)))];
  const nT = newVals('tipo', TYPES), nD = newVals('destino', DSTS), nO = newVals('origen', ORIS), nE = newVals('exportador', EXPS);
  const missingReq = FIELDS.filter(f => f.req && IMP.map[f.k] == null && !IMP.fixed[f.k]).map(f => f.l);
  const totTn = ok.reduce((a, r) => a + r.toneladas, 0);

  let h = `<div class="imp-card"><div class="imp-title">👀 Vista previa</div>
    <div class="imp-stats" style="margin-bottom:12px">
      <div><div class="imp-stat-val">${ok.length.toLocaleString('es-AR')}</div><div class="imp-stat-lbl">Filas válidas</div></div>
      <div><div class="imp-stat-val" style="color:${bad.length ? 'var(--red)' : 'var(--teal)'}">${bad.length.toLocaleString('es-AR')}</div><div class="imp-stat-lbl">Con errores (se omiten)</div></div>
      <div><div class="imp-stat-val">${round1(totTn).toLocaleString('es-AR')}</div><div class="imp-stat-lbl">Toneladas</div></div>
    </div>`;
  if (IMP.datamar) {
    const dm = IMP.datamar;
    const ex = Object.entries(dm.excluded).sort((a, b) => b[1].tn - a[1].tn);
    const exN = ex.reduce((a, [, v]) => a + v.n, 0), exTn = ex.reduce((a, [, v]) => a + v.tn, 0);
    h += `<div class="ok-box">📦 <b>Formato Datamar detectado.</b> Se tomaron <b>${dm.records.length.toLocaleString('es-AR')}</b> filas de maní y derivados y se descartaron <b>${exN.toLocaleString('es-AR')}</b> filas de otros productos (${round1(exTn).toLocaleString('es-AR')} tn). Tipo, calibre y cosecha se sacan de la descripción del BL.</div>
    <details style="margin-top:8px;font-size:12px"><summary style="cursor:pointer;color:var(--teal2)">Ver productos descartados</summary>
    <table class="map-table" style="margin-top:6px"><thead><tr><th>Posición</th><th>Filas</th><th>Tn</th><th>Ejemplo</th></tr></thead><tbody>
    ${ex.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${round1(v.tn).toLocaleString('es-AR')}</td><td style="color:var(--gray)">${esc(v.ej)}</td></tr>`).join('')}
    </tbody></table></details>
    ${dm.byDesc.length ? `<div class="warn-box">Incluidas por la descripción, aunque la posición arancelaria no es de maní (revisalas): <br>${dm.byDesc.map(r => `• ${esc(r._desc.slice(0, 110))} (${r.toneladas} tn)`).join('<br>')}</div>` : ''}`;
  }
  if (missingReq.length) h += `<div class="err-box">Faltan campos obligatorios: <b>${missingReq.join(', ')}</b>. Elegí la columna o escribí un valor fijo.</div>`;
  h += `<table class="map-table" style="max-width:560px"><thead><tr><th>Período</th><th>Origen</th><th>Filas</th><th>Tn</th><th></th></tr></thead><tbody>
    ${Object.keys(sum).sort().map(k => { const [p, o] = k.split('|'); const s = sum[k]; return `<tr><td>${p}</td><td>${esc(o)}</td><td>${s.n}</td><td>${round1(s.tn).toLocaleString('es-AR')}</td><td>${s.dup ? '<span style="color:var(--gold);font-weight:700">⚠ ya existe</span>' : '<span style="color:var(--grn)">nuevo</span>'}</td></tr>`; }).join('')}
    </tbody></table>`;
  if (dups.length) h += `<div class="warn-box"><b>Atención:</b> ${dups.length} combinación(es) período/origen ya tienen datos en la planilla (${dups.map(esc).join(', ').replace(/\|/g, ' ')}). Si subís igual, se van a <b>duplicar</b>. Si querés reemplazarlas, borrá primero esas filas en la planilla.
    <br><label style="display:block;margin-top:6px"><input type="checkbox" id="imp-dup" ${IMP.allowDup ? 'checked' : ''}> Entiendo, agregar igual</label></div>`;
  const nv = [];
  if (nO.length) nv.push(`<b>Orígenes:</b> ${nO.map(esc).join(', ')}`);
  if (nT.length) nv.push(`<b>Tipos:</b> ${nT.map(esc).join(', ')}`);
  if (nD.length) nv.push(`<b>Destinos:</b> ${nD.map(esc).join(', ')}`);
  if (nE.length) nv.push(`<b>Exportadores nuevos:</b> ${nE.length} (${nE.slice(0, 8).map(esc).join(', ')}${nE.length > 8 ? '…' : ''})`);
  if (nv.length && ROWS.length) h += `<div class="warn-box">Valores que no existían antes — revisá que no sean errores de tipeo (p. ej. “ESTADOS UNIDOS” vs “UNITED STATES”):<br>${nv.join('<br>')}</div>`;

  const show = recs.slice(0, 200);
  h += `<div class="prev-wrap" style="margin-top:12px"><table class="prev-table"><thead><tr>${HEADER.map(k => `<th>${k}</th>`).join('')}<th>error</th></tr></thead><tbody>
    ${show.map(r => `<tr class="${r._err ? 'bad' : ''}">${HEADER.map(k => `<td>${esc(r[k])}</td>`).join('')}<td>${r._err ? 'falta ' + esc(r._err) : ''}</td></tr>`).join('')}
    </tbody></table></div>
    ${recs.length > 200 ? `<div class="imp-sub" style="margin-top:6px">Mostrando 200 de ${recs.length} filas.</div>` : ''}
    <div class="imp-row" style="margin-top:14px">
      <button class="imp-btn gold" id="imp-go" ${!ok.length || missingReq.length || (dups.length && !IMP.allowDup) ? 'disabled' : ''}>Subir ${ok.length.toLocaleString('es-AR')} filas a la planilla</button>
      <button class="imp-btn ghost" id="imp-cancel">Cancelar</button>
    </div>
    <div class="progress" id="imp-prog" style="display:none"><div></div></div>
    <div id="imp-result"></div></div>`;
  $('imp-preview').innerHTML = h;
  if ($('imp-dup')) $('imp-dup').onchange = e => { IMP.allowDup = e.target.checked; renderPreview(); };
  $('imp-cancel').onclick = () => { Object.assign(IMP, {wb: null, values: null, recs: null, msg: null}); renderImport(); };
  $('imp-go').onclick = uploadRecords;
}

async function uploadRecords() {
  const cfg = getCfg();
  const id = sheetIdFrom(cfg.sheetUrl);
  const recs = IMP.recs;
  // filas en el orden del encabezado real de la hoja
  const hmap = autoMap(SHEET_HEADER);
  const width = SHEET_HEADER.length;
  const rows = recs.map(r => {
    const a = new Array(width).fill('');
    FIELDS.forEach(f => { if (hmap[f.k] != null) a[hmap[f.k]] = r[f.k]; });
    return a;
  });
  $('imp-go').disabled = true; $('imp-cancel').disabled = true;
  const prog = $('imp-prog'); prog.style.display = 'block';
  const CH = 5000;
  try {
    for (let i = 0; i < rows.length; i += CH) {
      await api(id + '/values/' + rangeOf(cfg.tab, 'A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', {method: 'POST', body: JSON.stringify({values: rows.slice(i, i + CH)})});
      prog.firstElementChild.style.width = Math.min(100, (i + CH) / rows.length * 100) + '%';
    }
    const periods = [...new Set(recs.map(r => r.periodo))].sort();
    Object.assign(IMP, {wb: null, values: null, recs: null, allowDup: false,
      msg: `<div class="imp-card"><div class="ok-box">✅ Se agregaron ${rows.length.toLocaleString('es-AR')} filas (${periods.join(', ')}) a la planilla.</div></div>`});
    await loadFromSheet();
    setTab('importar');
  } catch (e) {
    $('imp-result').innerHTML = `<div class="err-box">Error al subir: ${esc(e.message)}. Revisá la planilla: puede que se hayan subido algunas filas antes del error.</div>`;
    $('imp-cancel').disabled = false;
  }
}

async function initTab() {
  const cfg = getCfg();
  const id = sheetIdFrom(cfg.sheetUrl);
  try {
    await api(id + ':batchUpdate', {method: 'POST', body: JSON.stringify({requests: [{addSheet: {properties: {title: cfg.tab, gridProperties: {frozenRowCount: 1}}}}]})});
    await api(id + '/values/' + rangeOf(cfg.tab, 'A1') + '?valueInputOption=RAW', {method: 'PUT', body: JSON.stringify({values: [HEADER]})});
    await loadFromSheet();
    setTab('importar');
  } catch (e) { alert('No se pudo crear la pestaña: ' + e.message); }
}

function downloadTemplate() {
  const ex = ['2026-10', 'ARGENTINA', 'NETHERLANDS', 'EXPORTADOR SA', 'IMPORTER BV', 'BLANCHED', '38/42', '2025-26', 25.0, 52000, 1, '2026'];
  const csv = '﻿' + HEADER.join(',') + '\n' + ex.join(',') + '\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = 'plantilla_latinut_erp.csv';
  document.body.appendChild(a); a.click(); a.remove();
}

// ── Arranque ─────────────────────────────────────────────────
(function boot() {
  gateHTML();
  // Link para compartir: ?s=<id o link de la planilla>&t=<pestaña> deja la config guardada
  const q = new URLSearchParams(location.search);
  if (q.get('s') && sheetIdFrom(q.get('s'))) {
    const cur = getCfg();
    saveCfg({...cur, sheetUrl: 'https://docs.google.com/spreadsheets/d/' + sheetIdFrom(q.get('s')) + '/edit', tab: q.get('t') || cur.tab});
    history.replaceState(null, '', location.pathname);
  }
  const cfg = getCfg();
  SESSION = loadSession();
  if (!cfg.clientId || !sheetIdFrom(cfg.sheetUrl)) return showGate('config');
  if (SESSION) return loadFromSheet();
  showGate('login');
})();
