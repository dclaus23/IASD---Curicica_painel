// Mesma lógica de leitura já validada no painel HTML, portada para Node
// (para ser usada pelo vigia de pasta, fora do navegador).
const XLSX = require("xlsx");

function round2(n) { return Math.round(n * 100) / 100; }

function isDepartmentSheet(header) {
  return header.includes("DEPARTMENT CODE") && header.includes("Nome");
}
function isTreasurySheet(header) {
  return header.includes("Dados de Grupo") && header.includes("Nome da Categoria");
}
function isDespesasSheet(header) {
  return header.includes("Tipo de Despesa") && header.includes("Conferidas");
}
function isFidelidadeSheet(header) {
  return header.includes("DONOR PERSON ID") && header.includes("IS FAMILY GIVING");
}
function is7MeSheet(header) {
  return header.includes("Nome dizimista e ofertante") && header.includes("PAYMENT TYPE NAME");
}
function isFidelidadeIgrejaSheet(header) {
  return header.includes("MEMBER NAME") && header.includes("OCCUPATION NAME");
}
function isMovimentoSheet(header) {
  return header.includes("Remessa") && header.includes("Saldo") && header.includes("Descrição") && header.includes("Período");
}
function isAdiantamentoSheet(header) {
  return header.includes("SUB ITEM") && header.includes("ACTUAL TOTAL ADVANCE BALANCE");
}
function monthKeyFromFilename(name) {
  const m = name.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : null;
}
// Chave de identidade entre bases que não compartilham um ID (ex.: 7Me só tem nome).
// Minúsculas, sem acento, espaços colapsados — não é infalível (duas pessoas com nome
// igual contam como uma só), mas é o melhor que dá pra fazer sem um código em comum.
function normalizeName(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().trim().replace(/\s+/g, " ");
}

function detectFileType(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const header = XLSX.utils.sheet_to_json(ws, { header: 1 })[0] || [];
  if (isDepartmentSheet(header)) return "department";
  if (isTreasurySheet(header)) return "treasury";
  if (isDespesasSheet(header)) return "despesas";
  if (isFidelidadeSheet(header)) return "fidelidade";
  if (is7MeSheet(header)) return "7me";
  if (isFidelidadeIgrejaSheet(header)) return "fidelidade_igreja";
  if (isMovimentoSheet(header)) return "movimento";
  if (isAdiantamentoSheet(header)) return "adiantamento";
  return null;
}

function parseDepartmentFile(filePath, filename) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!isDepartmentSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const monthKey = monthKeyFromFilename(filename);
  if (!monthKey) return { error: `Não consegui identificar o mês pelo nome "${filename}" (esperado AAAA-MM no início).` };

  const departments = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const nome = row[idx["Nome"]];
    if (!nome) continue;
    departments.push({
      nome,
      orcamento: Number(row[idx["Orçamento"]]) || 0,
      ofertaDireta: Number(row[idx["Oferta Direta"]]) || 0,
      ofertaDistribuida: Number(row[idx["Oferta Distribuída"]]) || 0,
      despesas: Number(row[idx["Despesas"]]) || 0,
      adiantamento: Number(row[idx["Adiantamento"]]) || 0,
      // Transferências entre departamentos (colunas novas do ACMS) — só exibição,
      // não entram no cálculo: o Saldo Final abaixo já vem pronto do ACMS.
      transfSaida: Number(row[idx["Transf. Saída"]]) || 0,
      transfEntrada: Number(row[idx["Transf. Entrada"]]) || 0,
      estorno: Number(row[idx["Estorno"]]) || 0,
      depositosIdentificados: Number(row[idx["Depósitos Identificados"]]) || 0,
      saldoInicial: Number(row[idx["Saldo Inicial"]]) || 0,
      saldoFinal: Number(row[idx["Saldo Final"]]) || 0,
    });
  }
  return { monthKey, departments, source: "ACMS (departamento)" };
}

function parseTreasuryFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!isTreasurySheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  let monthKey = null;
  const categoriaRows = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const periodo = row[idx["Período"]];
    if (periodo === "Total" || !periodo) continue;
    if (!monthKey) {
      const m = String(periodo).match(/(\d{4})\s*\/\s*(\d{2})/);
      if (m) monthKey = `${m[1]}-${m[2]}`;
    }
    categoriaRows.push({
      codigo: String(row[idx["Código de Categoria"]]),
      nome: row[idx["Nome da Categoria"]],
      grupo: row[idx["Dados de Grupo"]],
      valor: round2(Number(row[idx["Valor Total"]]) || 0),
      igrejaLocal: round2(Number(row[idx["Igreja Local"]]) || 0),
      sete7me: round2(Number(row[idx["ONLINE VALUE"]]) || 0),
    });
  }
  return { monthKey, categoriaRows };
}

// Resumo financeiro EMPILHADO: um export pode trazer vários meses (coluna "Período"
// = "AAAA / MM", mais uma linha "Total" que ignoramos). Devolve { "AAAA-MM": categoriaRows[] }.
function parseTreasuryFileByMonth(wb) {
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!isTreasurySheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const byMonth = {};
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const periodo = row[idx["Período"]];
    if (periodo === "Total" || !periodo) continue;
    const m = String(periodo).match(/(\d{4})\s*\/\s*(\d{2})/);
    if (!m) continue;
    const monthKey = `${m[1]}-${m[2]}`;
    if (!byMonth[monthKey]) byMonth[monthKey] = [];
    byMonth[monthKey].push({
      codigo: String(row[idx["Código de Categoria"]]),
      nome: row[idx["Nome da Categoria"]],
      grupo: row[idx["Dados de Grupo"]],
      valor: round2(Number(row[idx["Valor Total"]]) || 0),
      igrejaLocal: round2(Number(row[idx["Igreja Local"]]) || 0),
      sete7me: round2(Number(row[idx["ONLINE VALUE"]]) || 0),
    });
  }
  return byMonth;
}

// Movimento Financeiro: extrato bancário/caixa por CONTA, empilhado (uma seção por
// conta, cabeçalho "Conta: ..." com o Saldo Inicial, linhas por lançamento e uma linha
// de total). Resumimos por mês e por conta: entradas, saídas, rendimentos e saldo final.
// ATENÇÃO: transferências entre contas aparecem como saída numa e entrada na outra —
// somar "entradas" de todas as contas NÃO é receita da igreja.
function parseMovimentoFile(wb) {
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const header = rows[0];
  if (!isMovimentoSheet(header)) return null;
  const byMonth = {}; // monthKey -> { conta -> {...} }
  let conta = null, saldoCorrente = 0;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    if (typeof row[0] === "string" && row[0].startsWith("Conta:")) {
      conta = row[0].replace(/^Conta:\s*/, "").replace(/\s*\(.*\)\s*$/, "").replace(/\s*-\s*#\d+\s*$/, "").trim();
      saldoCorrente = Number(row[6]) || 0;
      continue;
    }
    const per = String(row[1] || "").match(/^(\d{1,2})\/(\d{4})$/);
    if (!conta || !per) continue;
    const monthKey = `${per[2]}-${per[1].padStart(2, "0")}`;
    if (!byMonth[monthKey]) byMonth[monthKey] = {};
    if (!byMonth[monthKey][conta]) byMonth[monthKey][conta] = { saldoInicial: saldoCorrente, entradas: 0, saidas: 0, rendimentos: 0, saldoFinal: saldoCorrente, lancamentos: 0 };
    const c = byMonth[monthKey][conta];
    const ent = Number(row[4]) || 0, sai = Number(row[5]) || 0;
    c.entradas += ent; c.saidas += sai; c.lancamentos += 1;
    if (/^rendimento/i.test(String(row[2] || ""))) c.rendimentos += ent;
    if (row[6] !== null && row[6] !== undefined && row[6] !== "") { c.saldoFinal = Number(row[6]) || 0; saldoCorrente = c.saldoFinal; }
  }
  Object.values(byMonth).forEach((contas) => Object.values(contas).forEach((c) => {
    c.saldoInicial = round2(c.saldoInicial); c.entradas = round2(c.entradas); c.saidas = round2(c.saidas);
    c.rendimentos = round2(c.rendimentos); c.saldoFinal = round2(c.saldoFinal);
  }));
  return byMonth;
}

// Adiantamentos: ledger empilhado (Itens/SUB ITEM). Cada "item" é um adiantamento: a
// saída (valor negativo) e os acertos/devoluções (positivos). Item com soma != 0 está
// EM ABERTO. É uma foto completa do histórico — o arquivo novo substitui o anterior.
function parseAdiantamentoFile(wb) {
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const header = rows[0];
  if (!isAdiantamentoSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const itens = new Map();
  let saldoPendente = 0;
  const toIso = (d) => { const m = String(d || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row[idx["Itens"]] === null || row[idx["Itens"]] === undefined) continue;
    const id = row[idx["Itens"]];
    if (!itens.has(id)) itens.set(id, { item: id, departamento: row[idx["Nome do Departamento"]] || "", pessoa: row[idx["PERSON NAME"]] || "", data: toIso(row[idx["Data"]]), descricao: row[idx["Descrição"]] || "", adiantado: 0, acertado: 0, lancamentos: [] });
    const it = itens.get(id);
    const v = Number(row[idx["Valor"]]) || 0;
    if (v < 0) it.adiantado += -v; else it.acertado += v;
    it.lancamentos.push({ data: toIso(row[idx["Data"]]), descricao: row[idx["Descrição"]] || "", valor: round2(v) });
    const tot = row[idx["ACTUAL TOTAL ADVANCE BALANCE"]];
    if (tot !== null && tot !== undefined && tot !== "") saldoPendente = Number(tot) || 0;
  }
  const lista = Array.from(itens.values()).map((it) => {
    const saldo = round2(it.acertado - it.adiantado);
    return { ...it, adiantado: round2(it.adiantado), acertado: round2(it.acertado), saldo, aberto: Math.abs(saldo) > 0.005 };
  });
  return { saldoPendente: round2(saldoPendente), itens: lista };
}

function suggestClassification(nome, grupo) {
  if (grupo === 1) {
    const n = (nome || "").toLowerCase();
    if (n.includes("dízimo") || n.includes("dizimo")) return "excluir";
    if (n.includes("missão") || n.includes("missao") || n.includes("missionári")) return "excluir";
    if (n.includes("empréstimo") || n.includes("emprestimo")) return "excluir";
    return "entrada";
  }
  return grupo === 2 ? "saida" : "excluir";
}

function parseDespesasFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!isDespesasSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));

  // Uma linha por lançamento de despesa; a data de cada linha é que diz o mês
  // (o arquivo pode ter vários meses juntos, ex.: um export acumulado do ano todo).
  // Também agrupamos por categoria (código próprio do extrato de despesas --
  // sistema de códigos diferente do resumo financeiro, não misturar os dois).
  const byMonth = {}; // monthKey -> { total, count, categorias: {...}, lancamentos: [...] }
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const dataStr = row[idx["Data"]];
    if (!dataStr) continue;
    const m = String(dataStr).match(/^(\d{2})\/(\d{2})\/(\d{4})/); // DD/MM/AAAA
    if (!m) continue;
    const monthKey = `${m[3]}-${m[2]}`;
    const valor = Number(row[idx["Valor"]]) || 0;
    const codigo = String(row[idx["Código de Categoria"]]);
    const nome = row[idx["Nome da Categoria"]];

    if (!byMonth[monthKey]) byMonth[monthKey] = { total: 0, count: 0, categorias: {}, lancamentos: [] };
    byMonth[monthKey].total += valor;
    byMonth[monthKey].count += 1;
    if (!byMonth[monthKey].categorias[codigo]) byMonth[monthKey].categorias[codigo] = { codigo, nome, valor: 0, count: 0 };
    byMonth[monthKey].categorias[codigo].valor += valor;
    byMonth[monthKey].categorias[codigo].count += 1;
    byMonth[monthKey].lancamentos.push({
      data: dataStr,
      dataDoEvento: row[idx["Data do Evento"]] || "",
      departamento: row[idx["Departamento da Igreja"]] || "",
      codigoCategoria: codigo,
      categoria: nome,
      descricao: row[idx["Descrição"]] || "",
      tipoDespesa: row[idx["Tipo de Despesa"]] || "",
      numero: String(row[idx["Número"]] ?? ""),
      empresa: row[idx["Empresa"]] || "",
      nomeUsuario: row[idx["Nome do usuário"]] || "",
      valor: round2(valor),
    });
  }
  Object.keys(byMonth).forEach((k) => {
    byMonth[k].total = round2(byMonth[k].total);
    byMonth[k].categorias = Object.values(byMonth[k].categorias).map((c) => ({ ...c, valor: round2(c.valor) }));
  });
  return byMonth;
}

function parseFidelidadeFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!isFidelidadeSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));

  // Por mês: quem deu Dízimo entra em dizimistas; quem deu qualquer outra
  // categoria (oferta) entra em ofertantes. Uma pessoa pode contar nos dois
  // grupos no mesmo mês. Usamos Set de "Código Pessoa" para nunca contar a
  // mesma pessoa duas vezes, mesmo com vários lançamentos no mês.
  const byMonth = {}; // monthKey -> { dizimistas:Set, ofertantes:Set, totalDizimo, totalOferta, categorias:{codigo:{codigo,nome,valor}}, dizimistasInfo:Map(codigo->{...}), ofertantesInfo:Map(codigo->{...}) }
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const dataStr = row[idx["Data"]];
    if (!dataStr) continue;
    const m = String(dataStr).match(/^(\d{2})\/(\d{2})\/(\d{4})/); // DD/MM/AAAA
    if (!m) continue;
    const monthKey = `${m[3]}-${m[2]}`;
    const isoDate = `${m[3]}-${m[2]}-${m[1]}`; // AAAA-MM-DD, ordenável como texto
    const pessoa = row[idx["Código Pessoa"]];
    const nomeCompleto = row[idx["Nome Completo"]];
    const codigo = String(row[idx["Código de Categoria"]]);
    const categoria = row[idx["Nome da Categoria"]];
    const valor = Number(row[idx["Valor"]]) || 0;

    if (!byMonth[monthKey]) byMonth[monthKey] = { dizimistas: new Set(), ofertantes: new Set(), totalDizimo: 0, totalOferta: 0, categorias: {}, dizimistasInfo: new Map(), ofertantesInfo: new Map() };
    const m2 = byMonth[monthKey];
    if (categoria === "Dízimo") {
      m2.dizimistas.add(pessoa);
      m2.totalDizimo += valor;
      if (!m2.dizimistasInfo.has(pessoa)) m2.dizimistasInfo.set(pessoa, { codigo: pessoa, nome: nomeCompleto, valor: 0, primeiraData: isoDate, ultimaData: isoDate, lancamentos: [] });
      const info = m2.dizimistasInfo.get(pessoa);
      info.valor += valor;
      info.lancamentos.push({ data: isoDate, valor: round2(valor) });
      if (isoDate < info.primeiraData) info.primeiraData = isoDate;
      if (isoDate > info.ultimaData) info.ultimaData = isoDate;
    } else {
      // Oferta (qualquer categoria que não seja Dízimo) — mesma lógica do dizimista,
      // mas separada: uma pessoa pode ser dizimista e ofertante no mesmo mês, cada
      // lista rastreia sua própria fidelidade (pensado para a página de Prestação
      // de Contas, faixas "8 a 12 / 1 a 7 / zero").
      m2.ofertantes.add(pessoa);
      m2.totalOferta += valor;
      if (!m2.ofertantesInfo.has(pessoa)) m2.ofertantesInfo.set(pessoa, { codigo: pessoa, nome: nomeCompleto, valor: 0, primeiraData: isoDate, ultimaData: isoDate, lancamentos: [] });
      const infoO = m2.ofertantesInfo.get(pessoa);
      infoO.valor += valor;
      infoO.lancamentos.push({ data: isoDate, valor: round2(valor), categoria });
      if (isoDate < infoO.primeiraData) infoO.primeiraData = isoDate;
      if (isoDate > infoO.ultimaData) infoO.ultimaData = isoDate;
    }
    if (!m2.categorias[codigo]) m2.categorias[codigo] = { codigo, nome: categoria, valor: 0 };
    m2.categorias[codigo].valor += valor;
  }

  const result = {};
  Object.keys(byMonth).forEach((k) => {
    const m2 = byMonth[k];
    const countDizimistas = m2.dizimistas.size;
    const countOfertantes = m2.ofertantes.size;
    result[k] = {
      countDizimistas,
      countOfertantes,
      totalDizimo: round2(m2.totalDizimo),
      totalOferta: round2(m2.totalOferta),
      mediaDizimo: countDizimistas ? round2(m2.totalDizimo / countDizimistas) : 0,
      mediaOferta: countOfertantes ? round2(m2.totalOferta / countOfertantes) : 0,
      categorias: Object.values(m2.categorias).map((c) => ({ ...c, valor: round2(c.valor) })),
      // Lista individual de quem deu Dízimo nesse mês (pra cruzar com 7Me e rastrear fidelidade por pessoa).
      dizimistasList: Array.from(m2.dizimistasInfo.values()).map((d) => ({ ...d, valor: round2(d.valor) })),
      // Idem para quem deu Oferta (qualquer categoria != Dízimo) nesse mês — usado
      // na página Prestação de Contas (faixas de fidelidade de Pacto/Ofertas).
      ofertantesList: Array.from(m2.ofertantesInfo.values()).map((d) => ({ ...d, valor: round2(d.valor) })),
    };
  });
  return result;
}

// Extrato de pagamentos digitais (7Me/PIX). Só olhamos lançamentos SEM departamento
// específico (DEPARTMENT CODE === 0) — esses são os candidatos a Dízimo (o que tem
// departamento é sempre "Oferta Departamentos", nunca dízimo). O arquivo não tem um
// código único de pessoa (só o nome), então usamos normalizeName() como chave —
// risco conhecido: duas pessoas com nome idêntico contam como uma só.
function parse7MeFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: 0 });
  const header = rows[0];
  if (!is7MeSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));

  const byMonth = {}; // monthKey -> Map(nomeNormalizado -> {nome, valor})
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const dataStr = row[idx["Data"]];
    if (!dataStr) continue;
    const m = String(dataStr).match(/^(\d{2})\/(\d{2})\/(\d{4})/); // DD/MM/AAAA
    if (!m) continue;
    const deptCode = Number(row[idx["DEPARTMENT CODE"]]) || 0;
    if (deptCode !== 0) continue; // tinha departamento específico -> não é dízimo
    const nome = row[idx["Nome dizimista e ofertante"]];
    if (!nome) continue;
    const monthKey = `${m[3]}-${m[2]}`;
    const valor = Number(row[idx["Valor"]]) || 0;
    const key = normalizeName(nome);

    if (!byMonth[monthKey]) byMonth[monthKey] = new Map();
    if (!byMonth[monthKey].has(key)) byMonth[monthKey].set(key, { nome, valor: 0 });
    byMonth[monthKey].get(key).valor += valor;
  }

  const result = {};
  Object.keys(byMonth).forEach((k) => {
    result[k] = Array.from(byMonth[k].values()).map((d) => ({ ...d, valor: round2(d.valor) }));
  });
  return result;
}

// "Fidelidade - Fidelidade da Igreja": um registro por membro da igreja, com
// profissão (OCCUPATION NAME) e idade. Não é um extrato por mês — é uma foto atual
// da congregação — então devolvemos um mapa único (não por mês), usando o nome
// normalizado como chave pra depois juntar com a tabela de Fidelidade dos Dizimistas
// (as duas bases só têm o nome em comum, sem um código de pessoa compartilhado).
function parseFidelidadeIgrejaFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const header = rows[0];
  if (!isFidelidadeIgrejaSheet(header)) return null;
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));

  const pessoas = {};
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length === 0) continue;
    const nome = row[idx["MEMBER NAME"]];
    if (!nome) continue;
    const cargo = row[idx["OCCUPATION NAME"]];
    const idadeRaw = row[idx["Idade"]];
    const idade = idadeRaw === null || idadeRaw === undefined || idadeRaw === "" ? null : Number(idadeRaw);
    pessoas[normalizeName(nome)] = {
      nome,
      cargo: cargo || "",
      idade: Number.isFinite(idade) ? idade : null,
    };
  }
  return pessoas;
}

module.exports = {
  parseTreasuryFileByMonth, parseMovimentoFile, parseAdiantamentoFile, isMovimentoSheet, isAdiantamentoSheet,
  round2, isDepartmentSheet, isTreasurySheet, isDespesasSheet, isFidelidadeSheet, is7MeSheet, isFidelidadeIgrejaSheet,
  monthKeyFromFilename, normalizeName, detectFileType, parseDepartmentFile, parseTreasuryFile, parseDespesasFile,
  parseFidelidadeFile, parse7MeFile, parseFidelidadeIgrejaFile, suggestClassification,
};
