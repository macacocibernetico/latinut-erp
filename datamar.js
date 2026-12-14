/* Conversor de exportaciones Datamar → formato del ERP.
   - Se queda solo con maní y derivados (por posición arancelaria y descripción).
   - Clasifica tipo, calibre y cosecha a partir de la descripción del BL.
   Funciona en el navegador (window.Datamar) y en Node (module.exports). */
(function (root) {
  'use strict';

  // Posiciones arancelarias (HS6) que son maní o derivados
  const PEANUT_HS = [
    [/^1202/, 'Maní sin tostar (crudo, blanched, con cáscara)'],
    [/^1508/, 'Aceite de maní'],
    [/^2305/, 'Expeller / harina de maní'],
    [/^200811/, 'Maní preparado (tostado, frito, pasta)'],
  ];
  // Fuera de esas posiciones, se incluye solo si la descripción es claramente de maní
  // y no es una mezcla de productos (golosinas, surtidos).
  const PEANUT_WORD = /\b(PEANUTS?|GROUND ?NUTS?|AMENDOI?NS?|MANI)\b/;
  const MIXED = /PACOCA|FAROFA|CANDY|BRITTLE|MOLEQUE|ASSORTED|COOKIES?|CHOCOLATE|ACAI|SORBET/;
  // Calibres habituales: se aceptan también escritos "38 42" o "3842"
  const KNOWN_SIZES = new Set(['24/28','28/32','30/34','30/35','30/36','30/38','32/36','32/38','34/36','34/38','36/42','38/40','38/42','38/50','40/45','40/50','40/55','40/60','45/50','45/55','48/52','50/60','50/70','54/65','54/70','60/70','60/80','70/80','70/100','80/90','80/100']);

  const COLS = {
    id: 'identification_id', desc: 'commodity_detail_bl_description', hs6: 'commodity_hs_hs6_code',
    hs6txt: 'commodity_hs_hs6_english', yyyymm: 'dates_long_haul_yyyymm', origen: 'company_shipper_country_name',
    destino: 'place_and_ports_dest_country', por: 'place_and_ports_por_country', pol: 'place_and_ports_pol_country', exportador: 'company_shipper_shipper_name', importador: 'consignee_name',
    kg: 'measures_wtkg', tn: 'measures_wtmt', fob: 'measures_secex_fob', c20: 'measures_c20', c40: 'measures_c40',
  };

  function isDatamar(headers) {
    const h = headers.map(x => String(x).trim());
    return [COLS.desc, COLS.hs6, COLS.yyyymm, COLS.exportador].every(c => h.includes(c));
  }

  // Números de Datamar: coma decimal, sin separador de miles ("110,22", "36214,3")
  const dnum = v => { if (typeof v === 'number') return v; const n = parseFloat(String(v || '').trim().replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase();

  function isPeanut(hs6, desc) {
    if (PEANUT_HS.some(([re]) => re.test(hs6))) return 'hs';
    if (PEANUT_WORD.test(desc) && !MIXED.test(desc) && !/^0033/.test(hs6)) return 'desc';
    return null;
  }

  function tipo(desc, hs6) {
    const d = desc;
    if (/^1508/.test(hs6) || (/\bOIL\b/.test(d) && !/OIL ?CAKE/.test(d))) return 'OIL';
    if (/FLOUR|HARINA/.test(d)) return 'FLOUR';
    if (/^2305/.test(hs6) || /OIL ?CAKE|EXPELLER|PELLET|\bMEAL\b/.test(d)) return 'OILCAKE';
    if (/PASTE|BUTTER|PASTA DE MANI/.test(d)) return 'PASTE';
    if (/FRIED|FRITO/.test(d)) return 'FRIED';
    if (/ROAST|TOSTAD|TORRAD/.test(d)) return 'ROASTED';
    if (/IN ?SHELL|UNSHELLED|EM CASCA|CON CASCARA/.test(d) || hs6 === '120241') return 'INSHELL';
    if (/BLANCH/.test(d)) return 'BLANCHED';
    if (/^1202/.test(hs6)) return 'RAW';
    return 'OTHER';
  }

  function calibre(desc) {
    const re = /(?:^|[^\d])(\d{2,3})\s*[\/,]\s*(\d{2,3})(?!\d)/g;
    let m;
    while ((m = re.exec(desc))) {
      const a = +m[1], b = +m[2];
      if (a >= 10 && b <= 200 && a < b && b - a <= 80) return m[1] + '/' + m[2];
    }
    const sp = desc.match(/(?:^|\D)(\d{2})\s?(\d{2,3})(?!\d)/g) || [];
    for (const t of sp) { const m2 = t.match(/(\d{2})\s?(\d{2,3})$/); const k = m2[1] + '/' + m2[2]; if (KNOWN_SIZES.has(k)) return k; }
    if (/SPLIT/.test(desc)) return 'SPLIT';
    if (/CHOPPED|DICED|GRANULATED/.test(desc)) return 'CHOPPED';
    if (/SORTEX/.test(desc)) return 'SORTEX';
    return '';
  }

  function cosecha(desc) {
    const m = desc.match(/(?:CROP|COSECHA|SAFRA)\W{0,4}(20\d\d)|(20\d\d)\W{0,3}(?:CROP|COSECHA|SAFRA)/);
    return m ? (m[1] || m[2]) : '';
  }

  // headers: array; rows: arrays. Devuelve {records, excluded, byDesc}
  function convert(headers, rows, opts = {}) {
    const h = headers.map(x => String(x).trim());
    const ix = k => h.indexOf(COLS[k]);
    const I = {}; Object.keys(COLS).forEach(k => I[k] = ix(k));
    const get = (r, k) => I[k] >= 0 ? r[I[k]] : '';
    const records = [], excluded = {}, byDesc = [];
    const seen = new Set();
    for (const r of rows) {
      const id = String(get(r, 'id'));
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      const desc = clean(get(r, 'desc'));
      const hs6 = String(get(r, 'hs6')).trim().padStart(6, '0');
      const kg = dnum(get(r, 'kg'));
      const tn = kg ? kg / 1000 : dnum(get(r, 'tn'));
      const why = isPeanut(hs6, desc);
      if (!why) {
        const key = hs6 + ' ' + String(get(r, 'hs6txt')).split(' - ').slice(1).join(' - ').slice(0, 70);
        const e = excluded[key] = excluded[key] || {n: 0, tn: 0, ej: desc.slice(0, 90)};
        e.n++; e.tn += tn;
        continue;
      }
      const ym = String(get(r, 'yyyymm')).trim();
      const rec = {
        periodo: /^\d{6}$/.test(ym) ? ym.slice(0, 4) + '-' + ym.slice(4) : ym,
        origen: (o => o && o !== 'UNKNOWN' ? o : clean(get(r, 'por')) || clean(get(r, 'pol')) || o)(clean(get(r, 'origen'))),
        destino: clean(get(r, 'destino')),
        exportador: clean(get(r, 'exportador')),
        importador: clean(get(r, 'importador')),
        tipo: tipo(desc, hs6),
        calibre: calibre(desc),
        fuente: opts.fuente || '',
        toneladas: Math.round(tn * 10) / 10,
        fob_usd: Math.round(dnum(get(r, 'fob'))),
        fcl: dnum(get(r, 'c20')) + dnum(get(r, 'c40')),
        cosecha: cosecha(desc),
        _desc: desc,
      };
      records.push(rec);
      if (why === 'desc') byDesc.push(rec);
    }
    return {records, excluded, byDesc};
  }

  const api = {isDatamar, convert, tipo, calibre, cosecha, isPeanut, COLS};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Datamar = api;
})(this);
