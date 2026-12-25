"""Gera a versão do app para publicar como página do Claude (claude.ai).

O Claude monta o <head> sozinho, então tiro o esqueleto (doctype, html, head,
body e as metas de PWA) e deixo o resto igual. Os .js vão junto como arquivos.
Uso: python3 ferramentas/pagina-claude.py <pasta-de-saída>
"""
import pathlib, re, shutil, sys

raiz = pathlib.Path(__file__).resolve().parent.parent / 'app'
saida = pathlib.Path(sys.argv[1]); saida.mkdir(parents=True, exist_ok=True)
html = (raiz / 'index.html').read_text(encoding='utf-8')

inicio = html.index('<style>')
fontes = re.search(r'<link rel="stylesheet" href="https://fonts\.googleapis\.com[^>]*>', html).group(0)
cabeca = ('<title>Financeiro Rian</title>\n'
  '<meta name="claude:search" content="App pessoal de finanças em português para acompanhar a reserva, as contas do mês, os cartões e os plantões médicos. '
  'Mostra quanto dá para gastar, quando tirar dinheiro da reserva e quanto cai na conta em cada mês. '
  'Visual verde-azulado com cartões arredondados e um calendário colorido. Parecido com um controle de gastos ou planilha de orçamento.">\n'
  '<meta name="claude:viewport-fit-sides" content="cover">\n') + fontes + '\n'
# Endereço do app novo (opcional): python3 ferramentas/pagina-claude.py SAIDA https://…  → o Painel avisa que mudou
if len(sys.argv) > 2 and sys.argv[2].startswith('https://'):
  cabeca += '<meta name="financeiro:app-novo" content="' + sys.argv[2].replace('"', '') + '">\n'
html = cabeca + html[inicio:]
# Na página do Claude a própria página já recua a barra do sistema do celular: o topo não soma esse
# recuo de novo, só gruda logo abaixo dela, e uma faixa fixa cobre o que rola por trás.
alvo = '--topo-t:var(--safe-t); --topo-top:0px;'
assert alvo in html
html = html.replace(alvo, '--topo-t:0px; --topo-top:env(safe-area-inset-top,0px);')
html = html.replace('</style>', 'body::before{content:"";position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);z-index:35;background:var(--band)}\n</style>', 1)
html = html.replace('</head>\n<body>\n', '\n').replace('</body>\n</html>', '')
assert '<head>' not in html and '<body>' not in html and '<html' not in html.lower()

(saida / 'index.html').write_text(html, encoding='utf-8')
for js in ['extrato.js', 'conferencia.js', 'comprovantes.js', 'agenda.js', 'premissas.js', 'caixa.js', 'plantoes.js', 'sincronia.js', 'nuvem-claude.js']:
    shutil.copy(raiz / js, saida / js)
print('ok', saida)
