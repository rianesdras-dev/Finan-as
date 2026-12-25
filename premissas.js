/* ════════════════════════════════════════════════════════════════════
   premissas.js — as taxas que a previsão usa para a reserva render

   A reserva aplicada (CDB, Tesouro Selic, caixinha) rende um percentual do
   CDI, e o imposto de renda leva uma parte do rendimento. A previsão soma
   esse rendimento líquido mês a mês.

   p = { cdi: % ao ano, pct: % do CDI que a reserva rende, ir: % de IR sobre
         o rendimento, em: 'YYYY-MM-DD' (quando as taxas foram conferidas) }

   Premissas.taxaMes(p)             taxa líquida ao mês (fração: 0.0088 = 0,88%)
   Premissas.rende(saldo, dias, p)  rendimento líquido de `saldo` em `dias` corridos
   Premissas.antiga(p, hoje, dias)  as taxas foram conferidas há mais de `dias` (180)?
   Premissas.irDoPrazo(dias)        IR da renda fixa pelo tempo aplicado (tabela regressiva)
   Puro: sem DOM e sem relógio.
   ════════════════════════════════════════════════════════════════════ */
(function (raiz) {
  'use strict';
  // Selic em 13,75% a.a. (Copom de 04/11/2026); o CDI fica ~0,10 abaixo. IR: meio da tabela regressiva.
  const PADRAO = { cdi: 13.65, pct: 100, ir: 17.5, em: '2026-11-12' };
  const num = (v, d) => (isFinite(+v) && v !== null && v !== '' ? +v : d);
  const lim = (v, a, b) => Math.min(Math.max(v, a), b);

  function ler(p) {
    p = p || {};
    return {
      cdi: lim(num(p.cdi, PADRAO.cdi), 0, 100),
      pct: lim(num(p.pct, PADRAO.pct), 0, 300),
      ir: lim(num(p.ir, PADRAO.ir), 0, 100),
      em: p.em || PADRAO.em,
    };
  }
  // o percentual do CDI vale sobre a taxa do dia; aqui, aproximado sobre a taxa do mês
  function taxaMes(p) {
    const q = ler(p);
    const brutaMes = Math.pow(1 + q.cdi / 100, 1 / 12) - 1;
    return brutaMes * (q.pct / 100) * (1 - q.ir / 100);
  }
  const taxaDia = p => Math.pow(1 + taxaMes(p), 12 / 365) - 1;
  function rende(saldo, dias, p) {
    if (!(saldo > 0) || !(dias > 0)) return 0;
    return saldo * (Math.pow(1 + taxaDia(p), dias) - 1);
  }
  function antiga(p, hoje, dias) {
    const em = ler(p).em;
    const d = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
    return (d(hoje) - d(em)) / 864e5 > (dias || 180);
  }
  // CDB, Tesouro e fundos de renda fixa: 22,5% até 180 dias, 20% até 360, 17,5% até 720, 15% depois
  const irDoPrazo = dias => (dias <= 180 ? 22.5 : dias <= 360 ? 20 : dias <= 720 ? 17.5 : 15);

  raiz.Premissas = { PADRAO, ler, taxaMes, taxaDia, rende, antiga, irDoPrazo };
})(typeof globalThis !== 'undefined' ? globalThis : this);
