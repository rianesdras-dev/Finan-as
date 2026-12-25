/* ════════════════════════════════════════════════════════════════════
   plantoes.js — os plantões e os lugares de plantão, dentro do Financeiro

   Guarda tudo em S.plt = { cfg, ps, locs, bloq }:
     cfg   impostos (% PJ e PF), prazo padrão para receber, km/L e litro
     ps    plantões: dia, local, horas, valor bruto, contrato, quando paga,
           se já caiu, custos (transporte, gastos, burocracia)
     locs  lugares: contato, endereço, valores, vagas, perguntas a fazer
           e o login do sistema do hospital
     bloq  dias bloqueados (sem plantão): { id, de, ate, motivo, t }

   Plantoes.norm(plt)          limpa e corrige tudo o que vem guardado
   Plantoes.calc(p, cfg)       imposto, custos, líquido e R$/h de um plantão
   Plantoes.status(p, hoje)    pago | tent | agendado | vencido | receber
   Plantoes.resumo(ps, cfg, hoje)
                               o que a previsão do Financeiro usa:
                               [{ id, d, loc, b, imp, prev, est, pago, pagoEm, conf, rec }]
                               (sem data para receber: usa o prazo do último
                               plantão no mesmo lugar, ou o prazo padrão; est = estimado)
   Plantoes.findLoc(locs, nome) o lugar de um plantão, pelo nome
   Plantoes.bloqDe(bloq, data) o bloqueio que cobre o dia (ou null)
   Puro: sem DOM e sem relógio (o dia de hoje vem por parâmetro).
   ════════════════════════════════════════════════════════════════════ */
(function (raiz) {
  'use strict';

  const fold = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const pad = n => String(n).padStart(2, '0');
  const ms = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const iso = t => { const d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const okISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(ms(s)) === s;   // 30/02 não vale
  const addD = (s, n) => iso(ms(s) + n * 864e5);
  const diffD = (a, b) => Math.round((ms(a) - ms(b)) / 864e5);
  const cent = v => Math.round((+v || 0) * 100) / 100;
  const novoId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // número em português: "1.500,50", "1500.5", "R$ 1.500"
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    let s = String(v == null ? '' : v).trim().replace(/[R$\s\u00a0]/g, '');
    if (!s) return 0;
    const c = s.indexOf(',') >= 0, d = s.indexOf('.') >= 0;
    if (c && d) s = s.replace(/\./g, '').replace(',', '.');
    else if (c) s = s.replace(',', '.');
    else if (d && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  const pos = v => Math.max(0, num(v));
  const tx = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 2000);
  const lim = (v, a, b, d) => (typeof v === 'number' ? isFinite(v) : /\d/.test(String(v == null ? '' : v))) ? Math.min(b, Math.max(a, num(v))) : d;
  // só endereço de site (http/https); o resto vira vazio
  function url(v) {
    let s = tx(v, 500);
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s) ? 'https://' + s : '';
    return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
  }

  const DEF = { aliqPJ: 10, aliqPF: 0, prazo: 30, kmL: 8, litro: 4.5 };
  const TIPOS = { enf: ['ENF', 'Enfermaria'], psa: ['PSA', 'Pronto-socorro'], rem: ['REM', 'Remoção'], outro: ['', 'Outro'] };
  const TORD = ['enf', 'psa', 'rem', 'outro'];
  // cores que um local pode ter: [nome, fundo, texto]
  const CORES = {
    vermelho: ['Vermelho', '#d0392b', '#ffffff'], laranja: ['Laranja', '#e07a1f', '#1a0d00'], amarelo: ['Amarelo', '#e2b714', '#1a1400'],
    verde: ['Verde', '#23854a', '#ffffff'], petroleo: ['Petróleo', '#0f7c80', '#ffffff'], azul: ['Azul', '#2f6fd6', '#ffffff'],
    anil: ['Anil', '#5b4fcf', '#ffffff'], roxo: ['Roxo', '#8e3aa8', '#ffffff'], rosa: ['Rosa', '#c93a78', '#ffffff'],
    marrom: ['Marrom', '#8a5a3b', '#ffffff'], cinza: ['Cinza', '#66736f', '#ffffff'],
  };
  const CORD = Object.keys(CORES);
  // sem cor escolhida: uma das 9 primeiras, sempre a mesma para o mesmo lugar
  function corAuto(nome) {
    const k = placeKey(nome || '');
    let h = 0;
    for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
    return CORD[Math.abs(h) % 9];
  }
  const LST = [['avaliar', 'A avaliar'], ['contato', 'Em contato'], ['docs', 'Documentação'], ['cadastrado', 'Cadastrado'], ['descartado', 'Descartado']];
  const LSTN = { avaliar: 0, contato: 1, docs: 2, cadastrado: 3, descartado: -1 };
  const CONTRATOS = ['PJ', 'PF', 'Outro'];

  function guessTipo(s) {
    const t = fold(s);
    if (/remoc|ambulanc|samu|transporte/.test(t)) return 'rem';
    if (/enferm|\benf\b|internac/.test(t)) return 'enf';
    if (/\bpsa?\b|pronto|socorro|\bupa\b|emergenc|\bporta\b/.test(t)) return 'psa';
    return 'outro';
  }

  function normCfg(o) {
    o = o && typeof o === 'object' ? o : {};
    const hosp = {};
    if (o.hosp && typeof o.hosp === 'object') Object.keys(o.hosp).slice(0, 200).forEach(k => {
      const f = fold(k).slice(0, 120), v = tx(o.hosp[k], 16);
      if (f && v) hosp[f] = v;
    });
    return {
      aliqPJ: lim(o.aliqPJ, 0, 60, DEF.aliqPJ), aliqPF: lim(o.aliqPF, 0, 60, DEF.aliqPF),
      prazo: Math.round(lim(o.prazo, 0, 180, DEF.prazo)),
      kmL: lim(o.kmL, 0, 60, DEF.kmL), litro: lim(o.litro, 0, 30, DEF.litro), hosp,
    };
  }

  function normPl(o) {
    if (!o || typeof o !== 'object' || !okISO(o.data)) return null;
    const p = {
      id: tx(o.id, 40) || novoId('p'),
      data: o.data,
      local: tx(o.local, 120), empresa: tx(o.empresa, 120),
      horas: Math.min(pos(o.horas), 72), desloc: Math.min(pos(o.desloc), 24), bruto: Math.min(pos(o.bruto), 1e6),
      prev: okISO(o.prev) ? o.prev : '',
      pago: !!o.pago, pagoEm: okISO(o.pagoEm) ? o.pagoEm : '',
      conf: o.conf == null ? true : !!o.conf,
      rec: !!o.rec,
      contrato: CONTRATOS.indexOf(o.contrato) >= 0 ? o.contrato : 'Outro',
      tipo: TORD.indexOf(o.tipo) >= 0 ? o.tipo : guessTipo(o.local),
      transp: ['carro', 'app', 'nenhum'].indexOf(o.transp) >= 0 ? o.transp : 'nenhum',
      km: pos(o.km), tv: pos(o.tv), gastos: pos(o.gastos), buro: pos(o.buro), outros: pos(o.outros),
      notas: tx(o.notas, 600),
      hi: /^([01]\d|2[0-3]):[0-5]\d$/.test(o.hi) ? o.hi : '',
      gi: Array.isArray(o.gi) ? o.gi.slice(0, 12).map(x => ({ d: tx(x && x.d, 60), v: pos(x && x.v) })).filter(x => x.v > 0) : [],
      t: num(o.t) || 0,
    };
    if (p.pago) p.conf = true;
    if (!p.pago) { p.pagoEm = ''; p.rec = false; }
    else if (!p.pagoEm) p.pagoEm = p.prev || p.data;
    if (p.gi.length) p.gastos = cent(p.gi.reduce((s, x) => s + x.v, 0));
    return p;
  }

  function normLoc(o) {
    if (!o || typeof o !== 'object') return null;
    const l = {
      id: tx(o.id, 60) || novoId('l'), nome: tx(o.nome, 120), cidade: tx(o.cidade, 120),
      status: LSTN[o.status] != null ? o.status : 'avaliar',
      vmin: pos(o.vmin), vmax: pos(o.vmax), pag: tx(o.pag, 200), dist: tx(o.dist, 80),
      contato: tx(o.contato, 200), end: tx(o.end, 300), mapa: url(o.mapa),
      sis: url(o.sis), user: tx(o.user, 120), pass: tx(o.pass, 200),
      mov: tx(o.mov), contr: tx(o.contr), exames: tx(o.exames), apoio: tx(o.apoio), facil: tx(o.facil), pront: tx(o.pront), notas: tx(o.notas),
      cor: CORES[o.cor] ? o.cor : '', regra: normRegra(o.regra),
      perg: Array.isArray(o.perg) ? o.perg.slice(0, 40).map(x => ({ t: tx(x && x.t, 300), ok: !!(x && x.ok) })).filter(x => x.t) : [],
      vagas: Array.isArray(o.vagas) ? o.vagas.slice(0, 60).map(x => ({
        setor: tx(x && x.setor, 120), turno: tx(x && x.turno, 60), horario: tx(x && x.horario, 80), horas: Math.min(pos(x && x.horas), 72),
        valor: pos(x && x.valor), vh: pos(x && x.vh), med: tx(x && x.med, 40), obs: tx(x && x.obs, 400),
      })).filter(x => x.setor || x.valor || x.vh) : [],
      t: num(o.t) || 0,
    };
    if (!l.nome) return null;
    if (l.vmin && l.vmax && l.vmin > l.vmax) { const t = l.vmin; l.vmin = l.vmax; l.vmax = t; }
    return l;
  }

  // dias bloqueados: de/ate AAAA-MM-DD (um dia só: ate = de), motivo livre
  function normBloq(o) {
    if (!o || typeof o !== 'object') return null;
    let de = okISO(o.de) ? o.de : okISO(o.data) ? o.data : '';
    if (!de) return null;
    let ate = okISO(o.ate) ? o.ate : de;
    if (ate < de) { const x = de; de = ate; ate = x; }
    if (diffD(ate, de) > 366) ate = addD(de, 366);
    return { id: tx(o.id, 40) || novoId('b'), de, ate, motivo: tx(o.motivo, 200), t: num(o.t) || 0 };
  }
  const bloqDe = (bloq, data) => (bloq || []).find(b => data >= b.de && data <= b.ate) || null;
  const bloqDias = b => diffD(b.ate, b.de) + 1;

  function norm(plt) {
    plt = plt && typeof plt === 'object' ? plt : {};
    const vistos = new Set();
    const unico = x => { if (!x || vistos.has(x.id)) return false; vistos.add(x.id); return true; };
    const ps = (Array.isArray(plt.ps) ? plt.ps : []).slice(0, 3000).map(normPl).filter(unico);
    const locs = (Array.isArray(plt.locs) ? plt.locs : []).slice(0, 500).map(normLoc).filter(unico);
    const bloq = (Array.isArray(plt.bloq) ? plt.bloq : []).slice(0, 500).map(normBloq).filter(unico)
      .sort((a, b) => a.de < b.de ? -1 : a.de > b.de ? 1 : 0);
    return { cfg: normCfg(plt.cfg), ps, locs, bloq };
  }

  function calc(p, c) {
    c = c || DEF;
    const ckm = c.kmL > 0 ? c.litro / c.kmL : 0;
    const transp = p.transp === 'carro' ? p.km * ckm : p.transp === 'app' ? p.tv : 0;
    const aliq = p.contrato === 'PJ' ? c.aliqPJ : p.contrato === 'PF' ? c.aliqPF : 0;
    const imposto = p.bruto * (aliq || 0) / 100;
    const custos = transp + p.gastos + imposto + p.buro + p.outros;
    const liq = p.bruto - custos, hr = p.horas + p.desloc;
    return { transp, imposto, aliq: aliq || 0, custos, liq, rh: p.horas > 0 ? liq / p.horas : 0, rhReal: hr > 0 ? liq / hr : 0 };
  }

  function status(p, hoje) {
    if (p.pago) return 'pago';
    if (!p.conf) return 'tent';
    if (p.data > hoje) return 'agendado';
    if (p.prev && p.prev < hoje) return 'vencido';
    return 'receber';
  }

  // nome curto de um lugar ("PSA - Hospital Fulano (noite)" → "Hospital Fulano")
  const sig = (local, cfg) => {
    const h = (cfg && cfg.hosp) || {}, k = fold(local);
    if (k && Object.prototype.hasOwnProperty.call(h, k)) return String(h[k]);
    return String(local || '').replace(/^\s*(remo[cç][aã]o|psa?|enf(ermaria)?|upa)\s*[-–:]\s*/i, '').replace(/\s*\(.*\)\s*$/, '').trim() || String(local || '');
  };

  // prazo (dias entre o plantão e o pagamento) do último plantão com data em cada lugar
  function prazos(ps) {
    const off = new Map();
    ps.slice().sort((a, b) => a.data.localeCompare(b.data) || a.t - b.t).forEach(p => {
      if (p.prev) off.set(fold(p.local), diffD(p.prev, p.data));
    });
    return off;
  }
  // regra de pagamento do local: N dias depois, dia N do mês seguinte ou último dia do mês seguinte
  function normRegra(r) {
    r = r && typeof r === 'object' ? r : {};
    const t = ['dias', 'dia', 'fim'].indexOf(r.t) >= 0 ? r.t : '';
    const n = Math.round(pos(r.n));
    if (t === 'dias') return { t, n: Math.min(n || 30, 180) };
    if (t === 'dia') return { t, n: Math.min(Math.max(n || 10, 1), 31) };
    return { t, n: 0 };
  }
  function porRegra(r, data) {
    if (!r || !r.t || !okISO(data)) return '';
    if (r.t === 'dias') return addD(data, r.n);
    let y = +data.slice(0, 4), m = +data.slice(5, 7) + 1;
    if (m > 12) { m = 1; y++; }
    const ult = new Date(y, m, 0).getDate(), d = r.t === 'fim' ? ult : Math.min(r.n, ult);
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  const regraTxt = r => !r || !r.t ? '' : r.t === 'dias' ? r.n + ' dias depois do plantão' : r.t === 'dia' ? 'dia ' + r.n + ' do mês seguinte' : 'último dia do mês seguinte';
  // data estimada para receber: a regra do local, senão o prazo aprendido nos plantões de lá, senão o prazo padrão
  function estimador(ps, cfg, locs) {
    const off = prazos(ps), cache = new Map();
    return (local, data) => {
      if (locs && locs.length) {
        if (!cache.has(local)) cache.set(local, findLoc(locs, local));
        const l = cache.get(local);
        if (l && l.regra && l.regra.t) return porRegra(l.regra, data);
      }
      const k = fold(local);
      return addD(data, off.has(k) ? off.get(k) : (cfg || DEF).prazo);
    };
  }
  const prevPadrao = (ps, local, data, cfg, locs) => estimador(ps, cfg, locs)(local, data);

  function resumo(ps, cfg, hoje, locs) {
    cfg = cfg || DEF;
    const est1 = estimador(ps, cfg, locs);
    return ps.map(p => {
      let prev = p.prev, est = false;
      if (!prev && !p.pago) { prev = est1(p.local, p.data); est = true; }
      return { id: p.id, d: p.data, loc: sig(p.local, cfg), b: p.bruto, imp: cent(calc(p, cfg).imposto),
        prev, est, pago: p.pago, pagoEm: p.pagoEm, conf: p.conf, rec: p.rec };
    });
  }

  const CORESTOP = /^(hospital|hosp|municipal|clinica|upa|ama|ps|psa|pronto|socorro|enfermaria|enf|remocao|plantao|base|de|da|do|das|dos|e)$/;
  function coreKey(s) {
    let t = fold(s).replace(/^(enf|psa|ps|rem|remocao|upa)\s*[-–:]\s*/, '');
    t = t.split(/,|\(|–| - /)[0];
    return t.replace(/[.'’]/g, ' ').split(/\s+/).filter(w => w && !CORESTOP.test(w)).join(' ');
  }
  const placeKey = s => coreKey(s) || fold(s);
  function findLoc(locs, nome) {
    const f = fold(nome);
    if (!f) return null;
    const k = placeKey(nome);
    return (locs || []).find(l => fold(l.nome) === f || placeKey(l.nome) === k) || null;
  }

  function phoneOf(s) {
    const m = String(s || '').match(/(\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}/);
    if (!m) return null;
    const d = m[0].replace(/\D/g, '');
    return d.length >= 10 ? { wa: '55' + d, tel: '+55' + d } : { wa: '', tel: d };
  }
  const mapUrl = l => l.mapa || (l.end ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(l.end) : '');

  // o plantão mais recente no mesmo lugar (para preencher um novo)
  function ultimoEm(ps, local) {
    const k = fold(local);
    if (!k) return null;
    return ps.filter(p => fold(p.local) === k).sort((a, b) => b.data.localeCompare(a.data) || b.t - a.t)[0] || null;
  }

  raiz.Plantoes = { DEF, TIPOS, TORD, LST, LSTN, CONTRATOS, CORES, CORD, corAuto, normRegra, porRegra, regraTxt, num, fold, url, addD, diffD,
    guessTipo, normCfg, normPl, normLoc, norm, calc, status, sig, resumo, prevPadrao,
    coreKey, placeKey, findLoc, phoneOf, mapUrl, ultimoEm, novoId, normBloq, bloqDe, bloqDias };
})(typeof globalThis !== 'undefined' ? globalThis : this);
