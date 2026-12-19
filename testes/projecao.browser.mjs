// Teste de navegador da previsão da reserva (app/index.html): rendimento, mês atual a partir do saldo
// de hoje, compra no cartão que cai na fatura seguinte, conta anual e dinheiro incerto.
// NÃO tem o sufixo .test.mjs, então `node --test testes/` não roda este arquivo.
// Rodar com:  node testes/projecao.browser.mjs
// Sobe `python3 -m http.server` em app/ numa porta livre e derruba no fim. O relógio do navegador é
// fixado em 10/03/2026. Dados 100% inventados.
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const PW = execSync('npm root -g').toString().trim() + '/playwright/index.mjs';
const { chromium } = await import(PW);
const APP = fileURLToPath(new URL('../app/', import.meta.url));

// a mesma conta de rendimento, feita aqui fora
const cx = { console, Date, Math, JSON }; cx.globalThis = cx; vm.createContext(cx);
vm.runInContext(readFileSync(new URL('../app/premissas.js', import.meta.url), 'utf8'), cx);
const REND = { cdi: 12, pct: 100, ir: 20, em: '2026-03-01' };
const rende = (saldo, dias) => cx.Premissas.rende(saldo, dias, REND);
const perto = (a, b, msg) => assert.ok(Math.abs(a - b) <= 0.02, `${msg}: ${a} ≉ ${b}`);

const estado = (extra = {}) => Object.assign({
  v: 2, novo: false, metas: { dia: 600, out: 300 }, cartao: { dia: 10, fecha: 4 },
  reserva: { v: 20000, em: '2026-03-01' }, rend: REND,
  itens: [
    { id: 'sal', tipo: 'entrada', nome: 'Salário', v: 3000, dia: 5 },
    { id: 'bico', tipo: 'entrada', nome: 'Bico', v: 500, dia: 15, incerto: true },
    { id: 'alu', tipo: 'conta', nome: 'Aluguel', v: 1000, dia: 20 },
    { id: 'anu', tipo: 'conta', nome: 'Anuidade', v: 600, dia: 10, anual: 4, de: '2026-01' },
    { id: 'mae', tipo: 'mae', nome: 'Cartão da mãe', v: 0 },
  ],
  pagos: { '2026-02': { alu: '2026-02-20' } },
  lanc: [{ id: 'l1', d: '2026-03-08', v: 200, c: 'compras', f: 'cartao', t: 'Loja' }],   // dia 8 ≥ fecha 4: fatura de abril
  cenario: { inicio: null, qtd: 0, valor: 0, piso: null },
  conta: { v: 2500, em: '2026-03-10', caixinhas: [] },
}, extra);

const portaLivre = p => new Promise(ok => { const s = net.createServer().once('error', () => ok(false)).listen(p, '127.0.0.1', () => s.close(() => ok(true))); });
let porta = 0;
for (let p = 8900 + Math.floor(Math.random() * 50); p < 9000; p++) if (await portaLivre(p)) { porta = p; break; }
if (!porta) throw new Error('nenhuma porta livre entre 8900 e 8999');
const servidor = spawn('python3', ['-m', 'http.server', String(porta), '--bind', '127.0.0.1'], { cwd: APP, stdio: 'ignore' });
const base = `http://127.0.0.1:${porta}/`;
for (let i = 0; i < 50; i++) { try { await fetch(base + 'premissas.js'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }

const browser = await chromium.launch();
let falhas = 0;
const ok = (nome, f) => f().then(() => console.log('ok   ' + nome), e => { falhas++; console.log('FALHOU ' + nome + '\n   ' + (e && e.stack || e)); });

async function abrir(st) {
  const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
  await ctx.clock.install({ time: new Date('2026-03-10T12:00:00-03:00') });
  await ctx.addInitScript(e => { localStorage.setItem('financeiro-rian-v2', e); }, JSON.stringify(st));
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', e => erros.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => typeof projecao === 'function' && typeof S === 'object' && S.novo === false);
  return { page, erros, fechar: () => ctx.close() };
}

try {
  await ok('reserva de hoje soma o rendimento desde que o valor foi informado', async () => {
    const { page, erros, fechar } = await abrir(estado());
    const r = await page.evaluate(() => ({ hoje: HOJE(), rh: reservaHoje(), rd: rendeuAteHoje() }));
    assert.equal(r.hoje, '2026-03-10');
    perto(r.rd, rende(20000, 9), 'rendeu em 9 dias');
    perto(r.rh, 20000 + rende(20000, 9), 'reserva hoje');
    assert.deepEqual(erros, []);
    await fechar();
  });

  await ok('mês atual parte do saldo de hoje; compra no cartão já feita sai no mês da fatura', async () => {
    const { page, fechar } = await abrir(estado());
    const r = await page.evaluate(() => ({ resto: restoDoMes(), restoSemInc: restoDoMes(false, true), pj: projecao(3).map(p => ({ m: p.m, ap: p.ap, rd: p.rd, r: p.r })), cf: cartaoFeito('2026-04') }));
    // conta 2.500 − colchão 200 − aluguel 1.000 + bico 500 − dia a dia (600 + 300 − 200 já gastos no cartão) = 1.100
    perto(r.resto, 1100, 'resto de março');
    perto(r.restoSemInc, 600, 'resto de março sem o incerto');
    assert.equal(r.cf, 200);
    const r0 = 20000 + rende(20000, 9);
    const rdMar = rende(r0 + 1100 / 2, 22), fimMar = r0 + 1100 + rdMar;                 // 10 a 31/03 = 22 dias
    perto(r.pj[0].r, fimMar, 'fim de março');
    // abril: 3.500 − aluguel 1.000 − anuidade 600 − metas 900 = 1.000, menos os 200 do cartão que vencem em abril
    perto(r.pj[1].ap, 1000, 'plano de abril');
    const rdAbr = rende(fimMar + 800 / 2, 30), fimAbr = fimMar + 800 + rdAbr;
    perto(r.pj[1].r, fimAbr, 'fim de abril');
    // maio: sem anuidade → 1.600
    perto(r.pj[2].ap, 1600, 'plano de maio');
    perto(r.pj[2].r, fimAbr + 1600 + rende(fimAbr + 800, 31), 'fim de maio');
    await fechar();
  });

  await ok('sem o dinheiro incerto, cada mês perde a entrada incerta', async () => {
    const { page, fechar } = await abrir(estado());
    const r = await page.evaluate(() => ({ a: projecao(3).map(p => p.r - p.rd), b: projecao(3, false, true).map(p => p.r - p.rd) }));
    // março −500; abril −500 (acumulado ~1.000); maio −500 (acumulado ~1.500); a diferença de rendimento é de centavos
    assert.ok(Math.abs((r.a[0] - r.b[0]) - 500) < 1, 'março');
    assert.ok(Math.abs((r.a[1] - r.b[1]) - 1000) < 5, 'abril');
    assert.ok(Math.abs((r.a[2] - r.b[2]) - 1500) < 15, 'maio');
    await fechar();
  });

  await ok('sem o saldo da conta informado, o mês atual segue o plano do mês inteiro', async () => {
    const st = estado(); delete st.conta;
    const { page, fechar } = await abrir(st);
    const r = await page.evaluate(() => ({ resto: restoDoMes(), p: projecao(2).map(p => ({ ap: p.ap, rd: p.rd, r: p.r })) }));
    assert.equal(r.resto, null);
    // março: 3.500 − 1.000 − metas 900 = 1.600 (os 200 do cartão cabem na meta); abril sem descontar o cartão de novo
    perto(r.p[0].ap, 1600, 'plano de março');
    perto(r.p[0].r - r.p[0].rd, 21600, 'fim de março sem rendimento');
    perto(r.p[1].ap, 1000, 'plano de abril');
    perto(r.p[1].r - r.p[1].rd - r.p[0].r, 1000, 'abril soma só o plano');
    await fechar();
  });

  await ok('conta anual: só entra no mês dela, todo ano', async () => {
    const { page, fechar } = await abrir(estado());
    const r = await page.evaluate(() => ['2026-03', '2026-04', '2026-05', '2027-04'].map(m => plano(m).contas.map(x => x.it.id).join('+')));
    assert.deepEqual(r, ['alu', 'alu+anu', 'alu', 'alu+anu']);
    const mud = await page.evaluate(() => mudancas().filter(e => e.nome === 'Anuidade').map(e => e.m + ' ' + e.d));
    assert.deepEqual(mud, ['2026-04 -600']);
    await fechar();
  });

  await ok('rendimento zerado (CDI 0): a previsão volta a ser só entradas e saídas', async () => {
    const { page, fechar } = await abrir(estado({ rend: { cdi: 0, pct: 100, ir: 20, em: '2026-03-01' } }));
    const r = await page.evaluate(() => ({ rh: reservaHoje(), p: projecao(2).map(p => p.r) }));
    assert.equal(r.rh, 20000);
    perto(r.p[0], 21100, 'fim de março');
    perto(r.p[1], 21900, 'fim de abril');
    await fechar();
  });

  await ok('aviso das metas: mês passado 15% acima, com 15 lançamentos ou mais', async () => {
    const lanc = Array.from({ length: 16 }, (_, i) => ({ id: 'f' + i, d: '2026-02-' + String(i + 1).padStart(2, '0'), v: 50, c: 'comida', f: 'pix', t: 'Almoço ' + i }));
    const { page, fechar } = await abrir(estado({ lanc }));
    const c = await page.evaluate(() => calibragem(MES()));
    assert.equal(c.m, '2026-02');
    assert.deepEqual(c.itens.map(x => [x.k, x.real, x.meta]), [['dia', 800, 600]]);
    await page.click('[data-act="calib"]');            // o aviso fica no "Agora" e abre a decisão
    await page.click('[data-act="calib-usar"]');
    const d = await page.evaluate(() => ({ metas: S.metas, de_novo: calibragem(MES()) }));
    assert.equal(d.metas.dia, 800);
    assert.equal(d.de_novo, null);
    await fechar();
  });

  // plantões vindos do app de plantões (S.pl): 10% de imposto já descontado em imp
  const PL = { url: 'https://claude.ai/artifact/abc123', em: '2026-03-10T10:00:00.000Z', ps: [
    { id: 'a', d: '2026-02-20', loc: 'Hospital A', b: 1000, imp: 100, prev: '2026-03-08', est: false, pago: true, pagoEm: '2026-03-09', conf: true },  // já caiu (antes do saldo de hoje)
    { id: 'b', d: '2026-02-25', loc: 'Hospital B', b: 1500, imp: 150, prev: '2026-03-05', est: false, pago: false, pagoEm: '', conf: true },  // atrasado
    { id: 'c', d: '2026-03-02', loc: 'Hospital A', b: 1000, imp: 100, prev: '2026-04-01', est: false, pago: false, pagoEm: '', conf: true },
    { id: 'd', d: '2026-03-03', loc: 'Hospital A', b: 1000, imp: 100, prev: '2026-04-01', est: false, pago: false, pagoEm: '', conf: true },
    { id: 'e', d: '2026-03-20', loc: 'Hospital C', b: 2000, imp: 200, prev: '2026-04-19', est: true, pago: false, pagoEm: '', conf: false },  // a confirmar: fora
  ] };

  await ok('plantões anotados: entram sem o imposto no mês em que pagam; o cenário só completa', async () => {
    const { page, erros, fechar } = await abrir(estado({ pl: PL, cenario: { inicio: '2026-04', qtd: 2, valor: 1000, piso: null } }));
    const r = await page.evaluate(() => ({ mar: plano('2026-03'), abr: plano('2026-04'), mai: plano('2026-05'), marSem: plano('2026-03', true).plant,
      ev: eventosCaixa('2026-04-30').eventos.filter(e => e.plant).map(e => [e.d, Math.round(e.v), !!e.incerto]) }));
    assert.equal(r.mar.plReg, 900 + 1350);              // o que caiu (a) + o atrasado (b), que conta como hoje
    assert.equal(r.mar.plant, 2250);                     // março: sem cenário, só os anotados
    assert.equal(r.marSem, 900);                         // sem plantões previstos: só o que já caiu
    assert.equal(r.abr.plant, 2000);                     // abril: cenário 2 × 1.000 > anotados 1.800
    assert.equal(r.abr.plReg, 1800);
    assert.equal(r.mai.plant, 2000);                     // maio: só o cenário
    // na conta: o atrasado hoje, os de abril no dia previsto, e o cenário só com o que falta (200, dia 5)
    assert.deepEqual(r.ev, [['2026-03-10', 1350, true], ['2026-04-01', 900, true], ['2026-04-01', 900, true], ['2026-04-05', 200, true]]);
    assert.deepEqual(erros, []);
    await fechar();
  });

  await ok('plantões: o que já caiu entra no saldo; o atrasado vira "Cobrar" no Agora', async () => {
    const pl = JSON.parse(JSON.stringify(PL)); pl.ps[0].pagoEm = '2026-03-10';      // caiu hoje, depois do saldo informado
    const { page, erros, fechar } = await abrir(estado({ pl, conta: { v: 2500, em: '2026-03-09', caixinhas: [] } }));
    const r = await page.evaluate(() => ({ saldo: eventosCaixa().saldo, ag: agoraItens().filter(x => /^Cobrar/.test(x.t)).map(x => [x.t, x.v]) }));
    perto(r.saldo, 2500 + 900, 'saldo com o plantão que caiu');
    assert.deepEqual(r.ag, [['Cobrar Hospital B', 1500]]);
    assert.deepEqual(erros, []);
    await fechar();
  });

  await ok('plantões: o app de plantões manda a lista nova; dados estranhos são ignorados', async () => {
    const { page, erros, fechar } = await abrir(estado({ pl: PL }));
    const r = await page.evaluate(() => {
      const antes = JSON.stringify(S.pl.ps);
      recebePlantoes({ tipo: 'plantoes', ps: 'x' }); recebePlantoes('<img src=x>'); recebePlantoes(null);
      const igual = JSON.stringify(S.pl.ps) === antes;
      recebePlantoes({ data: { tipo: 'plantoes', v: 1, ps: [{ id: 'b', d: '2026-02-25', loc: '<b>B</b>', b: 1500, imp: 2000, prev: '2026-03-05', pago: true, pagoEm: '2026-03-10', conf: true }, { d: 'ontem' }] } });
      return { igual, ps: S.pl.ps };
    });
    assert.ok(r.igual);
    assert.equal(r.ps.length, 1);
    assert.equal(r.ps[0].imp, 1500);                     // imposto nunca passa do bruto
    assert.equal(r.ps[0].loc, '<b>B</b>');               // guardado como texto; a tela escapa
    await page.evaluate(() => { UI.tab = 'plantoes'; render(); });
    assert.equal(await page.locator('#view b').filter({ hasText: '<b>B</b>' }).count(), 0);
    assert.deepEqual(erros, []);
    await fechar();
  });

  await ok('plantões no extrato: pago já marcado é repetido; em aberto vira entrada e conta como recebido', async () => {
    const { page, erros, fechar } = await abrir(estado({ pl: PL }));
    const r = await page.evaluate(() => ({
      pago: plPagoIgual(1000, '2026-03-11'),
      soma: plAbertoIgual(2000, '2026-04-02').map(p => p.id).sort(),
      um: plAbertoIgual(1500, '2026-03-12').map(p => p.id),
      nada: plAbertoIgual(1234, '2026-03-12').length,
    }));
    assert.equal(r.pago, true);
    assert.deepEqual(r.soma, ['c', 'd']);
    assert.deepEqual(r.um, ['b']);
    assert.equal(r.nada, 0);
    // achado no extrato: conta como recebido, sem somar duas vezes no saldo
    const s = await page.evaluate(() => { S.plRec.b = '2026-03-10'; S.entr.push({ id: 'x', d: '2026-03-10', v: 1500, t: 'TED Hospital B', ext: 'e1' });
      return { saldo: eventosCaixa().saldo, atr: plAtrasados().length }; });
    perto(s.saldo, 2500, 'saldo: o extrato tem data de hoje, igual à do saldo informado');
    assert.equal(s.atr, 0);
    assert.deepEqual(erros, []);
    await fechar();
  });
  await ok('locais de plantão: endereço do sistema seguro, campos limpos, aba sem o app de plantões', async () => {
    const { page, erros, fechar } = await abrir(estado({ pl: PL, locais: [
      { id: 'l1', n: ' Hospital A ', url: 'sistema.exemplo.org/login', user: 'u1', pass: 'p1' },
      { id: 'l2', n: 'Hospital B', url: 'javascript:alert(1)' },
      { id: 'l3', n: '' },
    ] }));
    const r = await page.evaluate(() => {
      UI.tab = 'plantoes'; UI.plSub = 'locais'; render();
      return { L: S.locais.map(l => [l.n, l.url]), links: [...document.querySelectorAll('.loc a')].map(a => a.getAttribute('href')),
        senha: document.querySelector('.loc').innerText.includes('p1'), sugest: [...document.querySelectorAll('.chip[data-act="loc-novo"]')].map(c => c.dataset.v) };
    });
    assert.deepEqual(r.L, [['Hospital A', 'https://sistema.exemplo.org/login'], ['Hospital B', '']]);
    assert.deepEqual(r.links, ['https://sistema.exemplo.org/login']);
    assert.equal(r.senha, false, 'a senha começa escondida');
    assert.ok(!r.sugest.includes('Hospital A'), 'local com informações não aparece nas sugestões');
    assert.deepEqual(erros, []);
    await fechar();
  });
} finally {
  await browser.close();
  servidor.kill();
}
console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
