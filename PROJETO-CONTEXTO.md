# Projeto: Painel de Tesouraria — IASD Curicica

> Última atualização: 27/12/2026. Este arquivo existe pra qualquer sessão futura (Claude
> ou outra pessoa) entender rápido o que é o projeto, como foi construído e por quê —
> sem depender do histórico de conversa. Sempre que uma mudança relevante for feita,
> vale atualizar este arquivo junto. **Decisão do usuário (27/12/2026): este arquivo passa a ser versionado no Git** (antes ficava só local, no `.gitignore`). O repositório é público — não colocar aqui senhas, chaves secretas (service key) nem dados pessoais.


## O que é

Sistema que lê exportações do ACMS (portal de gestão da igreja), sincroniza
automaticamente com um banco na nuvem (Supabase) e mostra tudo num painel web
protegido por login, hospedado no GitHub Pages, acessível de qualquer dispositivo.
Hoje o usuário (David) atua como tesoureiro da igreja e usa o painel pra acompanhar
entradas/saídas, saúde financeira por departamento, despesas e fidelidade dos
dizimistas.

## Arquitetura — três peças

```
IASD - Curicica_painel/          (repositório Git + GitHub: dclaus23/IASD---Curicica_painel)
├── etl/                          ← o "vigia": watcher Node.js + parser
│   ├── watcher.js                   fica de olho numa pasta do ACMS, detecta arquivos
│   │                                 novos PELO FORMATO DAS COLUNAS (não pelo nome do
│   │                                 arquivo nem da pasta), processa e grava no Supabase
│   ├── parse.js                     toda a lógica de leitura dos tipos de arquivo ACMS
│   ├── install-service.js /         instala/remove o Serviço do Windows
│   │   uninstall-service.js         ("IASD-Curicica", via node-windows) — liga sozinho
│   │                                 com o PC, sem precisar terminal aberto
│   └── .env                         WATCH_FOLDER, SUPABASE_URL, SUPABASE_SERVICE_KEY
│                                     (chave secreta — NUNCA vai pro Git; ver seção
│                                     Segurança)
├── docs/
│   └── index.html                ← o painel inteiro: HTML+CSS+JS num arquivo só,
│                                    Chart.js + chartjs-plugin-datalabels embutidos
│                                    (sem CDN em runtime, exceto o leitor de Excel da
│                                    aba Importar, baixado no 1º uso — ver página 7),
│                                    publicado via GitHub Pages
│                                    (Settings → Pages → branch main, pasta /docs)
└── supabase/
    └── 01_supabase_schema.sql    ← schema de referência (⚠ ficou desatualizado — ver
                                     Pendências)
```

A pasta de origem dos arquivos do ACMS é **separada** do repositório, em
`...\QlikSense\ACMS - Relatórios\`, organizada em subpastas por tipo de relatório
(ver tabela abaixo). O nome da subpasta é só organização humana — o vigia reconhece
o tipo de arquivo pelo cabeçalho das colunas, então um arquivo funciona em qualquer
subpasta vigiada.

Existe uma pasta antiga, `IASD - Curicica_Projeto`, de antes da reorganização num
repositório só — já não tem função nenhuma hoje (o vigia, o schema e o painel foram
todos migrados pra dentro de `IASD - Curicica_painel`). Fica a critério do usuário
apagá-la quando quiser (ver Pendências).

## Fontes de dados do ACMS

| Pasta (organização livre) | Detecção (colunas no cabeçalho) | Tipo interno | O que alimenta |
|---|---|---|---|
| Departamento da Tesouraria - Saldos Departamento | `DEPARTMENT CODE` + `Nome` | `department` | `monthly_data.departments[]` (por mês) |
| Financeiro - Resumo Mensal | `Dados de Grupo` + `Nome da Categoria` | `treasury` | `monthly_data.categoriaRows`, `.entrada`, `.saida` |
| Saídas - Despesas | `Tipo de Despesa` + `Conferidas` | `despesas` | `monthly_data.despesasLancamentos[]`, `.despesasCategorias[]`, `.despesasConferencia` |
| Fidelidade - Extrato do Dizimista e Ofertante | `DONOR PERSON ID` + `IS FAMILY GIVING` | `fidelidade` | `monthly_data.doadores` (contagens, totais, `dizimistasList[]` com lançamento a lançamento) |
| Entradas - Dízimos e Oferta 7me | `Nome dizimista e ofertante` + `PAYMENT TYPE NAME` | `7me` | `monthly_data.dizimistas7me` — **sincronizado mas não usado em nenhuma tela** (ver Decisões) |
| Fidelidade - Fidelidade da Igreja *(novo, out/2026)* | `MEMBER NAME` + `OCCUPATION NAME` | `fidelidade_igreja` | `app_settings.fidelidade_pessoas` — não é por mês, é foto atual da congregação (cargo/idade) |

## Supabase

Projeto `iasd-curicica` (ID `lkonedutfbilywcordgt`). Duas tabelas:

- **`monthly_data`** — `month_key` (texto, PK, formato `AAAA-MM`), `data` (jsonb com
  tudo daquele mês: `entrada`, `saida`, `categoriaRows`, `departments[]`,
  `despesasLancamentos[]`, `despesasCategorias[]`, `despesasConferencia`,
  `doadores{...}`, `dizimistas7me`), `updated_at`.
- **`app_settings`** (linha única, `id=1`) — configurações globais, não por mês:
  `category_registry`, `category_filters`, `category_percentages`,
  `category_percentages_fidelidade` (classificação e % de rateio Igreja/Associação
  por categoria, editáveis do próprio painel), `despesas_classificacao` (Fixo/
  Parcela/Pontual/Excluir por lançamento de despesa), `fidelidade_pessoas` (cargo/
  idade por pessoa, vindo do arquivo Fidelidade da Igreja).

### Segurança

- **RLS restrita a `authenticated`** nas 3 policies (`public read monthly_data`,
  `public read app_settings`, `public update app_settings`) — antes era `public`
  (qualquer um com a chave anon lia tudo sem senha), migrado em 10/2026.
  - Nota técnica: `DROP POLICY` trava/expira (timeout de 180s) quando rodado via MCP
    do Supabase, mesmo sem lock real no banco — aparentemente a ferramenta espera uma
    confirmação que nunca chega em contexto não-interativo. Pra trocar o role de uma
    policy existente, usar `ALTER POLICY "<nome>" ON <tabela> TO authenticated;` (não
    destrutivo) em vez de `DROP POLICY` + `CREATE POLICY`.
- **Login real via Supabase Auth** (REST puro, sem SDK) — overlay de login no painel,
  `access_token`/`refresh_token` guardados em `localStorage` (`iasd_auth_session`),
  renovação automática de sessão. A conta de acesso foi criada manualmente pelo
  usuário no Dashboard do Supabase (Authentication → Users) — **a sessão de IA nunca
  cria nem sabe a senha**, por design.
- **Gravação pelo navegador** *(12/2026)*: `monthly_data` ganhou policies de
  INSERT e UPDATE para `authenticated` (migração `monthly_data_write_authenticated`),
  necessárias pra aba Importar. Continua sem nenhum acesso público; a chave anon sozinha
  não grava nem lê nada — só a sessão logada.
- **`etl/.env`** (contém a `SUPABASE_SERVICE_KEY`, que tem acesso total) nunca deve
  passar pela sessão de nuvem (nem stage, nem commit) — o usuário copia manualmente
  via Explorer quando precisa.

## Páginas do painel

### 1. Entradas x Saídas
Resumo financeiro do mês selecionado: KPIs (Entradas/Saídas com comparação ao mês
anterior), tabela de categorias do resumo financeiro com classificação editável
(Entrada / Saída / Excluir) + um campo **% Igreja** por categoria (ex.: "Ofertas |
Pacto" costuma ficar 60% igreja / 40% Associação — multiplica o valor antes de somar
em Entradas), gráfico mensal do ano corrente, tabela de detalhe mensal completo.

- **A classificação ("Considerar como") é global por código de categoria, não por
  mês/ano** — `category_filters`/`category_percentages` em `app_settings` são
  indexados pelo `codigo` da categoria do ACMS (estável mesmo quando o nome muda,
  ex.: código 39 passou de "Anjos da Esperança TV Novo Tempo" pra "TV Novo Tempo"
  em jun/2026 sem quebrar nada). Por isso classificar uma categoria vale
  retroativamente pra **todo** mês já carregado, inclusive anos anteriores — não é
  preciso reclassificar ano a ano. O seletor de mês no topo da página já lista
  qualquer mês carregado (não só o ano corrente), então dá pra conferir isso
  trocando pra um mês antigo e olhando a mesma tabela de Categorias.
- **Indicador "⚙ automático"** (10/2026): quando aparece um código de categoria
  novo no ACMS que ainda não tem classificação manual salva, a linha cai no
  heurístico automático (`suggestClassification` — por grupo: 1=Entrada,
  2=Saída, com exceções tipo Dízimo/Missão que viram Excluir) e exibe um selo
  "⚙ automático" ao lado do combo "Considerar como", mais um aviso no topo da
  tabela contando quantas categorias estão nessa situação. Basta escolher uma
  opção no combo (mesmo repetindo a sugerida) pra confirmar e o selo some — isso
  grava a classificação em `category_filters` e passa a valer pra sempre (todos
  os meses, presentes e futuros) até ser trocada manualmente.

### 2. Departamentos
Tabela "Visão por Departamento" (Saldo Inicial → Saldo Final, Oferta Direta/
Distribuída, Despesas, Adiantamento, Transferências, Estorno, Depósitos
Identificados, Variação %) do mês selecionado. Mais 3 gráficos (adicionados em
10/2026):
- **Saldo Final — Evolução Mensal**: soma de todos os departamentos, mês a mês,
  sempre com todos os meses já carregados na base (não respeita o seletor de mês —
  é uma visão geral da saúde financeira ao longo do tempo).
- **Top Departamentos — Oferta Direta** e **— Despesas**: ranking horizontal com
  botão Top 5/10/15, do mês selecionado. Despesas vêm **negativas** no banco — o
  ranking ordena e exibe pelo valor absoluto pra mostrar corretamente quem mais
  gastou.

### 3. Despesas
Tabela de lançamentos do mês selecionado, com KPI de despesas totais (comparação
mês anterior). Cada lançamento tem um combo de **classificação** (Fixo / Parcela /
Pontual / Excluir) — a escolha é sugerida automaticamente por padrão Empresa+
Categoria (propagação cronológica: se "Ola Fibra" foi classificada como Fixo uma
vez, próximos lançamentos dela entram sugeridos como Fixo, mas editáveis). 3 KPIs
(Fixo/Parcela/Pontual) somam só os lançamentos daquele tipo no mês, comparando com
o mês anterior; **Excluir** tira o lançamento da soma dos 3.
- Lançamento de despesa não tem ID único no ACMS ("Número" pode repetir entre
  fornecedores/meses) — a chave interna usada é composta: `data + numero + empresa
  + valor`.

**Despesas Mês a Mês** *(nova, 12/2026)*: seção abaixo dos lançamentos do mês,
focada em comparar gasto mês a mês (não fica presa ao mês único selecionado no
topo da aba). Filtros: Ano (dropdown; "Todos" = base inteira, não soma anos —
cada AAAA-MM continua separado) + Mês Anterior / Mês Atual (dois selects,
default = últimos 2 meses disponíveis no ano filtrado).
- Casa um lançamento de um mês com o "mesmo" lançamento recorrente do outro mês
  pela chave `Departamento + Categoria + Empresa` (normalizada) — não usa
  Descrição/NF porque esses mudam todo mês nas contas recorrentes (água, taxas
  bancárias etc.). Função `despMMKey()`.
- Colunas: Departamento | Categoria | Descrição | Tipo | Empresa | Valor Mês
  Anterior | Valor Mês Atual | Variação. Quando há mais de 1 lançamento casado
  na mesma chave/mês, soma os valores e a Descrição vira "N lançamentos"; com 1
  só, mostra a descrição real.
- Item que só existe em um dos dois meses aparece com "—" do lado que falta e
  "Novo" ou "Não repetiu" na coluna Variação (sem calcular %).
- **Toggle Dual | Todos os Meses**: "Todos os Meses" vira um pivot (uma coluna por
  mês do Ano filtrado + Total); respeita o filtro de Ano.
- **Filtros por dimensão estilo Qlik** (Departamento, Categoria, Tipo, Empresa): caixas
  fechadas que abrem ao clicar, com seleção associativa — escolher um valor numa
  dimensão restringe as opções das outras (ex.: Zeladoria → Tipo só mostra "Folha
  Pgto."). Cada dimensão calcula suas opções com os filtros das OUTRAS três
  (`despMMLancFiltradoExceto`); `despMMPassaFiltro()` aplica os quatro à tabela.
  Botões "Limpar filtros" e "Exportar" (CSV com `;`, BOM, da vista e filtros atuais).
- Funções: `renderDespMMFiltros()` (popula Ano/Mês Anterior/Mês Atual, preserva
  seleção válida), `renderDespMMFiltrosDimensao()`, `computeDespMMRows()`,
  `computeDespMMPivotRows()`, `renderDespMM()`, `exportDespMMCSV()`.
- Replicar o modelo de filtro nas outras abas está em aberto: o usuário vai decidir
  quais páginas/tabelas realmente precisam (o componente hoje é específico da tabela
  de despesas; precisaria ser generalizado).

### 4. Dízimo/Oferta
Gráfico de dizimistas/ofertantes mensais, tabela de valores por categoria (com %
configurável de rateio), e a tabela **"Fidelidade dos Dizimistas — últimos 12
meses"** (a feature mais trabalhada do projeto — ver histórico de decisões abaixo):

- Baseada **só** no extrato de Fidelidade, categoria "Dízimo" — decisão explícita de
  não cruzar mais com o 7Me (misturava dízimo e oferta avulsa no mesmo valor).
- **Janela móvel de 12 meses**, ancorada por um seletor "Até o mês" (padrão: o mês
  mais recente carregado). Escolher set/2026 mostra out/2025 a set/2026.
- **Roster**: todo mundo que já apareceu dizimando em QUALQUER mês de todo o
  histórico carregado entra na lista — quem não dizimou dentro da janela atual
  aparece com "0 vezes" (não desaparece), pra não esconder quem parou de dizimar.
- Colunas: Nome | **+** (detalhe) | Cargo | Idade | Qtde. de Vezes Dizimadas | Faixa
  (0 / 1 a 3 / 4 a 6 / 7 ou mais) | Total Dízimo no período (com botão-olho pra
  ocultar em apresentações — export CSV sempre inclui) | Primeiro–Último Dízimo.
  - **Qtde. de Vezes Dizimadas conta por lançamento (data), não por mês com
    atividade** — quem dizima 2x no mesmo mês conta como 2, não como 1 (corrigido em
    10/2026, ver Changelog item 8). O teto do filtro Qtde. acompanha o maior valor
    real encontrado nas linhas, não um número fixo.
- **Cargo/Idade** vêm do arquivo separado "Fidelidade da Igreja", cruzados pelo nome
  normalizado — só enriquecem quem já está no roster, nunca adicionam gente nova.
- Filtros: nome (texto), cargo (texto), idade (mín./máx.), quantidade (exato),
  faixa.
- Botão **+** abre um modal com o detalhe de cada dízimo individual da pessoa
  (Data + Valor, um lançamento por linha, não mais agregado por mês) dentro da
  janela em exibição.
- Exportação para Excel/CSV com todas as colunas.

### 5. Prestação de Contas *(nova, 11/2026)*
Página pensada pra ser aberta direto na reunião em que o tesoureiro presta contas
à igreja (evento periódico, poucas vezes por ano) — tem seletor de **período**
(De/Até, dois seletores de mês) **independente** das outras 4 abas (que continuam
com seletor de mês único):

- **KPIs do período**: Saldo Inicial (departamentos, primeiro mês do período com
  dado), Entradas do Período, Despesas do Período, Saldo Final (departamentos,
  último mês com dado), Adiantamentos Pendentes (último mês), Saldo do Período
  (Entradas − Despesas, visão de caixa pura do intervalo). (Rótulos encurtados em
  11/2026 — "Total Entradas do Período" quebrava feio em 2 linhas no card.)
- **Fidelidade no Período** (Dízimo e Pacto/Ofertas em blocos separados — uma
  pessoa pode aparecer nos dois): quantos meses do período a pessoa contribuiu,
  bucketizado em "metade ou mais dos meses" / "menos da metade" / "não
  contribuiu" (generaliza o "8 a 12 / 1 a 7 / zero" do relatório original de
  Prestação de Contas, pensado pra uma janela fixa de 12 meses — aqui o corte é
  sempre metade do nº de meses do período escolhido, pra funcionar com qualquer
  tamanho de período). Roster = cadastro "Fidelidade da Igreja" + qualquer pessoa
  já vista no histórico completo (mesma lógica da Fidelidade dos Dizimistas da
  aba 4).
  - Precisou de uma lista individual de **ofertantes** (não só dizimistas) por
    mês — não existia. Adicionado `ofertantesList` em `parseFidelidadeFile`
    (`etl/parse.js`), espelhando o `dizimistasList` já existente. **Só vale para
    meses reprocessados a partir de 11/2026** — meses antigos ainda não
    reprocessados entram com lista vazia (bucket "não contribuiu" até reprocessar).
    Reiniciar o vigia reprocessa tudo sozinho (`ignoreInitial: false` no
    `watcher.js` — não precisa soltar os arquivos de novo na pasta).
- **Distribuição dos Dízimos / das Ofertas** *(corrigido em 11/2026)*: são **dois
  esquemas de rateio nacional DIFERENTES**, com um botão (Dízimo | Oferta) pra
  alternar entre eles — percebido depois que o usuário notou os números batendo
  "bonito demais" com um só esquema aplicado nos dois. Dízimo nunca fica com a
  igreja local (regra de negócio já conhecida), então tem seu próprio destino
  "Campo Local" em vez de "Igreja Local":
  - **Oferta** (`app_settings.distribuicao_ofertas`): Igreja Local 60% / AG 20% /
    ARS 14% / USeB 3,6% / DSA 2,4%.
  - **Dízimo** (`app_settings.distribuicao_dizimos`, coluna nova): Campo Local
    (Associação) 68% / USeB 10% / DSA 10% / Educação ARS 5% / Ensino Superior
    1,5% / IPAE 2% / Publicações 1% / TV-Rádio Novo Tempo 2,5%.
  Os dois são editáveis (botão "Editar percentuais", respeita a visão
  selecionada), e cada um é aplicado só sobre o total do período da sua própria
  categoria (Dízimo ou Oferta) — nunca misturados.
- **Saldo por Departamento — total do período** *(nova, 11/2026)*: a mesma
  tabela da aba 2 (Departamentos), mas agregada: Saldo Inicial vem do primeiro
  mês do período com dado, Saldo Final do último, e os campos de movimento
  (Oferta Direta/Distribuída, Despesas, Transferências, Estorno, Depósitos,
  Adiantamento) são somados em todos os meses do período. Reaproveita
  `deptColumns` da aba 2 (mesmas colunas, mesmo `renderSortableTable`).
- **Dízimos e Ofertas por mês** e **Entradas x Despesas por mês**: tabelas do
  período escolhido, com linha de total.
- **Despesas por Categoria — total do período**: soma de `despesasCategorias` de
  todos os meses do período, ordenável.
- **Botão "Modo Apresentação"**: aumenta fontes de KPIs/tabelas só dentro dessa
  aba (classe CSS `presentation-mode` em `#tab-prestacao`), pra projetar/ler do
  fundo da sala.

**Simplificação consciente vs. o relatório original (PPTX QlikSense anexado
pelo usuário em 11/2026, "Prestação de Contas Abril a Setembro 2026")**: o
relatório original tinha uma página "Ofertas Igreja" com bridge Saldo
Inicial→Final quebrado em 3 componentes (Entradas 60% / Subvenções /
Rendimentos). Isso exigiria uma nova dimensão de sub-classificação por
categoria do resumo financeiro (ex.: marcar quais categorias "Entrada" são
Subvenção vs. Rendimento vs. Oferta normal) — não implementado ainda por
decisão de escopo; a página atual mostra Entradas/Despesas/Saldo de forma
agregada (sem esse detalhamento em 3 partes). Fica como possível evolução
futura se o usuário quiser esse nível de detalhe.

### 6. Análises *(nova, 12/2026)*
Aba de leitura inteligente em cima do que já está carregado (nada novo gravado no
banco; tudo calculado no navegador por `renderAnalises()`). Seletor De/Até próprio
(padrão: 12 meses até o último mês com extrato de despesas). Seções:
- **O que merece atenção** — alertas por regras simples (🔴 atenção / 🟡 observar /
  🔵 oportunidade): meses com saída > entrada, categorias de despesa que subiram >30%
  vs média dos 3 meses anteriores, gastos novos ≥ R$ 500, juros/multas e tarifas
  bancárias, subvenções fora de Entradas, departamentos com saldo negativo ou que
  gastam mais do que recebem de oferta, adiantamentos pendentes, dizimistas que
  pararam, maiores contas recorrentes (renegociar), maiores gastos pontuais,
  extrato de despesas que não bate com Saídas. São pistas, não veredictos.
- **Natureza das entradas** (`anNaturezaCat`) — separa cada categoria de entrada
  (grupo 1) em: fica 100% / fica parcial (ex.: Ofertas Igreja 60%) / repasse (0% ou
  Excluir) / Subvenção (nome contém "subvenç") / Rendimentos. Usa a classificação e
  % já existentes (`category_filters`/`category_percentages`) — nenhuma configuração
  nova. Checkbox "Incluir o Dízimo" (desligado por padrão, porque o dízimo — 100%
  repasse — domina os números). **Decisão do tesoureiro (27/12/2026): subvenções NÃO são entrada** — continuam
  como Excluir e fora de Entradas. Para ficarem visíveis, há uma seção própria
  "Subvenções — recursos que não são entrada" (`renderAnSubvencoes`): total, meses com
  subvenção e tabela mês a mês por origem (categorias 53 e 60).
- **Picos de dízimo e oferta** — mês de maior arrecadação vs média (base: Fidelidade).
- **Despesas recorrentes** — mesma chave `Departamento+Categoria+Empresa` da aba
  Despesas; "recorrente" = aparece em ≥ 50% dos meses com extrato do período (mín. 3).
  Ignora lançamentos classificados como Excluir.
- **Departamentos — quem mais gasta** — despesas (valor absoluto), % do total,
  despesa ÷ oferta recebida, tendência (3 últimos meses vs 3 anteriores), saldo final.
- **Dizimistas / Ofertantes recorrentes** — perfil por frequência no período: Fiel
  (≥75% dos meses), Regular (40–74%), Esporádico (<40%), Parou (≥3 contribuições e
  nenhuma nos 3 últimos meses; só com ≥6 meses de base). Concentração do Top 10.
  Ofertantes só existem para meses reprocessados desde 11/2026 (`ofertantesList`).

### 7. Importar *(nova, 12/2026)*
Upload dos mesmos .xlsx do ACMS direto no portal (substitui, ou complementa, a pasta
vigiada). Arrastar/soltar vários arquivos → o painel detecta o tipo pelo cabeçalho,
mostra o que entendeu (meses, contagens, "novo" vs "substitui mmm/aa") e só grava
quando o usuário clica em **Enviar**.
- `ACMSParse` (dentro do `index.html`) é um **porte literal de `etl/parse.js`**
  (gerado por transformação mecânica do arquivo, só trocando `readFile(path)` por um
  workbook já lido). Validado contra os arquivos reais: saída idêntica à do vigia,
  mês a mês (despesas, fidelidade, 7Me, departamentos, resumo financeiro). **Se mudar
  `parse.js`, repetir o porte** — as duas cópias precisam andar juntas.
- O leitor de Excel (SheetJS 0.18.5) **não está embutido** no HTML (pesa ~900 KB):
  é baixado do jsDelivr só na primeira vez que se solta um arquivo. Exige internet
  nesse momento; o resto do painel continua funcionando sem CDN, como antes.
- Escrita via `sbFetch` (POST `monthly_data?on_conflict=month_key` com
  `resolution=merge-duplicates`), um arquivo por vez (mesma lógica de fila do vigia).
  Cada tipo substitui só a sua seção do mês (departments / categoriaRows /
  despesas* / doadores / dizimistas7me); Fidelidade da Igreja mescla em
  `app_settings.fidelidade_pessoas`.
- Resumo financeiro: categorias novas entram no `category_registry`, mas **sem**
  gravar classificação — ficam com a sugestão automática e o selo "⚙ automático" da
  aba Entradas x Saídas (diferente do vigia, que grava a sugestão na hora).
- Departamento exige `AAAA-MM` no começo do nome do arquivo; sem isso o painel pede
  o mês num campo.
- Relatório ACMS "Saídas - Adiantamento" existe na pasta de origem mas **não é
  reconhecido** nem pelo vigia nem pela aba Importar.

## Regras de negócio importantes (não mexer sem entender)

- **Dízimo nunca é "entrada local"** — vai direto pra Associação. Cada categoria do
  resumo financeiro é classificada manualmente (Entrada/Saída/Excluir) + tem um %
  configurável de quanto fica com a igreja local.
- **Departamento é ponte de saldo** (Saldo Inicial → Saldo Final), não um extrato de
  entrada/saída — nunca tratar como tal.
- **Despesas (extrato por lançamento) deveriam bater com Saídas** do resumo
  financeiro — o painel mostra ✓/⚠ quando não batem, vale conferir caso a caso.
- **Despesas vêm negativas** no campo `despesas` dos departamentos (confirmado em
  dados reais) — qualquer soma/ranking precisa considerar o sinal.
- **Pessoas são casadas entre bases pelo nome normalizado** (`normalizeName`: sem
  acento, minúsculo, espaços colapsados) — risco conhecido: duas pessoas com nome
  idêntico contam como uma só.
- **7Me ainda é sincronizado** pelo vigia (`monthly_data.dizimistas7me`), mas não é
  usado em nenhuma tela hoje — decisão explícita do tesoureiro, documentada aqui pra
  não ser "redescoberta" como bug.

## Convenções técnicas

- `docs/index.html` é um arquivo único, sem build step — tudo embutido (Chart.js +
  datalabels plugin), sem depender de CDN em tempo de execução.
- Sem SDK do Supabase — tudo via `fetch` cru (`sbFetch`, que injeta o
  `access_token` da sessão e trata 401 mostrando o login de novo).
- O vigia processa arquivos numa **fila serializada** (promise chain) — evita que
  dois arquivos do mesmo mês (ex.: Fidelidade e Despesas) leiam-modifiquem-gravem o
  mesmo registro ao mesmo tempo e um sobrescreva o outro.
- Arquivos de teste/validação deste projeto são sempre conferidos contra dados reais
  (xlsx real ou consulta direta no Supabase) antes de qualquer entrega — convenção
  que vale manter.

## Changelog (resumo cronológico)

1. Fix de race condition no vigia (fila serializada de processamento).
2. Cruzamento exploratório Fidelidade × 7Me (planilha de conferência entregue) — usado
   só pra decidir que as duas bases não deveriam ser misturadas.
3. Decisão: Fidelidade dos Dizimistas passa a usar só a base Fidelidade + login real
   (Supabase Auth) + RLS restrita a `authenticated` + filtros (nome/qtd/faixa) na
   tabela, qtd e faixa centralizados.
4. Correção do cálculo de fidelidade: de janela fixa de 8 meses fechados para
   ano-corrente (depois, 12 meses móveis — item 7), com data completa de primeiro/
   último dízimo.
5. Despesas: classificação por lançamento (Fixo/Parcela/Pontual/Excluir) com
   sugestão automática por padrão Empresa+Categoria, 3 KPIs com comparação ao mês
   anterior.
6. Departamentos: gráfico de evolução do Saldo Final + rankings Top 5/10/15 (Oferta
   Direta e Despesas, por valor absoluto).
7. Novo arquivo-fonte "Fidelidade da Igreja": Cargo/Idade cruzados na tabela de
   Fidelidade (filtráveis). Fidelidade dos Dizimistas migra de ano-corrente para
   janela móvel de 12 meses, ancorável por mês/ano. Detalhe por pessoa (botão +)
   passa de agregado mensal para lançamento individual (data+valor). Botão-olho
   pra ocultar o Total Dízimo em apresentações.
8. Correção: Qtde. de Vezes Dizimadas / Faixa agora contam por lançamento (data),
   não por mês — alguém que dizima duas vezes no mesmo mês conta como 2, não como
   1 (caso real: Ronald Jundiassu Joaquim, 4 lançamentos em 3 meses distintos,
   mostrava "3"). Teto do filtro Qtde. passou a acompanhar o maior valor real
   encontrado (antes ficava fixo em 12 = 1 por mês). Validado contra dado real do
   Supabase antes da entrega.
9. Confirmado (dúvida do usuário, validada contra dado real do Supabase) que a
   classificação "Considerar como"/% Igreja da página Entradas x Saídas é global
   por código de categoria, aplicada igual em qualquer ano/mês já carregado —
   não precisa reclassificar 2025 separado de 2026. Adicionado indicador visual
   "⚙ automático" na tabela de Categorias do Resumo Financeiro: sinaliza quando
   um código de categoria é novo no ACMS e ainda está usando a sugestão
   automática (`suggestClassification`) em vez de uma classificação manual
   salva, com contador no topo da tabela — facilita pegar categoria nova sem
   precisar vasculhar linha por linha.
10. Nova aba **Prestação de Contas** (ver seção da página 5 acima), a partir da
    análise de um relatório PPTX (QlikSense) que o usuário já usava pra
    apresentar à igreja. `ofertantesList` adicionado ao `parseFidelidadeFile`.
    Nova coluna `app_settings.distribuicao_ofertas` (migração aplicada via MCP
    do Supabase, projeto `lkonedutfbilywcordgt`).
11. Nova seção **Despesas Mês a Mês** na aba Despesas (ver seção da página 3
    acima): compara lançamento a lançamento o mês atual x mês anterior
    (selecionáveis, com filtro de ano opcional), casando contas recorrentes
    por Departamento+Categoria+Empresa mesmo com descrição/NF diferente entre
    os meses.

12. Despesas Mês a Mês ganha toggle Dual/Todos os Meses (pivot), filtros por dimensão
    estilo Qlik (caixas fechadas, seleção associativa) e exportação CSV.
13. Nova aba **Análises** (página 6): alertas, natureza das entradas (100% / 60% /
    subvenção), picos, despesas recorrentes, departamentos que mais gastam,
    dizimistas/ofertantes recorrentes.
14. Nova aba **Importar** (página 7): upload dos .xlsx no portal. Policies de
    INSERT/UPDATE em `monthly_data` para `authenticated`.

## Pendências conhecidas

- **Vigia de pasta aposentado (decisão de 27/12/2026)**: o fluxo oficial passa a ser a
  aba Importar. Para desligar o vigia: no PowerShell como administrador, dentro de
  `etl/`, `node uninstall-service.js` (remove o serviço "IASD-Curicica"). Os arquivos
  `etl/` ficam no repo como referência/plano B (e `parse.js` é a origem do porte
  `ACMSParse`), mas não precisam rodar.

- Reprocessar (re-soltar na pasta vigiada) os arquivos de Fidelidade já carregados,
  pra preencher o detalhe por lançamento (`lancamentos`) em todo o histórico — hoje
  só existe pra dados processados a partir de 05/10/2026. **Isso afeta diretamente a
  precisão da Qtde. de Vezes Dizimadas (item 8 do changelog)**: meses ainda não
  reprocessados caem no fallback de "1 por mês", podendo subcontar quem dizimou
  mais de uma vez num mês desses.
- **Idem para `ofertantesList`** (novo, 11/2026, página Prestação de Contas) — só
  existe pra meses reprocessados a partir de agora. Meses antigos ainda não
  reprocessados entram com a lista vazia na faixa de fidelidade de Pacto/Ofertas
  ("não contribuiu" mesmo quem contribuiu). Mesma reprocessada do item acima
  resolve os dois de uma vez (é o mesmo tipo de arquivo, Fidelidade).
- `supabase/01_supabase_schema.sql` segue sem refletir as policies restritas a
  `authenticated` (ver seção Segurança) — as colunas `despesas_classificacao`,
  `fidelidade_pessoas` e `distribuicao_ofertas` já foram adicionadas ao arquivo de
  referência (11/2026), mas as policies continuam só documentadas aqui, não no SQL.
- Avaliar se vale detalhar a página Prestação de Contas com o breakdown de 3
  componentes (Entradas 60% / Subvenções / Rendimentos) que o relatório PPTX
  original tinha na página "Ofertas Igreja" — hoje simplificado (ver seção da
  página 5 acima). Exigiria uma nova sub-classificação por categoria do resumo
  financeiro.
- Apagar a pasta antiga `IASD - Curicica_Projeto` (nada mais depende dela — este
  arquivo, que vivia só lá, já foi migrado e atualizado aqui).
- Investigar, caso a caso, meses em que Despesas e Saídas do resumo financeiro não
  batem (aparece ⚠ no log do vigia).
- Domínio próprio pro painel (hoje é o link longo do `github.io`).
- Avaliar mover o vigia pra um servidor na nuvem (VPS) em vez do computador local,
  pensando em reaproveitar a mesma arquitetura pra outro projeto — só levantado como
  possibilidade, nada decidido.


## 28/12/2026 — Importar: arquivos empilhados e 2 relatórios novos
- **Resumo Financeiro empilhado**: um arquivo com vários meses é separado por "Período" (linha "Total" ignorada); cada mês grava só o seu. `parseTreasuryFileByMonth` (watcher e Importar).
- **Movimento Financeiro** (extrato por conta bancária/caixa): novo tipo `movimento`, gravado em `monthly_data.data.movimento.contas` (entradas, saídas, rendimentos, saldo inicial/final por conta e mês). Atenção: transferências entre contas aparecem como saída numa e entrada noutra — somar entradas de todas as contas NÃO é receita. O saldo final somado das contas (R$ 61,16 em 27/12) bate com o "Saldo Final" dos departamentos no acumulado.
- **Adiantamentos** (histórico): novo tipo `adiantamento`, gravado em `app_settings.adiantamentos` (coluna jsonb nova). O arquivo novo substitui o histórico inteiro; "em aberto" = item cuja soma != 0.
- **Saldos por Departamento** é por mês: se o arquivo parecer o período acumulado (despesas > 2,5x o maior mês carregado) o Importar barra com aviso.
- Pendente: página inicial (layout a escolher) e telas para exibir Movimento/Adiantamentos.

## 28/12/2026 — Página Início e caixas do Importar
- **Início** (primeira aba): mostra o último mês carregado (seletor de mês; "mês em andamento" se for o mês corrente). Faixa: Caixa (saldo dos departamentos), Dízimos, Ofertas, Entradas (ofertas que ficam), Despesas, Resultado, cada uma com variação vs mês anterior e mesmo mês do ano anterior. Nomes reais: Dízimos (repasse), Ofertas, Entradas, Despesas; Subvenções ficam fora das contas.
- "Respostas prontas": 11 perguntas que alguém pode fazer (caixa, dízimo/oferta, gastos, azul/vermelho, reserva, maior departamento, dizimistas, subvenção, adiantamento, caixa x banco, atenção), todas clicáveis e levando à aba de detalhe. Todas as outras abas têm "← Voltar ao Início".
- **Importar**: uma caixa por modelo de relatório (solta na caixa errada = recusa com aviso), com o que já está carregado em cada uma.
- **Navegação com contexto** (28/12): clicar num cartão/resposta do Início abre a aba de detalhe já no mesmo mês; clicar numa linha de departamento abre Despesas filtrada naquele departamento. Abas Entradas x Saídas, Departamentos, Despesas e Dízimo/Oferta ganharam uma faixa com os números-chave do mês escolhido.
- **Importar**: checklist "para fechar o mês X eu espero…" (por modelo: em dia / falta mês) e cada caixa mostra o que já está carregado e o que falta.
- **Padrão das abas de detalhe** (28/12): todas abrem com "← Voltar ao Início", faixa de números do mês e uma **Resposta pronta** (frase calculada) — Entradas x Saídas, Departamentos, Despesas, Dízimo/Oferta e Prestação de Contas (período). "Mês típico" nas Despesas = **mediana** dos últimos 12 meses fechados (uma despesa extraordinária, como nov/25 de R$ 75 mil, distorceria a média). Meses de reserva usa o mesmo mês típico.
- **Importar** grava o histórico de uploads (`app_settings.import_log`, jsonb: tipo -> data/hora, arquivo, meses) e mostra "Último upload" em cada caixa e no checklist. Uploads feitos antes desse recurso aparecem como "sem data registrada".
- **Definições**: seção "Como ler este painel" no fim do Início (Caixa, Dízimos, Ofertas, Entradas, Despesas, Resultado, Subvenções, mês típico, reserva, adiantamento, perfis) e quadro do critério dos perfis na aba Análises. **Perfil = frequência** (meses com contribuição ÷ meses do período): Fiel >= 75%, Regular 40–74%, Esporádico < 40%, Parou = 3+ contribuições e nenhuma nos 3 últimos meses (período >= 6 meses). Mede constância, não valor.
