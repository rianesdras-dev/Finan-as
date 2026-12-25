// Cofre (functions/cofre.mjs) e conector do Claude (functions/mcp.mjs), com uma loja em memória.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criar as criarCofre } from '../netlify/functions/cofre.mjs';
import { criar as criarMcp } from '../netlify/functions/mcp.mjs';
import { sha, HIST } from '../netlify/lib/cofre.mjs';
import * as F from '../netlify/lib/ferramentas.mjs';

// imita o Netlify Blobs: etag, onlyIfMatch e onlyIfNew
function lojaMemoria() {
  const m = new Map(); let n = 0;
  return {
    m,
    async get(k, o) { const r = m.get(k); return r ? r.data : null; },
    async getWithMetadata(k) { const r = m.get(k); return r ? { data: r.data, metadata: r.metadata, etag: r.etag } : null; },
    async getMetadata(k) { const r = m.get(k); return r ? { metadata: r.metadata, etag: r.etag } : null; },
    async set(k, data, o = {}) {
      const r = m.get(k);
      if (o.onlyIfNew && r) return { modified: false };
      if (o.onlyIfMatch && (!r || r.etag !== o.onlyIfMatch)) return { modified: false };
      const etag = 'e' + (++n); m.set(k, { data, metadata: o.metadata || {}, etag }); return { modified: true, etag };
    },
    async delete(k) { m.delete(k); },
  };
}
const TOK = 'b'.repeat(64);
const pedido = (metodo, k, cab, corpo) => new Request('https://x/api/cofre?k=' + k, { method: metodo, headers: cab || {}, body: corpo });

test('cofre: só com o token certo; versão, conflito, histórico e comprovantes', async () => {
  const loja = lojaMemoria(), h = criarCofre(loja, await sha(TOK)), ok = { 'X-Token': TOK };
  assert.equal((await criarCofre(loja, undefined)(pedido('GET', 'estado', ok))).status, 503, 'sem configuração não abre');
  assert.equal((await h(pedido('GET', 'estado'))).status, 403);
  assert.equal((await h(pedido('GET', 'estado', { 'X-Token': 'c'.repeat(64) }))).status, 403);
  assert.equal((await h(pedido('GET', 'estado', ok))).status, 404);
  assert.equal((await h(pedido('PUT', 'estado', Object.assign({ 'X-Base': '0' }, ok), 'não é json'))).status, 400);
  let r = await h(pedido('PUT', 'estado', Object.assign({ 'X-Base': '0' }, ok), '{"metas":{"dia":1}}'));
  assert.equal(r.status, 204); assert.equal(r.headers.get('X-Versao'), '1');
  assert.equal((await h(pedido('PUT', 'estado', Object.assign({ 'X-Base': '0' }, ok), '{"a":2}'))).status, 409, 'base velha');
  r = await h(pedido('PUT', 'estado', Object.assign({ 'X-Base': '1' }, ok), '{"metas":{"dia":2}}'));
  assert.equal(r.headers.get('X-Versao'), '2');
  r = await h(pedido('GET', 'estado', ok));
  assert.deepEqual(await r.json(), { metas: { dia: 2 } }); assert.equal(r.headers.get('X-Versao'), '2');
  assert.equal(loja.m.get('hist/1').data, '{"metas":{"dia":1}}', 'a versão anterior fica guardada');
  assert.equal((await h(pedido('PUT', 'c-x1', ok, 'arquivo'))).status, 204);
  assert.equal(await (await h(pedido('GET', 'c-x1', ok))).text(), 'arquivo');
  assert.equal((await h(pedido('GET', 'c-x1'))).status, 403);
  assert.equal((await h(pedido('DELETE', 'c-x1', ok))).status, 204);
  assert.equal((await h(pedido('GET', 'c-x1', ok))).status, 404);
  assert.equal((await h(pedido('GET', '../etc', ok))).status, 400);
});

// conversa com o conector como o Claude faz (JSON-RPC por POST)
async function cliente(loja, segredo = 'segredo-de-teste') {
  const h = criarMcp(loja, await sha('segredo-de-teste'));
  let id = 0;
  const chamar = async (method, params, seg = segredo) => {
    const r = await h(new Request('https://x/mcp/' + seg, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' } }), seg);
    return r.status === 200 ? r.json() : r.status;
  };
  return { h, chamar, ferramenta: async (name, args) => (await chamar('tools/call', { name, arguments: args || {} })).result };
}

const ESTADO = {
  metas: { dia: 1000, out: 800 }, reserva: { v: 30000, em: '2026-12-01' }, conta: { v: 900, em: '2026-12-20' }, cenario: { piso: 28000 }, cartao: { dia: 10 },
  itens: [{ id: 'c7', tipo: 'conta', nome: 'Aluguel', v: 2583, dia: 26 }, { id: 'c9', tipo: 'conta', nome: 'Luz', v: 150, dia: 5, hist: [{ de: '2026-12', v: 190 }] },
    { id: 'e1', tipo: 'entrada', nome: 'Tio', v: 1000, dia: 3 }],
  pagos: { '2026-12': { c9: '2026-12-05' } },
  lanc: [{ id: 'l1', d: '2026-12-02', v: 40, c: 'comida', f: 'pix', t: 'Almoço' }, { id: 'l2', d: '2026-12-03', v: 100, c: 'compras', f: 'cartao' }],
  entr: [],
  plt: { cfg: { aliqPJ: 10, aliqPF: 0, prazo: 30 }, ps: [{ id: 'p1', data: '2026-12-20', local: 'Hospital A', bruto: 1000, contrato: 'PJ', conf: true, pago: false, prev: '2027-01-31', t: 1 }],
    locs: [{ id: 'l1', nome: 'Hospital A', user: 'enc1:abc', pass: 'enc1:def', notas: 'ok' }] },
};

test('conector: segredo errado não existe; lista ferramentas; resumo sem senhas', async () => {
  const loja = lojaMemoria();
  await loja.set('estado', JSON.stringify(ESTADO), { metadata: { v: 5 } });
  const c = await cliente(loja);
  assert.equal(await c.chamar('tools/list', {}, 'outro'), 404);
  const ini = await c.chamar('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(ini.result.serverInfo.name, 'financeiro');
  const nomes = (await c.chamar('tools/list', {})).result.tools.map(t => t.name);
  assert.deepEqual(nomes.sort(), ['alterar_dados', 'lancar_entrada', 'lancar_gasto', 'lancar_plantao', 'ler_dados', 'marcar_conta_paga', 'marcar_plantao_recebido', 'ver_historico', 'ver_resumo', 'voltar_versao']);
  const r = F.resumo(ESTADO, '2026-12-22');
  assert.match(r, /\[c7\] Aluguel: R\$ 2\.583,00, dia 26 → a pagar/);
  assert.match(r, /\[c9\] Luz: R\$ 190,00, dia 5 → pago em 05\/12/);
  assert.match(r, /Vida diária .*R\$ 40,00 de R\$ 1\.000,00/);
  assert.match(r, /\[p1\] 20\/12 Hospital A: R\$ 900,00 → cai 2027-01-31/);
  const locs = (await c.ferramenta('ler_dados', { parte: 'plt' })).content[0].text;
  assert.ok(!locs.includes('enc1:'), 'logins não saem'); assert.match(locs, /guardado só no celular/);
});

test('conector: lança, marca, altera e volta versão, sem perder o que o app gravou', async () => {
  const loja = lojaMemoria();
  await loja.set('estado', JSON.stringify(ESTADO), { metadata: { v: 5 } });
  const c = await cliente(loja), S = () => JSON.parse(loja.m.get('estado').data);
  let r = await c.ferramenta('lancar_gasto', { valor: 32.5, descricao: 'Uber', categoria: 'transp', forma: 'pix', data: '2026-12-22' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(S().lanc.find(l => l.t === 'Uber').v, 32.5);
  assert.equal(loja.m.get('estado').metadata.v, 6); assert.equal(loja.m.get('estado').metadata.por, 'claude');
  r = await c.ferramenta('marcar_conta_paga', { id: 'c7', mes: '2026-12', data: '2026-12-23' });
  assert.equal(S().pagos['2026-12'].c7, '2026-12-23');
  r = await c.ferramenta('marcar_conta_paga', { id: 'zz' });
  assert.ok(r.isError);
  r = await c.ferramenta('marcar_plantao_recebido', { id: 'p1', data: '2027-01-30' });
  assert.equal(S().plt.ps[0].pagoEm, '2027-01-30'); assert.ok(S().plt.ps[0].t > 1, 'marca a hora da mudança');
  r = await c.ferramenta('lancar_plantao', { data: '2027-01-13', local: 'Hospital B', bruto: 1300, horas: 12, inicio: '07:00', tipo: 'enf' });
  assert.equal(S().plt.ps.length, 2); assert.equal(S().plt.ps[1].hi, '07:00');
  r = await c.ferramenta('alterar_dados', { mudancas: [{ caminho: 'itens/c7/v', valor: 2700 }, { caminho: 'lanc/l2', acao: 'apagar' }, { caminho: 'reserva/v', valor: 31000 }], motivo: 'teste' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(S().itens[0].v, 2700); assert.ok(!S().lanc.some(l => l.id === 'l2')); assert.equal(S().reserva.v, 31000);
  r = await c.ferramenta('alterar_dados', { mudancas: [{ caminho: 'plt/locs/l1/pass', valor: 'x' }], motivo: 'teste' });
  assert.ok(r.isError, 'senha não muda pelo conector');
  r = await c.ferramenta('alterar_dados', { mudancas: [{ caminho: '__proto__/x', valor: 1 }], motivo: 'teste' });
  assert.ok(r.isError);
  const hist = (await c.ferramenta('ver_historico')).content[0].text;
  assert.match(hist, /versão 5/);
  r = await c.ferramenta('voltar_versao', { versao: 5 });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(S().itens[0].v, 2583); assert.ok(S().lanc.some(l => l.id === 'l2'));
  assert.ok(HIST >= 10);
});

test('conector: se o app grava no meio, lê de novo e não apaga o que o app fez', async () => {
  const loja = lojaMemoria();
  await loja.set('estado', JSON.stringify(ESTADO), { metadata: { v: 5 } });
  const setOrig = loja.set.bind(loja); let uma = true;
  loja.set = async (k, d, o) => {   // na primeira gravação do Claude, o app grava antes
    if (k === 'estado' && uma && o && o.metadata && o.metadata.por === 'claude') {
      uma = false; const s = JSON.parse(loja.m.get('estado').data); s.metas.dia = 1234;
      await setOrig('estado', JSON.stringify(s), { metadata: { v: 6, por: 'app' } });
    }
    return setOrig(k, d, o);
  };
  const c = await cliente(loja);
  const r = await c.ferramenta('lancar_entrada', { valor: 500, descricao: 'Pix', data: '2026-12-22' });
  assert.ok(!r.isError, r.content[0].text);
  const S = JSON.parse(loja.m.get('estado').data);
  assert.equal(S.metas.dia, 1234); assert.equal(S.entr.length, 1);
});

test('cofre: o app em outro endereço só chama se o endereço estiver liberado', async () => {
  const loja = lojaMemoria(), h = criarCofre(loja, await sha(TOK), 'https://app.exemplo.io, https://outro.io/');
  let r = await h(new Request('https://x/api/cofre?k=estado', { method: 'OPTIONS', headers: { Origin: 'https://app.exemplo.io', 'Access-Control-Request-Method': 'PUT' } }));
  assert.equal(r.status, 204); assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://app.exemplo.io');
  assert.match(r.headers.get('Access-Control-Allow-Headers'), /X-Token/);
  r = await h(new Request('https://x/api/cofre?k=estado', { method: 'OPTIONS', headers: { Origin: 'https://mal.io' } }));
  assert.equal(r.status, 403); assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  r = await h(new Request('https://x/api/cofre?k=estado', { headers: { Origin: 'https://outro.io', 'X-Token': TOK } }));
  assert.equal(r.status, 404); assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://outro.io');
  assert.equal(r.headers.get('Access-Control-Expose-Headers'), 'X-Versao');
});
