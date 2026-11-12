// Rendimento da reserva: taxa líquida ao mês, rendimento por dias corridos, validade das taxas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ctx = { console, Date, Math, JSON }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../app/premissas.js', import.meta.url), 'utf8'), ctx);
const P = ctx.Premissas;
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b}`);

test('taxa líquida ao mês: CDI 12% a.a., 100% do CDI, IR 20%', () => {
  // 1,12^(1/12) − 1 = 0,9489% bruto → × 0,8 = 0,7591% líquido
  perto(P.taxaMes({ cdi: 12, pct: 100, ir: 20 }), 0.007591, 0.000002);
  // 110% do CDI rende 10% a mais; sem IR, é a taxa bruta
  perto(P.taxaMes({ cdi: 12, pct: 110, ir: 20 }), 0.007591 * 1.1, 0.000003);
  perto(P.taxaMes({ cdi: 12, pct: 100, ir: 0 }), 0.009489, 0.000002);
  assert.equal(P.taxaMes({ cdi: 0, pct: 100, ir: 20 }), 0);
});

test('rendimento: um mês inteiro bate com a taxa do mês; zero para saldo ou prazo zerado', () => {
  const p = { cdi: 12, pct: 100, ir: 20 };
  perto(P.rende(10000, 365 / 12, p), 10000 * P.taxaMes(p), 0.01);
  perto(P.rende(10000, 365, p), 10000 * (Math.pow(1 + P.taxaMes(p), 12) - 1), 0.01);
  assert.equal(P.rende(0, 30, p), 0);
  assert.equal(P.rende(-500, 30, p), 0);
  assert.equal(P.rende(10000, 0, p), 0);
  assert.ok(P.rende(10000, 10, p) < P.rende(10000, 20, p));
});

test('valores ausentes ou estranhos caem no padrão, dentro de limites', () => {
  const q = JSON.parse(JSON.stringify(P.ler({ cdi: 'abc', pct: null })));
  assert.equal(q.cdi, P.PADRAO.cdi);
  assert.equal(q.pct, P.PADRAO.pct);
  assert.equal(q.ir, P.PADRAO.ir);
  assert.equal(P.ler({ cdi: -5 }).cdi, 0);
  assert.equal(P.ler({ ir: 250 }).ir, 100);
  assert.ok(P.taxaMes(undefined) > 0);
});

test('taxas conferidas há mais de 180 dias pedem uma olhada', () => {
  assert.equal(P.antiga({ em: '2026-11-12' }, '2026-12-01'), false);
  assert.equal(P.antiga({ em: '2026-11-12' }, '2027-05-11'), false);   // 180 dias
  assert.equal(P.antiga({ em: '2026-11-12' }, '2027-05-12'), true);    // 181 dias
  assert.equal(P.antiga({ em: '2026-11-12' }, '2026-12-20', 30), true);
});

test('IR da renda fixa pelo prazo (tabela regressiva)', () => {
  assert.deepEqual([1, 180, 181, 360, 361, 720, 721].map(P.irDoPrazo), [22.5, 22.5, 20, 20, 17.5, 17.5, 15]);
});
