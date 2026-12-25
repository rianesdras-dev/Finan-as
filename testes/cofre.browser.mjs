// Teste de navegador do cofre: o app conecta com o código, recebe os dados, manda as mudanças
// (com logins cifrados) e pega o que o Claude mudou pelo conector.
// NÃO tem o sufixo .test.mjs, então `node --test testes/` não roda este arquivo.
// Rodar com:  node testes/cofre.browser.mjs      Dados 100% inventados.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { criar as criarCofre } from '../netlify/functions/cofre.mjs';
import { criar as criarMcp } from '../netlify/functions/mcp.mjs';
import { sha } from '../netlify/lib/cofre.mjs';

const { chromium } = await import(execSync('npm root -g').toString().trim() + '/playwright/index.mjs');
const APP = new URL('../app/', import.meta.url);
const cx = { crypto: globalThis.crypto, TextEncoder, TextDecoder, Uint8Array, console }; cx.globalThis = cx; vm.createContext(cx);
vm.runInContext(readFileSync(new URL('sincronia.js', APP), 'utf8'), cx);
const Sinc = cx.Sincronia;

// loja em memória com etag (como o Netlify Blobs)
const m = new Map(); let n = 0;
const loja = {
  async get(k) { const r = m.get(k); return r ? r.data : null; },
  async getWithMetadata(k) { const r = m.get(k); return r ? { data: r.data, metadata: r.metadata, etag: r.etag } : null; },
  async getMetadata(k) { const r = m.get(k); return r ? { metadata: r.metadata, etag: r.etag } : null; },
  async set(k, data, o = {}) { const r = m.get(k);
    if ((o.onlyIfNew && r) || (o.onlyIfMatch && (!r || r.etag !== o.onlyIfMatch))) return { modified: false };
    const etag = 'e' + (++n); m.set(k, { data: typeof data === 'string' ? data : Buffer.from(data), metadata: o.metadata || {}, etag }); return { modified: true, etag }; },
  async delete(k) { m.delete(k); },
};

const CODIGO = Sinc.novoCodigo(), D = await Sinc.derivar(CODIGO), SEG = 'segredo-teste';
const cofre = criarCofre(loja, await sha(D.token)), mcp = criarMcp(loja, await sha(SEG));
const b64 = b => Buffer.from(b).toString('base64');
const estado = { v: 2, novo: false, metas: { dia: 900, out: 500 }, cartao: { dia: 10, fecha: 4 }, reserva: { v: 20000, em: '2026-12-01' },
  itens: [{ id: 'alu', tipo: 'conta', nome: 'Aluguel', v: 1000, dia: 26 }, { id: 'mae', tipo: 'mae', nome: 'Cartão da mãe', v: 0 }],
  pagos: {}, lanc: [], entr: [], cenario: { inicio: null, qtd: 0, valor: 0, piso: null },
  plt: { cfg: { aliqPJ: 10, aliqPF: 0, prazo: 30 }, ps: [], locs: [{ id: 'lh', nome: 'Hospital Teste', status: 'cadastrado', user: 'enc1:' + b64(await Sinc.cifrar(D.chave, 'usuario1')), pass: 'enc1:' + b64(await Sinc.cifrar(D.chave, 'senha-secreta')) }] } };
await loja.set('estado', JSON.stringify(estado), { metadata: { v: 1, por: 'teste' } });

const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, 'http://x');
  const corpo = await new Promise(ok => { const c = []; rq.on('data', d => c.push(d)); rq.on('end', () => ok(Buffer.concat(c))); });
  const req = new Request('http://x' + rq.url, { method: rq.method, headers: rq.headers, body: ['GET', 'HEAD'].includes(rq.method) ? undefined : corpo });
  let res;
  if (u.pathname === '/api/cofre') res = await cofre(req);
  else if (u.pathname.startsWith('/mcp/')) res = await mcp(req, u.pathname.slice(5));
  else {
    const f = new URL('.' + (u.pathname === '/' ? '/index.html' : u.pathname), APP);
    res = existsSync(f) ? new Response(readFileSync(f), { headers: { 'Content-Type': tipos[f.pathname.slice(f.pathname.lastIndexOf('.'))] || 'application/octet-stream' } }) : new Response('não', { status: 404 });
  }
  rs.writeHead(res.status, Object.fromEntries(res.headers)); rs.end(Buffer.from(await res.arrayBuffer()));
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${srv.address().port}/`;
const lerCofre = () => JSON.parse(m.get('estado').data);
const ferramenta = async (name, args) => {
  const r = await fetch(base + 'mcp/' + SEG, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return (await r.json()).result;
};

const browser = await chromium.launch();
let falhas = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => { const D = Date; const t0 = new D('2026-12-26T10:00:00-03:00').getTime(), d0 = D.now();
    globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [t0 + (D.now() - d0)])); } static now() { return t0 + (D.now() - d0); } }; });
  const page = await ctx.newPage(), erros = [];
  page.on('pageerror', e => erros.push(e.message));
  await page.goto(base);
  await page.click('[data-act="sync"]');                 // tela de boas-vindas: Conectar ao meu cofre
  await page.fill('#sync-cod', CODIGO.toLowerCase().replace(/-/g, ' '));
  await page.click('[data-act="sync-conectar"]');
  await page.waitForFunction(() => S.reserva && S.reserva.v === 20000, null, { timeout: 8000 });
  const loc = await page.evaluate(() => S.plt.locs[0]);
  assert.equal(loc.pass, 'senha-secreta', 'a senha chega aberta no aparelho');
  assert.equal(loc.user, 'usuario1');

  await page.evaluate(() => set(s => { s.metas.dia = 777; }));   // mudança no app
  await page.waitForFunction(() => { const i = JSON.parse(localStorage.getItem('financeiro-sync')); return i && !i.sujo && i.versao >= 2; }, null, { timeout: 8000 });
  let c = lerCofre();
  assert.equal(c.metas.dia, 777, 'o cofre recebe a mudança');
  assert.match(c.plt.locs[0].pass, /^enc1:/, 'a senha vai cifrada');
  assert.ok(!m.get('estado').data.includes('senha-secreta'), 'a senha nunca vai aberta');

  const r = await ferramenta('lancar_gasto', { valor: 45.9, descricao: 'Farmácia', categoria: 'saude', forma: 'pix', data: '2026-12-26' });
  assert.ok(!r.isError, r.content[0].text);
  await page.evaluate(() => sincronizar());
  const s = await page.evaluate(() => ({ g: S.lanc.find(l => l.t === 'Farmácia'), dia: S.metas.dia, pass: S.plt.locs[0].pass }));
  assert.equal(s.g && s.g.v, 45.9, 'o app pega o gasto que o Claude lançou');
  assert.equal(s.dia, 777); assert.equal(s.pass, 'senha-secreta');
  const resumo = (await ferramenta('ver_resumo', {})).content[0].text;
  assert.ok(!resumo.includes('senha-secreta') && /Farmácia/.test(resumo));
  assert.deepEqual(erros, []);
  console.log('ok   app conecta, manda, recebe do Claude e não vaza senha');
} catch (e) { falhas++; console.log('FALHOU ' + (e && e.stack || e)); }
await browser.close(); srv.close();
console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
process.exit(falhas ? 1 : 0);
