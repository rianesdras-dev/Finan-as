// Cofre: guarda o estado do app (um JSON) no Netlify Blobs, com versão.
// O app (functions/cofre.mjs) e o conector do Claude (functions/mcp.mjs) leem e gravam aqui.
// Cada gravação guarda a versão anterior em hist/<n> (as últimas HIST), para dar para voltar atrás.
import { timingSafeEqual } from 'node:crypto';

export const HIST = 40;
const CHAVE = 'estado';

export async function sha(texto) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(texto)));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

// compara dois hashes em tempo constante (nunca aceita vazio)
export function mesmoHash(a, b) {
  const x = Buffer.from(String(a || '').toLowerCase()), y = Buffer.from(String(b || '').toLowerCase());
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

export async function ler(loja) {
  const r = await loja.getWithMetadata(CHAVE, { type: 'text' });
  if (!r || r.data == null) return null;
  const m = r.metadata || {};
  return { texto: r.data, v: +m.v || 0, em: m.em || null, por: m.por || null, etag: r.etag };
}

// grava se ninguém gravou desde `base`; devolve { v } ou { conflito: true, v }
export async function gravar(loja, texto, base, por) {
  const atual = await ler(loja);
  const v = atual ? atual.v : 0;
  if (Number(base) !== v) return { conflito: true, v };
  const meta = { v: v + 1, em: new Date().toISOString(), por: por || 'app' };
  const r = await loja.set(CHAVE, texto, atual && atual.etag ? { metadata: meta, onlyIfMatch: atual.etag } : atual ? { metadata: meta } : { metadata: meta, onlyIfNew: true });
  if (r && r.modified === false) return { conflito: true, v };
  if (atual) await loja.set('hist/' + (atual.v % HIST), atual.texto, { metadata: { v: atual.v, em: atual.em, por: atual.por } });
  return { v: v + 1 };
}

export async function historico(loja) {
  const out = [];
  for (let i = 0; i < HIST; i++) {
    const m = await loja.getMetadata('hist/' + i);
    if (m && m.metadata && m.metadata.v) out.push({ v: m.metadata.v, em: m.metadata.em || null, por: m.metadata.por || null });
  }
  return out.sort((a, b) => b.v - a.v);
}

export async function lerVersao(loja, v) {
  const r = await loja.getWithMetadata('hist/' + (Number(v) % HIST), { type: 'text' });
  if (!r || !r.metadata || +r.metadata.v !== Number(v)) return null;
  return r.data;
}
