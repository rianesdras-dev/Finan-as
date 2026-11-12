# Financeiro

App de finanças pessoais em um arquivo só (`index.html`), feito a partir da planilha
“Organização Financeira”. Funciona no celular, sem internet, e pode ser instalado na
tela de início.

## O que tem

- **Painel (entrada):** em blocos. **Agora** (o que fazer e decidir, num lugar só); a
  **reserva** hoje e no fim de cada um dos próximos 3 meses, com o piso e quanto fica
  **livre para aproveitar**; **Este mês** (quanto dá pra gastar hoje com os envelopes,
  contas a pagar, quando tirar da reserva, para onde foi o dinheiro); **Próximos meses**
  (quando cai o primeiro dinheiro de plantão e o efeito mês a mês); e **Mais** (cartão,
  objetivos, últimos gastos). No computador vira duas colunas.
- **+ (lançar):** valor no teclado, categoria e forma de pagamento. No cartão, dá pra
  escolher **à vista ou 2x…12x**: parcelado vira parcela do cartão (fora dos envelopes).
- **Extrato do banco:** escolha o arquivo exportado pelo banco (OFX, CSV, PDF) ou cole o
  texto. O app separa cada transação: gasto (com categoria), conta do plano paga, fatura
  paga, parcelamento novo, entrada, ou fica de fora (assinaturas e parcelas que já estão
  no plano, transferências entre contas, aplicações/resgates, o que já foi lançado à
  mão, o que já foi importado antes). Dá pra trocar a categoria tocando no item, e o app
  **aprende** para os próximos extratos. O leitor fica em `app/extrato.js` (testes em
  `testes/`, rodar com `node --test testes/`).
- **Mês › Plano e contas:** o plano do mês como na planilha (entradas + plantões −
  contas − cartão − metas − pagamentos únicos = vai para a reserva ou sai dela), a lista
  de contas com “pago” e as entradas. Um valor pode mudar só num mês ou daquele mês em
  diante.
- **Mês › Gastos:** o mês por envelope e por categoria, onde mais gastou, assinaturas
  encontradas, o que entrou de verdade e a lista por dia.
- **Cartões:** a fatura do mês com “paga”, cada parcelamento com k/n, quanto falta e
  quando acaba, quanto ainda falta pagar em parcelas, assinaturas, próximas faturas e o
  cartão da mãe. Com os dias de fechamento e vencimento (Ajustes), cada compra cai na
  fatura certa.
- **Futuro:** reserva no fim de cada mês por 12 meses com a linha do piso, comparação
  com e sem plantões, até quando a reserva dura, o que muda mês a mês, tabela, objetivos
  com o mês de pagar cada item (entram na previsão) e “Posso gastar isso?”.

- **Previsão da reserva:** soma o **rendimento** (percentual do CDI, já sem o imposto de
  renda; as taxas ficam em Ajustes e a conta em `app/premissas.js`). Com o saldo da conta
  corrente informado, o mês atual parte do **saldo de hoje** e do que ainda falta entrar e
  sair, em vez do plano do mês inteiro. Mostra também como fica **se o dinheiro marcado
  como incerto não vier**. Contas de **uma vez por ano** (anuidade, IPVA) entram só no
  mês delas. Se o mês passado ficou bem acima das metas, o app pergunta se a previsão deve
  usar o gasto real. Teste: `node testes/projecao.browser.mjs`.

O cartão da mãe é um envelope à parte, que ela paga: não entra como receita, porque esse
dinheiro não sobra para a reserva.

- **Feito para TDAH:** no topo do painel, o cartão **Agora** mostra só o próximo passo
  (no máximo 3, cada um com um botão); **revisão de 5 minutos** guiada, um passo por
  tela, contando semanas seguidas; lista **Quero comprar** com espera de 48 h;
  comemoração ao pagar; lembretes no calendário do celular (.ics).
- **Conferir a fatura:** escolha a fatura (CSV, OFX, PDF). O app (`conferencia.js`)
  casa cada cobrança com as assinaturas e parcelas do plano e com o que você lançou, e
  só pergunta o que precisa, um cartão por vez: duplicadas, cobranças que você não
  reconhece (vão para “pra contestar”), assinatura que subiu de preço, assinatura ou
  parcelamento novo, o que estava no plano e não veio, e se o total impresso bate.
- **Comprovantes:** ao marcar uma conta como paga, “📎 comprovante” guarda a foto ou o
  PDF (`comprovantes.js`, IndexedDB, só no celular). O app lê valor e data do PDF e
  sugere de qual conta é. No Android dá pra “Compartilhar › Financeiro” direto do app
  do banco. Backup de todos em .zip.
- **Privado:** cadeado com PIN, modo discreto (o 👁 esconde os valores), fora do Google.

- **Celular e computador:** Ajustes › “Usar no celular e no computador” › Ligar. Aparece um
  link/QR e um código; abra no outro aparelho e pronto, os dois ficam iguais (inclusive
  comprovantes). Tudo é **criptografado no aparelho** com o código (`app/sincronia.js`);
  a função `netlify/functions/sync.mjs` guarda só bytes cifrados no Netlify Blobs.
- **Editar em tabela:** Mês › “✎ Editar tudo em tabela” (ou Ajustes): contas, cartão,
  entradas e gastos em linhas, como na planilha; muda na hora. No computador a tela fica
  larga, em duas colunas.

## Dados

Ficam só no aparelho (localStorage). **Nenhum dado pessoal está no código**: o site é
público, então os dados entram por importação.

- **Importar:** na primeira tela, “Importar meus dados” (arquivo `.json`), ou abrir o
  link `…/#importar=…`. A parte depois do `#` não é enviada ao servidor, e o app limpa
  o endereço depois de importar.
- **Backup:** Ajustes › Exportar backup (.json). Também exporta os gastos em `.csv`
  para abrir na planilha.
- Se a versão anterior do app estiver no mesmo endereço, os lançamentos reais dela
  (não os de exemplo) são aproveitados.

## Publicar no Netlify

O app é estático; não tem build.

- **Pelo GitHub (atualiza sozinho a cada push):** no Netlify, *Site configuration ›
  Build & deploy › Link repository*, escolha este repositório e o branch `main`. O
  `netlify.toml` já diz para publicar a pasta `app/` (sem build).
- **Arrastando:** em *Deploys*, arraste a pasta `app` inteira. *Assim a sincronização
  não funciona* (a função só é publicada pelo GitHub).

## Pastas

- `app/` — o site (é só isso que vai para o Netlify).
- `testes/` — testes do leitor de extratos, com extratos sintéticos de vários bancos.

Este repositório é público: nunca coloque aqui o backup `.json` do app nem extratos
reais (o `.gitignore` já ignora arquivos `.json`).

O arquivo `app/_headers` faz o `index.html` e o `sw.js` nunca ficarem presos em cache.
