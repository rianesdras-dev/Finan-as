// Cofre do app: o estado (JSON) e os comprovantes (cifrados no aparelho).
// Só entra quem manda o token que sai do código do app (app/sincronia.js).
// O servidor guarda apenas o hash dele, na variável COFRE_TOKEN_SHA256.
//   GET  /api/cofre?k=estado                 -> JSON (X-Versao: n) | 404
//   PUT  /api/cofre?k=estado  (X-Base: n)    -> 204 (X-Versao) | 409 versão mudou
//   GET|PUT|DELETE /api/cofre?k=c-<id>       -> comprovante (bytes cifrados)
// Todo pedido leva X-Token; sem ele, 403.
// O app pode estar noutro endereço (ex.: GitHub Pages): ORIGENS_APP lista os endereços que podem chamar o cofre.
import { getStore } from '@netlify/blobs';
import { sha, mesmoHash, ler, gravar } from '../lib/cofre.mjs';

const MAX = 25 * 1024 * 1024;
const resp = (status, corpo, extra) => new Response(corpo ?? null, { status,
  headers: Object.assign({ 'Cache-Control': 'no-store', 'Access-Control-Expose-Headers': 'X-Versao' }, extra || {}) });

export function criar(loja, hashEsperado, origens) {
  const ok = new Set(String(origens || '').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean));
  const tratar = criarSemCors(loja, hashEsperado);
  return async (req) => {
    const origem = req.headers.get('origin'), cors = origem && ok.has(origem) ? {
      'Access-Control-Allow-Origin': origem, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Token, X-Base, Content-Type', 'Access-Control-Expose-Headers': 'X-Versao', 'Access-Control-Max-Age': '86400' } : null;
    if (req.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    const r = await tratar(req);
    if (cors) for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
    return r;
  };
}

function criarSemCors(loja, hashEsperado) {
  return async (req) => {
    if (!hashEsperado) return resp(503, 'cofre não configurado');
    const token = req.headers.get('x-token') || '';
    if (!/^[a-f0-9]{64}$/.test(token) || !mesmoHash(await sha(token), hashEsperado)) return resp(403, 'código errado');
    const k = new URL(req.url).searchParams.get('k') || 'estado';

    if (k === 'estado') {
      if (req.method === 'GET') {
        const a = await ler(loja);
        if (!a) return resp(404);
        return resp(200, a.texto, { 'Content-Type': 'application/json; charset=utf-8', 'X-Versao': String(a.v) });
      }
      if (req.method !== 'PUT') return resp(405);
      const texto = await req.text();
      if (!texto || texto.length > MAX) return resp(413, 'tamanho inválido');
      let obj = null;
      try { obj = JSON.parse(texto); } catch (_) {}
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return resp(400, 'não é um estado do app');
      const r = await gravar(loja, texto, Number(req.headers.get('x-base') || 0), 'app');
      if (r.conflito) return resp(409, 'versão mudou', { 'X-Versao': String(r.v) });
      return resp(204, null, { 'X-Versao': String(r.v) });
    }

    if (!/^c-[a-z0-9_]{1,40}$/.test(k)) return resp(400, 'pedido inválido');
    const nome = 'c/' + k.slice(2);
    if (req.method === 'GET') {
      const b = await loja.get(nome, { type: 'arrayBuffer' });
      return b ? resp(200, b, { 'Content-Type': 'application/octet-stream' }) : resp(404);
    }
    if (req.method === 'DELETE') { await loja.delete(nome); return resp(204); }
    if (req.method !== 'PUT') return resp(405);
    const corpo = await req.arrayBuffer();
    if (!corpo.byteLength || corpo.byteLength > MAX) return resp(413, 'tamanho inválido');
    await loja.set(nome, corpo);
    return resp(204);
  };
}

export default async (req) => criar(getStore({ name: 'cofre', consistency: 'strong' }), Netlify.env.get('COFRE_TOKEN_SHA256'), Netlify.env.get('ORIGENS_APP'))(req);
export const config = { path: '/api/cofre', rateLimit: { windowSize: 60, windowLimit: 200, aggregateBy: ['ip', 'domain'] } };
