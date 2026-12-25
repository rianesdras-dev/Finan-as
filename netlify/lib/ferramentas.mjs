// O que o conector do Claude faz com o estado do app. Funções puras: recebem o estado (objeto)
// e devolvem texto ou mudam o estado. O servidor (functions/mcp.mjs) lê, chama e grava.
// Os campos do estado são os do app (app/index.html): itens, pagos, lanc, entr, plt, metas…

export const CATS = { comida: 'Comida fora', mercado: 'Mercado', role: 'Rolê', transp: 'Transporte', diaria: 'Dia a dia',
  compras: 'Compras', saude: 'Saúde', outros: 'Outros' };
const ENV_DE = { comida: 'dia', mercado: 'dia', role: 'dia', transp: 'dia', diaria: 'dia', compras: 'out', saude: 'out', outros: 'out' };
export const FORMAS = { cartao: 'cartão de crédito', pix: 'Pix ou débito', mae: 'cartão da mãe' };
export const PARTES = ['itens', 'pagos', 'lanc', 'entr', 'plt', 'metas', 'reserva', 'conta', 'resgates', 'cartao', 'cenario',
  'objetivos', 'desejos', 'marcos', 'conferidas', 'contestar', 'rend', 'regras'];

export const hojeBR = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const ymAdd = (m, n) => { let y = +m.slice(0, 4), mm = +m.slice(5, 7) - 1 + n; y += Math.floor(mm / 12); mm = ((mm % 12) + 12) % 12; return y + '-' + String(mm + 1).padStart(2, '0'); };
const okData = s => /^\d{4}-\d\d-\d\d$/.test(s || '') && !isNaN(Date.parse(s + 'T12:00:00Z'));
const okMes = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || '');
const brl = v => 'R$ ' + (Math.round((+v || 0) * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ddmm = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '';
const uid = () => Math.random().toString(36).slice(2, 10);
const lista = (S, k) => (Array.isArray(S[k]) ? S[k] : (S[k] = []));

// as mesmas regras do app (ativo/valor em app/index.html)
const fimItem = it => it.n ? ymAdd(it.de, it.n - 1) : (it.ate || null);
function ativo(it, m) {
  if (it.de && m < it.de) return false;
  const f = fimItem(it); if (f && m > f) return false;
  if (it.so && it.so[m] === null) return false;
  if (it.anual && +m.slice(5, 7) !== +it.anual) return false;
  return true;
}
function valor(it, m) {
  if (it.so && it.so[m] != null) return +it.so[m];
  let v = +it.v || 0;
  (it.hist || []).slice().sort((a, b) => a.de < b.de ? -1 : 1).forEach(h => { if (h.de <= m) v = +h.v; });
  return v;
}

// senhas e logins dos locais nunca saem pelo conector
export function semSegredos(x) {
  const c = JSON.parse(JSON.stringify(x));
  const locs = c && c.plt && Array.isArray(c.plt.locs) ? c.plt.locs : Array.isArray(c && c.locs) ? c.locs : [];
  locs.forEach(l => { ['user', 'pass'].forEach(k => { if (l && l[k]) l[k] = '(guardado só no celular)'; }); });
  return c;
}

// plantão: o que cai na conta (sem o imposto) e quando
function plantaoRecebe(p, cfg) {
  const aliq = p.contrato === 'PJ' ? +(cfg.aliqPJ ?? 10) : p.contrato === 'PF' ? +(cfg.aliqPF ?? 0) : 0;
  return Math.round((+p.bruto || 0) * (1 - aliq / 100) * 100) / 100;
}
function plantaoQuando(p, cfg, hoje) {
  if (p.pago) return p.pagoEm || p.prev || p.data;
  if (p.prev) return p.prev;
  const d = new Date(p.data + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + (+cfg.prazo || 30));
  return d.toISOString().slice(0, 10) + ' (estimado)';
}

export function resumo(S, hoje = hojeBR()) {
  const M = hoje.slice(0, 7), itens = Array.isArray(S.itens) ? S.itens : [], pg = (S.pagos || {})[M] || {};
  const L = [];
  L.push(`Hoje: ${hoje}. Mês: ${M}.`);
  if (S.conta && S.conta.v != null) L.push(`Conta corrente: ${brl(S.conta.v)} (informado em ${S.conta.em || '?'}).`);
  if (S.reserva && S.reserva.v != null) L.push(`Reserva: ${brl(S.reserva.v)} (informada em ${S.reserva.em || '?'}; o app soma o rendimento e o que entrou e saiu depois disso). Piso: ${S.cenario && S.cenario.piso ? brl(S.cenario.piso) : 'não definido'}.`);

  const contas = itens.filter(i => i.tipo === 'conta' && ativo(i, M));
  L.push('', `Contas de ${M}:`);
  contas.sort((a, b) => (+a.dia || 99) - (+b.dia || 99)).forEach(i => {
    const p = pg[i.id];
    L.push(`- [${i.id}] ${i.nome}: ${brl(valor(i, M))}${i.dia ? ', dia ' + i.dia : ''}${i.auto ? ', débito automático' : ''} → ${p ? 'pago' + (p === true ? '' : ' em ' + ddmm(p)) : 'a pagar'}`);
  });
  const conf = (S.conferidas || {})[M];
  L.push(`- [fatura] Fatura do cartão${S.cartao && S.cartao.dia ? ', dia ' + S.cartao.dia : ''}${conf ? ': ' + brl(conf.total) + ' (conferida)' : ''} → ${pg.fatura ? 'paga' + (pg.fatura === true ? '' : ' em ' + ddmm(pg.fatura)) : 'a pagar'}`);

  const ents = itens.filter(i => i.tipo === 'entrada' && ativo(i, M));
  if (ents.length) {
    L.push('', `Entradas fixas previstas em ${M}:`);
    ents.forEach(i => L.push(`- [${i.id}] ${i.nome}: ${brl(valor(i, M))}${i.dia ? ', dia ' + i.dia : ''}${i.incerto ? ' (incerta)' : ''}${pg[i.id] ? ' → recebida' : ''}`));
  }
  const entrMes = (S.entr || []).filter(e => (e.d || '').slice(0, 7) === M);
  if (entrMes.length) L.push(`Entradas registradas em ${M}: ${brl(entrMes.reduce((s, e) => s + (+e.v || 0), 0))} em ${entrMes.length} lançamento(s).`);

  const gastos = (S.lanc || []).filter(l => (l.d || '').slice(0, 7) === M);
  const env = { dia: 0, out: 0, mae: 0 };
  gastos.forEach(l => { env[l.f === 'mae' ? 'mae' : (ENV_DE[l.c] || 'out')] += +l.v || 0; });
  const metas = S.metas || {};
  L.push('', `Gastos de ${M} até hoje (fora contas fixas):`,
    `- Vida diária (comida fora, mercado, rolê, transporte, dia a dia): ${brl(env.dia)} de ${brl(metas.dia)}`,
    `- Outros gastos (compras, saúde, outros): ${brl(env.out)} de ${brl(metas.out)}`,
    `- Cartão da mãe (ela paga): ${brl(env.mae)}`);

  const cfg = (S.plt && S.plt.cfg) || {}, ps = (S.plt && Array.isArray(S.plt.ps)) ? S.plt.ps : [];
  const abertos = ps.filter(p => p.conf !== false && !p.pago).sort((a, b) => a.data < b.data ? -1 : 1);
  if (abertos.length) {
    L.push('', 'Plantões a receber (já sem o imposto):');
    abertos.forEach(p => L.push(`- [${p.id}] ${ddmm(p.data)} ${p.local}: ${brl(plantaoRecebe(p, cfg))} → cai ${plantaoQuando(p, cfg, hoje)}`));
    L.push(`Total a receber: ${brl(abertos.reduce((s, p) => s + plantaoRecebe(p, cfg), 0))}.`);
  }
  const tent = ps.filter(p => p.conf === false);
  if (tent.length) L.push(`A confirmar: ${tent.length} plantão(ões), ${brl(tent.reduce((s, p) => s + plantaoRecebe(p, cfg), 0))}.`);

  const ult = (S.lanc || []).slice().sort((a, b) => a.d < b.d ? 1 : -1).slice(0, 8);
  if (ult.length) {
    L.push('', 'Últimos gastos:');
    ult.forEach(l => L.push(`- [${l.id}] ${ddmm(l.d)} ${l.t || CATS[l.c] || 'gasto'}: ${brl(l.v)} (${CATS[l.c] || l.c}, ${FORMAS[l.f] || l.f})`));
  }
  L.push('', 'Valores aproximados. A previsão completa (quando tirar da reserva, quanto dá para gastar hoje) é calculada no app.');
  return L.join('\n');
}

export function lerParte(S, parte, mes) {
  if (!PARTES.includes(parte)) throw new Error('Parte desconhecida. Use uma de: ' + PARTES.join(', '));
  let x = S[parte] === undefined ? null : S[parte];
  if (mes) {
    if (!okMes(mes)) throw new Error('mes deve ser AAAA-MM.');
    if (parte === 'lanc' || parte === 'entr' || parte === 'resgates') x = (x || []).filter(l => (l.d || '').slice(0, 7) === mes);
    else if (parte === 'pagos' || parte === 'conferidas') x = { [mes]: (x || {})[mes] || {} };
    else if (parte === 'plt' && x) x = Object.assign({}, x, { ps: (x.ps || []).filter(p => (p.data || '').slice(0, 7) === mes) });
    else if (parte === 'itens') x = (x || []).filter(i => ativo(i, mes)).map(i => Object.assign({}, i, { valorNoMes: valor(i, mes) }));
  }
  return semSegredos({ [parte]: x })[parte];
}

export function lancarGasto(S, a, hoje = hojeBR()) {
  const v = Math.round(Number(a.valor) * 100) / 100;
  if (!isFinite(v) || v === 0) throw new Error('valor inválido.');
  const d = a.data || hoje; if (!okData(d)) throw new Error('data deve ser AAAA-MM-DD.');
  const c = CATS[a.categoria] ? a.categoria : 'outros', f = FORMAS[a.forma] ? a.forma : 'pix';
  const l = { id: uid(), d, v, c, f };
  if (a.descricao) l.t = String(a.descricao).slice(0, 80);
  lista(S, 'lanc').push(l);
  S.lanc.sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0);
  return `Gasto lançado [${l.id}]: ${ddmm(d)} ${l.t || CATS[c]} ${brl(v)} (${CATS[c]}, ${FORMAS[f]}).`;
}

export function lancarEntrada(S, a, hoje = hojeBR()) {
  const v = Math.round(Number(a.valor) * 100) / 100;
  if (!isFinite(v) || v <= 0) throw new Error('valor inválido.');
  const d = a.data || hoje; if (!okData(d)) throw new Error('data deve ser AAAA-MM-DD.');
  const e = { id: uid(), d, v, t: String(a.descricao || 'Entrada').slice(0, 80) };
  lista(S, 'entr').push(e);
  return `Entrada registrada [${e.id}]: ${ddmm(d)} ${e.t} ${brl(v)}.`;
}

export function marcarPago(S, a, hoje = hojeBR()) {
  const id = String(a.id || ''), m = a.mes || hoje.slice(0, 7);
  if (!okMes(m)) throw new Error('mes deve ser AAAA-MM.');
  const it = (S.itens || []).find(i => i.id === id);
  if (id !== 'fatura' && !it) throw new Error('Não achei a conta ' + id + '. Veja os ids em ver_resumo ou ler_dados(itens).');
  S.pagos = S.pagos || {}; S.pagos[m] = S.pagos[m] || {};
  const nome = id === 'fatura' ? 'Fatura do cartão' : it.nome;
  if (a.desfazer) { delete S.pagos[m][id]; return `${nome} de ${m} voltou para "a pagar".`; }
  const d = a.data || hoje; if (!okData(d)) throw new Error('data deve ser AAAA-MM-DD.');
  S.pagos[m][id] = d;
  return `${nome} de ${m} marcada como ${it && it.tipo === 'entrada' ? 'recebida' : 'paga'} em ${ddmm(d)}.`;
}

const TIPOS_PL = ['enf', 'psa', 'rem', 'outro'];
export function lancarPlantao(S, a) {
  if (!okData(a.data)) throw new Error('data deve ser AAAA-MM-DD.');
  if (!a.local) throw new Error('falta o local.');
  S.plt = S.plt || { cfg: {}, ps: [], locs: [] }; S.plt.ps = S.plt.ps || [];
  const p = { id: 'p' + uid(), data: a.data, local: String(a.local).slice(0, 120), bruto: Math.max(0, Number(a.bruto) || 0),
    horas: Math.max(0, Number(a.horas) || 0), contrato: ['PJ', 'PF', 'Outro'].includes(a.contrato) ? a.contrato : 'PJ',
    tipo: TIPOS_PL.includes(a.tipo) ? a.tipo : '', conf: a.confirmado !== false, pago: false, t: Date.now() };
  if (a.inicio && /^([01]\d|2[0-3]):[0-5]\d$/.test(a.inicio)) p.hi = a.inicio;
  if (a.recebe_em) { if (!okData(a.recebe_em)) throw new Error('recebe_em deve ser AAAA-MM-DD.'); p.prev = a.recebe_em; }
  if (a.notas) p.notas = String(a.notas).slice(0, 600);
  S.plt.ps.push(p);
  return `Plantão lançado [${p.id}]: ${ddmm(p.data)} ${p.local}, ${brl(p.bruto)} bruto${p.conf ? '' : ' (a confirmar)'}.`;
}

export function plantaoRecebido(S, a, hoje = hojeBR()) {
  const p = ((S.plt && S.plt.ps) || []).find(x => x.id === a.id);
  if (!p) throw new Error('Não achei o plantão ' + a.id + '.');
  if (a.desfazer) { p.pago = false; delete p.pagoEm; p.t = Date.now(); return `Plantão ${ddmm(p.data)} ${p.local} voltou para "a receber".`; }
  const d = a.data || hoje; if (!okData(d)) throw new Error('data deve ser AAAA-MM-DD.');
  p.pago = true; p.pagoEm = d; p.conf = true; p.t = Date.now();
  return `Plantão ${ddmm(p.data)} ${p.local} marcado como recebido em ${ddmm(d)}.`;
}

// mudança livre: caminho com / ; num array, um pedaço pode ser o id de um registro ou o índice
export function alterar(S, mudancas) {
  if (!Array.isArray(mudancas) || !mudancas.length) throw new Error('mande pelo menos uma mudança.');
  const feitas = [];
  for (const mu of mudancas) {
    const partes = String(mu.caminho || '').split('/').filter(Boolean);
    if (!partes.length) throw new Error('caminho vazio.');
    if (['__proto__', 'constructor', 'prototype'].some(p => partes.includes(p))) throw new Error('caminho inválido.');
    if (partes.includes('user') || partes.includes('pass')) throw new Error('logins e senhas dos locais só mudam no celular.');
    let alvo = S;
    const achar = (o, k) => Array.isArray(o) ? (/^\d+$/.test(k) && !o.some(x => x && x.id === k) ? +k : o.findIndex(x => x && x.id === k)) : k;
    for (let i = 0; i < partes.length - 1; i++) {
      const k = achar(alvo, partes[i]);
      if (k === -1) throw new Error('não achei ' + partes.slice(0, i + 1).join('/'));
      if (alvo[k] == null || typeof alvo[k] !== 'object') {
        if (mu.acao === 'apagar') throw new Error('não achei ' + partes.slice(0, i + 1).join('/'));
        alvo[k] = {};
      }
      alvo = alvo[k];
    }
    const ult = partes[partes.length - 1], k = achar(alvo, ult);
    if (mu.acao === 'apagar') {
      if (Array.isArray(alvo)) { if (k === -1 || k >= alvo.length) throw new Error('não achei ' + mu.caminho); alvo.splice(k, 1); }
      else { if (!(k in alvo)) throw new Error('não achei ' + mu.caminho); delete alvo[k]; }
    } else if (mu.acao === 'adicionar') {
      const arr = Array.isArray(alvo[k]) ? alvo[k] : (alvo[k] === undefined ? (alvo[k] = []) : null);
      if (!arr) throw new Error(mu.caminho + ' não é uma lista.');
      const val = mu.valor && typeof mu.valor === 'object' && !Array.isArray(mu.valor) ? Object.assign({ id: uid() }, mu.valor) : mu.valor;
      arr.push(val);
    } else {
      if (mu.valor === undefined) throw new Error('falta o valor em ' + mu.caminho);
      if (Array.isArray(alvo) && k === -1) throw new Error('não achei ' + mu.caminho);
      alvo[k] = mu.valor;
    }
    // registros de plantão e local guardam a hora da mudança, para o celular saber qual versão é a mais nova
    const reg = partes[0] === 'plt' && (partes[1] === 'ps' || partes[1] === 'locs') && partes[2] ? (S.plt[partes[1]] || []).find(x => x && x.id === partes[2]) : null;
    if (reg && mu.acao !== 'apagar') reg.t = Date.now();
    feitas.push((mu.acao || 'definir') + ' ' + mu.caminho);
  }
  return 'Feito: ' + feitas.join('; ') + '.';
}
