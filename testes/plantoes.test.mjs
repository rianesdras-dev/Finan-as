// Plantões dentro do Financeiro: limpeza dos dados, contas de um plantão e o resumo que a previsão usa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ctx = { console, Date, Math, JSON }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../app/plantoes.js', import.meta.url), 'utf8'), ctx);
const P = ctx.Plantoes;
const J = x => JSON.parse(JSON.stringify(x));

test('norm: corrige números em português, descarta o que não tem dia e ids repetidos', () => {
  const t = J(P.norm({ cfg: { aliqPJ: '12,5', prazo: 'x' }, ps: [
    { id: 'a', data: '2027-01-10', local: 'PSA - Hospital A', bruto: '1.500,00', horas: '12', contrato: 'PJ' },
    { id: 'a', data: '2027-01-11', local: 'outro' },
    { id: 'b', data: 'amanhã', local: 'Hospital B' },
    { id: 'c', data: '2027-02-30', local: 'Hospital C' },
    'lixo', null,
  ] }));
  assert.equal(t.cfg.aliqPJ, 12.5);
  assert.equal(t.cfg.prazo, 30);
  assert.deepEqual(t.ps.map(p => p.id), ['a']);
  assert.equal(t.ps[0].bruto, 1500);
  assert.equal(t.ps[0].tipo, 'psa');
});

test('normLoc: só aceita site http/https no sistema e no mapa; lugar sem nome fica de fora', () => {
  const t = J(P.norm({ locs: [
    { id: 'l1', nome: 'Hospital A', sis: 'javascript:alert(1)', mapa: 'data:text/html,x', user: 'eu', pass: 'segredo' },
    { id: 'l2', nome: 'Hospital B', sis: 'sistema.hospitalb.org/login' },
    { id: 'l3', nome: '' },
  ] }));
  assert.deepEqual(t.locs.map(l => l.id), ['l1', 'l2']);
  assert.equal(t.locs[0].sis, '');
  assert.equal(t.locs[0].mapa, '');
  assert.equal(t.locs[0].pass, 'segredo');
  assert.equal(t.locs[1].sis, 'https://sistema.hospitalb.org/login');
});

test('calc: imposto pelo contrato, transporte de carro e de app, R$ por hora', () => {
  const cfg = P.normCfg({ aliqPJ: 10, aliqPF: 0, kmL: 10, litro: 6 });
  const p = P.normPl({ data: '2027-01-10', bruto: 1200, horas: 12, contrato: 'PJ', transp: 'carro', km: 50, gastos: 20 });
  const c = P.calc(p, cfg);
  assert.equal(c.imposto, 120);
  assert.equal(c.transp, 30);
  assert.equal(c.liq, 1200 - 120 - 30 - 20);
  assert.equal(c.rh, (1200 - 170) / 12);
  assert.equal(P.calc(P.normPl({ data: '2027-01-10', bruto: 1000, contrato: 'Outro', transp: 'app', tv: 80 }), cfg).liq, 920);
});

test('status: pago, a confirmar, agendado, atrasado, a receber', () => {
  const H = '2027-01-15', s = o => P.status(P.normPl(Object.assign({ data: '2027-01-10', bruto: 1000 }, o)), H);
  assert.equal(s({ pago: true }), 'pago');
  assert.equal(s({ conf: false }), 'tent');
  assert.equal(s({ data: '2027-01-20' }), 'agendado');
  assert.equal(s({ prev: '2027-01-14' }), 'vencido');
  assert.equal(s({ prev: '2027-02-10' }), 'receber');
});

test('resumo: sem data para receber usa o prazo do último plantão no mesmo lugar, senão o padrão', () => {
  const t = P.norm({ cfg: { aliqPJ: 10, prazo: 30 }, ps: [
    { id: 'a', data: '2027-01-02', local: 'PSA - Hospital A (noite)', bruto: 1000, contrato: 'PJ', prev: '2027-01-27' },  // 25 dias
    { id: 'b', data: '2027-01-10', local: 'PSA - Hospital A (noite)', bruto: 1000, contrato: 'PJ' },
    { id: 'c', data: '2027-01-10', local: 'Hospital B', bruto: 800, contrato: 'PF' },
    { id: 'd', data: '2027-01-12', local: 'Hospital B', bruto: 800, pago: true },
  ] });
  const r = J(P.resumo(t.ps, t.cfg, '2027-01-15'));
  assert.deepEqual(r.map(x => [x.id, x.loc, x.imp, x.prev, x.est]), [
    ['a', 'Hospital A', 100, '2027-01-27', false],
    ['b', 'Hospital A', 100, '2027-02-04', true],
    ['c', 'Hospital B', 0, '2027-02-09', true],
    ['d', 'Hospital B', 0, '', false],
  ]);
  assert.equal(r[3].pagoEm, '2027-01-12');
});

test('findLoc: acha o lugar do plantão mesmo com prefixo, parênteses e acento diferentes', () => {
  const locs = J(P.norm({ locs: [{ id: 'l1', nome: 'Hospital São Lucas' }, { id: 'l2', nome: 'UPA Centro' }] })).locs;
  assert.equal(P.findLoc(locs, 'PSA - Hosp. Sao Lucas (noite)').id, 'l1');
  assert.equal(P.findLoc(locs, 'upa centro').id, 'l2');
  assert.equal(P.findLoc(locs, 'Hospital Outro'), null);
});

test('phoneOf e mapUrl: links seguros a partir do texto do contato e do endereço', () => {
  assert.deepEqual(J(P.phoneOf('Escala · (11) 91234-5678')), { wa: '5511912345678', tel: '+5511912345678' });
  assert.equal(P.phoneOf('sem telefone'), null);
  assert.equal(P.mapUrl({ mapa: '', end: 'Rua A, 10 & B' }), 'https://www.google.com/maps/search/?api=1&query=Rua%20A%2C%2010%20%26%20B');
});

test('regra de pagamento do local: dias depois, dia do mês seguinte, fim do mês seguinte', () => {
  assert.equal(P.porRegra({ t: 'dias', n: 4 }, '2026-12-22'), '2026-12-26');
  assert.equal(P.porRegra({ t: 'dia', n: 31 }, '2027-01-13'), '2027-02-28');
  assert.equal(P.porRegra({ t: 'fim' }, '2026-12-20'), '2027-01-31');
  assert.equal(P.porRegra({ t: '' }, '2026-12-20'), '');
  assert.deepEqual(J(P.normRegra({ t: 'dia', n: '99' })), { t: 'dia', n: 31 });
  assert.deepEqual(J(P.normRegra({ t: 'x', n: 5 })), { t: '', n: 0 });
  const l = P.normLoc({ nome: 'Hospital A', regra: { t: 'fim' }, cor: 'azul' });
  assert.equal(l.cor, 'azul');
  assert.equal(P.normLoc({ nome: 'B', cor: 'javascript:x' }).cor, '');
  // a regra do local vale mais que o prazo aprendido; sem ela, o aprendido
  const ps = [{ local: 'Hospital A', data: '2026-12-01', prev: '2026-12-11' }, { local: 'Hospital A', data: '2027-01-05' }].map(P.normPl);
  assert.equal(P.prevPadrao(ps, 'Hospital A', '2027-01-05', P.DEF), '2027-01-15');
  assert.equal(P.prevPadrao(ps, 'Hospital A', '2027-01-05', P.DEF, [l]), '2027-02-28');
  const r = P.resumo(ps, P.DEF, '2026-12-25', [l]);
  assert.equal(r[1].prev, '2027-02-28');
  assert.equal(r[1].est, true);
});

test('horário de início do plantão: só HH:MM válido', () => {
  assert.equal(P.normPl({ data: '2026-12-01', hi: '19:00' }).hi, '19:00');
  assert.equal(P.normPl({ data: '2026-12-01', hi: '24:00' }).hi, '');
  assert.equal(P.normPl({ data: '2026-12-01', hi: '<b>' }).hi, '');
});

test('dias bloqueados: guarda, ordena, corrige período invertido e acha o bloqueio do dia', () => {
  const n = P.norm({ ps: [], locs: [], bloq: [
    { id: 'b2', de: '2027-02-03', ate: '2027-02-01', motivo: 'Viagem' },
    { id: 'b1', data: '2027-01-08' },
    { id: 'ruim', de: '2027-02-30' },
  ] });
  assert.deepEqual(J(n.bloq.map(b => [b.id, b.de, b.ate])), [['b1', '2027-01-08', '2027-01-08'], ['b2', '2027-02-01', '2027-02-03']]);
  assert.equal(P.bloqDe(n.bloq, '2027-02-02').motivo, 'Viagem');
  assert.equal(P.bloqDe(n.bloq, '2027-02-04'), null);
  assert.equal(P.bloqDias(n.bloq[1]), 3);
  assert.deepEqual(J(P.norm({}).bloq), []);
});
