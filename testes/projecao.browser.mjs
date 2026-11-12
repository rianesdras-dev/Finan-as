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
} finally {
  await browser.close();
  servidor.kill();
}
console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
