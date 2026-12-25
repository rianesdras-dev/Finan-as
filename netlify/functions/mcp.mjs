// Conector do Claude para o Financeiro (MCP por HTTP, sem sessão).
// O endereço leva um segredo: /mcp/<segredo>. O servidor guarda só o hash dele (MCP_SEGREDO_SHA256).
// Lê e grava o mesmo cofre do app (lib/cofre.mjs); o celular pega as mudanças na próxima sincronização.
import { getStore } from '@netlify/blobs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { sha, mesmoHash, ler, gravar, historico, lerVersao } from '../lib/cofre.mjs';
import * as F from '../lib/ferramentas.mjs';

const texto = t => ({ content: [{ type: 'text', text: t }] });
const erro = e => ({ content: [{ type: 'text', text: 'Não deu: ' + ((e && e.message) || e) }], isError: true });

async function estado(loja) {
  const a = await ler(loja);
  if (!a) throw new Error('O cofre ainda está vazio: abra o app no celular e conecte com o código.');
  return { a, S: JSON.parse(a.texto) };
}
// lê, muda e grava; se o celular gravou no meio, tenta de novo
async function mudar(loja, fn) {
  for (let i = 0; i < 4; i++) {
    const { a, S } = await estado(loja);
    const msg = fn(S);
    const r = await gravar(loja, JSON.stringify(S), a.v, 'claude');
    if (!r.conflito) { console.info('claude mudou o cofre:', msg); return msg + '\n(O celular recebe na próxima vez que abrir o app com internet.)'; }
  }
  throw new Error('O app estava gravando ao mesmo tempo. Tente de novo.');
}

export function montar(loja) {
  const s = new McpServer({ name: 'financeiro', version: '1.0.0' }, {
    instructions: 'Finanças pessoais do usuário (Brasil, reais). Comece por ver_resumo. Valores em R$; datas AAAA-MM-DD; mês AAAA-MM. ' +
      'Antes de mudar algo que não foi pedido com clareza, confirme com o usuário. Logins e senhas dos locais de plantão nunca aparecem aqui.',
  });
  const ro = { readOnlyHint: true, openWorldHint: false }, rw = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  s.registerTool('ver_resumo', { title: 'Ver resumo', annotations: ro,
    description: 'Resumo de hoje: conta corrente, reserva, contas do mês (pagas e a pagar, com ids), entradas, gastos do mês por envelope contra as metas, plantões a receber e últimos gastos. Use primeiro.',
    inputSchema: {} }, async () => { try { return texto(F.resumo((await estado(loja)).S)); } catch (e) { return erro(e); } });

  s.registerTool('ler_dados', { title: 'Ler dados', annotations: ro,
    description: 'Lê uma parte do estado do app em JSON. itens = contas fixas, entradas fixas e parcelas do cartão (tipo conta|entrada|cartao|mae; v valor; dia; de/ate ou n parcelas; hist mudanças de valor). pagos = {mês: {id: data}}. lanc = gastos {id,d,v,c categoria,f forma,t descrição}. entr = entradas recebidas. plt = plantões {cfg, ps, locs}. Com mes (AAAA-MM), filtra o que é por mês.',
    inputSchema: { parte: z.enum(F.PARTES).describe('Qual parte ler'), mes: z.string().optional().describe('AAAA-MM, opcional') } },
    async ({ parte, mes }) => { try { return texto(JSON.stringify(F.lerParte((await estado(loja)).S, parte, mes), null, 1)); } catch (e) { return erro(e); } });

  s.registerTool('lancar_gasto', { title: 'Lançar gasto', annotations: rw,
    description: 'Registra um gasto do dia a dia (não uma conta fixa). Valor positivo é gasto; negativo é estorno.',
    inputSchema: { valor: z.number().describe('Em reais, ex.: 32.5'), descricao: z.string().optional(),
      categoria: z.enum(Object.keys(F.CATS)).describe('comida = comida fora; mercado; role = rolê; transp = transporte; diaria = dia a dia; compras; saude; outros'),
      forma: z.enum(Object.keys(F.FORMAS)).describe('cartao = crédito (entra na fatura); pix = Pix ou débito; mae = cartão da mãe'),
      data: z.string().optional().describe('AAAA-MM-DD; padrão hoje') } },
    async a => { try { return texto(await mudar(loja, S => F.lancarGasto(S, a))); } catch (e) { return erro(e); } });

  s.registerTool('lancar_entrada', { title: 'Registrar entrada', annotations: rw,
    description: 'Registra um dinheiro que entrou na conta (Pix recebido, pagamento). Plantão recebido: use marcar_plantao_recebido.',
    inputSchema: { valor: z.number(), descricao: z.string(), data: z.string().optional().describe('AAAA-MM-DD; padrão hoje') } },
    async a => { try { return texto(await mudar(loja, S => F.lancarEntrada(S, a))); } catch (e) { return erro(e); } });

  s.registerTool('marcar_conta_paga', { title: 'Marcar conta paga', annotations: rw,
    description: 'Marca uma conta fixa do mês (ou a fatura do cartão, id "fatura") como paga, ou uma entrada fixa como recebida. Ids em ver_resumo. desfazer=true volta para a pagar.',
    inputSchema: { id: z.string(), mes: z.string().optional().describe('AAAA-MM; padrão o mês atual'), data: z.string().optional().describe('AAAA-MM-DD do pagamento; padrão hoje'), desfazer: z.boolean().optional() } },
    async a => { try { return texto(await mudar(loja, S => F.marcarPago(S, a))); } catch (e) { return erro(e); } });

  s.registerTool('lancar_plantao', { title: 'Lançar plantão', annotations: rw,
    description: 'Anota um plantão. bruto = valor combinado antes do imposto. Sem recebe_em, o app estima pela regra do local ou pelo prazo padrão.',
    inputSchema: { data: z.string().describe('AAAA-MM-DD'), local: z.string(), bruto: z.number(), horas: z.number().optional(),
      inicio: z.string().optional().describe('HH:MM'), tipo: z.enum(['enf', 'psa', 'rem', 'outro']).optional().describe('enf = enfermaria; psa = pronto-socorro; rem = remoção'),
      contrato: z.enum(['PJ', 'PF', 'Outro']).optional().describe('padrão PJ'), recebe_em: z.string().optional().describe('AAAA-MM-DD'),
      confirmado: z.boolean().optional().describe('false = só uma possibilidade'), notas: z.string().optional() } },
    async a => { try { return texto(await mudar(loja, S => F.lancarPlantao(S, a))); } catch (e) { return erro(e); } });

  s.registerTool('marcar_plantao_recebido', { title: 'Plantão recebido', annotations: rw,
    description: 'Marca um plantão como recebido (ids em ver_resumo). desfazer=true volta para a receber.',
    inputSchema: { id: z.string(), data: z.string().optional().describe('AAAA-MM-DD; padrão hoje'), desfazer: z.boolean().optional() } },
    async a => { try { return texto(await mudar(loja, S => F.plantaoRecebido(S, a))); } catch (e) { return erro(e); } });

  s.registerTool('alterar_dados', { title: 'Alterar dados', annotations: Object.assign({}, rw, { destructiveHint: true }),
    description: 'Muda qualquer parte do estado, para o que as outras ferramentas não cobrem (valor de uma conta, reserva, saldo, metas, apagar um gasto). Caminho com /, e numa lista use o id do registro: "itens/c7/v", "reserva", "lanc/ab12cd34", "metas/dia". acao: definir (padrão), apagar, adicionar (põe no fim de uma lista). Leia antes com ler_dados e confirme com o usuário antes de apagar.',
    inputSchema: { mudancas: z.array(z.object({ caminho: z.string(), acao: z.enum(['definir', 'apagar', 'adicionar']).optional(), valor: z.any().optional() })).min(1).max(30),
      motivo: z.string().describe('Uma frase: o que e por quê') } },
    async ({ mudancas, motivo }) => { try { return texto(await mudar(loja, S => F.alterar(S, mudancas) + ' Motivo: ' + motivo)); } catch (e) { return erro(e); } });

  s.registerTool('ver_historico', { title: 'Ver versões anteriores', annotations: ro,
    description: 'Lista as últimas versões gravadas no cofre (quem gravou: app ou claude, e quando), para desfazer uma mudança errada.',
    inputSchema: {} }, async () => { try {
      const a = await ler(loja), h = await historico(loja);
      return texto([a ? `Atual: versão ${a.v}, ${a.em} (${a.por})` : 'Cofre vazio.', ...h.map(x => `- versão ${x.v}: ${x.em} (${x.por})`)].join('\n'));
    } catch (e) { return erro(e); } });

  s.registerTool('voltar_versao', { title: 'Voltar a uma versão', annotations: Object.assign({}, rw, { destructiveHint: true }),
    description: 'Volta o cofre a uma versão anterior (de ver_historico). Desfaz tudo o que veio depois, inclusive o que foi feito no celular. Confirme com o usuário antes.',
    inputSchema: { versao: z.number().int() } }, async ({ versao }) => { try {
      const t = await lerVersao(loja, versao);
      if (!t) throw new Error('Essa versão não está mais guardada.');
      const a = await ler(loja), r = await gravar(loja, t, a ? a.v : 0, 'claude');
      if (r.conflito) throw new Error('O app gravou ao mesmo tempo. Tente de novo.');
      return texto(`Voltei para a versão ${versao} (agora é a versão ${r.v}).`);
    } catch (e) { return erro(e); } });

  return s;
}

export function criar(loja, hashEsperado) {
  return async (req, segredo) => {
    if (!hashEsperado || !segredo || !mesmoHash(await sha(segredo), hashEsperado)) return new Response('Não encontrado', { status: 404 });
    if (req.method !== 'POST') return new Response('Use POST', { status: 405, headers: { Allow: 'POST' } });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await montar(loja).connect(transport);
    return transport.handleRequest(req);
  };
}

export default async (req, context) => criar(getStore({ name: 'cofre', consistency: 'strong' }), Netlify.env.get('MCP_SEGREDO_SHA256'))(req, context.params && context.params.segredo);
export const config = { path: '/mcp/:segredo', rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ['ip', 'domain'] } };
