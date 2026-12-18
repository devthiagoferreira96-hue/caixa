// =====================================================================
// Painel Financeiro (estilo Power BI): MODELO, FILTROS e MEDIDAS.
// Junta o Caixa da Família e o que veio da Resina num só lugar, pelo lado do DINHEIRO:
// o que entrou e saiu das contas, o que falta pagar ou receber, faturas e saldo.
//
// Modelo estrela:
//   - Fato "Movimentos": uma linha por lançamento (regime de caixa).
//       pago     → no dia em que o dinheiro saiu ou entrou (situação "realizado")
//       em aberto → no vencimento ("previsto", ou "atrasado" se já venceu)
//     Pagamento de fatura É saída de dinheiro (aqui conta; as compras do cartão não, para não contar duas vezes).
//     Fatura que ainda falta pagar entra como uma saída prevista no vencimento (como no Extrato).
//     Transferência entre contas fica no modelo (muda o saldo de cada conta), mas não é entrada nem saída.
//   - Fato "Faturas": uma linha por cartão e mês de fatura (total, pago, falta).
//   - Dimensões: data (dia, mês, ano), conta, cartão, categoria → grupo → área, pessoa, sistema (Caixa/Resina).
// Relação com a Resina: lançamentos criados pela Resina (recebimentos, insumos, arrendamento a receber)
// guardam de onde vieram (resina_movimento_id, resina_entrega_id, resina_receber_id) → sistema "Resina".
// Sem tela: fácil de testar (tests/analise-financeiro.test.js).
// =====================================================================
import { situacaoFatura } from './calculos.js';
import { vencimentoFatura } from './faturas.js';

const GRUPOS_SEPARADOS = ['Fazenda', 'Empresa']; // mesma lista de store.js
export const GRUPO_FINANCEIRO = 'Financeiro'; // bancos e empréstimos (rendimentos, tarifas, empréstimos)
// "categorias" de quem não tem categoria: pagamento de fatura e transferência (para dar para filtrar por elas)
export const CAT_FATURA = '__fatura__';
export const CAT_TRANSFERENCIA = '__transferencia__';
const centavos = (v) => Math.round(v * 100) / 100;
const dividir = (a, b) => (b ? a / b : null);

/** A conta entra no saldo? (mesma regra de contaNoSaldo em store.js) */
const contaNoSaldo = (c) => (typeof c.no_saldo === 'boolean' ? c.no_saldo : c.ativa !== false);
const veioDaResina = (l) => Boolean(l.resina_movimento_id || l.resina_entrega_id || l.resina_receber_id);

/** `hoje` ("AAAA-MM-DD") separa o que está previsto do que está atrasado */
export function montarModeloFinanceiro(t, hoje) {
  const categorias = new Map((t.categorias || []).map((c) => [c.id, c]));
  const cartoes = new Map((t.cartoes || []).map((c) => [c.id, c]));
  const dimsCategoria = (id, origem) => {
    if (origem === 'fatura') return { categoria_id: CAT_FATURA, grupo: 'Cartão de crédito', area: 'Cartões' };
    if (origem === 'transferencia') return { categoria_id: CAT_TRANSFERENCIA, grupo: 'Transferência', area: 'Transferências' };
    const grupo = categorias.get(id)?.grupo || 'Sem grupo';
    return { categoria_id: id ?? null, grupo, area: GRUPOS_SEPARADOS.includes(grupo) ? grupo : 'Casa' };
  };
  const quando = (data) => ({ data, mes: data.slice(0, 7), ano: data.slice(0, 4) });
  const situacao = (pago, data) => (pago ? 'realizado' : data < hoje ? 'atrasado' : 'previsto');
  const fatos = [];

  for (const l of t.lancamentos || []) {
    if (l.tipo !== 'entrada' && l.tipo !== 'saida') continue;
    const data = l.pago ? l.data_pagamento || l.vencimento : l.vencimento;
    const valor = Number(l.valor);
    if (typeof data !== 'string' || data.length < 10 || !Number.isFinite(valor)) continue;
    const origem = l.transferencia ? 'transferencia' : l.fatura_cartao_id ? 'fatura' : 'lancamento';
    fatos.push({
      ...quando(data), ...dimsCategoria(l.categoria_id, origem), tipo: l.tipo, valor, origem,
      sistema: veioDaResina(l) ? 'resina' : 'caixa', situacao: situacao(l.pago, data), vencimento: l.vencimento || data,
      conta_id: l.conta_id ?? null, cartao_id: l.fatura_cartao_id ?? null, pessoa_id: l.pessoa_id ?? null,
      descricao: l.descricao || '', id: l.id,
    });
  }

  // ---- faturas: total das parcelas de cada cartão por mês, menos o que já foi pago
  const compras = new Map((t.compras_cartao || []).map((c) => [c.id, c]));
  const porFatura = new Map();
  for (const p of t.parcelas || []) {
    const valor = Number(p.valor);
    const compra = compras.get(p.compra_id);
    const cartao = compra?.cartao_id;
    if (!cartao || typeof p.fatura_mes !== 'string' || !Number.isFinite(valor)) continue;
    const k = `${cartao}|${p.fatura_mes}`;
    const f = porFatura.get(k) || porFatura.set(k, { cartao_id: cartao, fatura_mes: p.fatura_mes, total: 0, resina: 0 }).get(k);
    f.total += valor;
    if (veioDaResina(compra)) f.resina += valor;
  }
  const pagamentos = (t.lancamentos || []).filter((l) => l.fatura_cartao_id && l.fatura_mes);
  const faturas = [];
  for (const f of porFatura.values()) {
    const cartao = cartoes.get(f.cartao_id);
    if (!cartao) continue;
    const sit = situacaoFatura(f.total, pagamentos.filter((p) => p.fatura_cartao_id === f.cartao_id && p.fatura_mes === f.fatura_mes));
    const vencimento = vencimentoFatura(cartao, f.fatura_mes);
    faturas.push({ cartao_id: f.cartao_id, mes: f.fatura_mes.slice(0, 7), vencimento, total: centavos(f.total), resina: centavos(f.resina), pago: sit.pago, falta: sit.falta, estado: sit.estado });
    // o que falta pagar (sem pagamento agendado: esse já é um lançamento em aberto) vira uma saída prevista
    if ((sit.estado === 'aberta' || sit.estado === 'parcial') && sit.falta > 0.004) {
      fatos.push({
        ...quando(vencimento), ...dimsCategoria(null, 'fatura'), tipo: 'saida', valor: sit.falta, origem: 'fatura',
        sistema: 'caixa', situacao: situacao(false, vencimento), vencimento,
        conta_id: null, cartao_id: f.cartao_id, pessoa_id: null, descricao: `Fatura ${cartao.nome}`, id: `fatura:${f.cartao_id}:${f.fatura_mes}`, virtual: true,
      });
    }
  }

  const contas = (t.contas || []).map((c) => ({ id: c.id, nome: c.nome, saldo_inicial: Number(c.saldo_inicial || 0), noSaldo: contaNoSaldo(c) }));
  const datas = fatos.map((f) => f.data).sort();
  return {
    fatos, faturas, contas, hoje,
    primeiraData: datas[0] || null, ultimaData: datas.at(-1) || null, anos: [...new Set(fatos.map((f) => f.ano))].sort(),
  };
}

// ---------- Contexto de filtro
export const DIMENSOES_FIN = {
  area: { nome: 'Área', plural: 'Áreas' },
  grupo: { nome: 'Grupo', plural: 'Grupos' },
  categoria_id: { nome: 'Categoria', plural: 'Categorias' },
  conta_id: { nome: 'Conta', plural: 'Contas' },
  cartao_id: { nome: 'Cartão', plural: 'Cartões' },
  sistema: { nome: 'Sistema', plural: 'Caixa ou Resina' },
  situacao: { nome: 'Situação', plural: 'Situação' },
  pessoa_id: { nome: 'Pessoa', plural: 'Pessoas' },
};
export const filtroVazioFin = (de, ate) => ({ de, ate, ...Object.fromEntries(Object.keys(DIMENSOES_FIN).map((d) => [d, []])) });
export const filtrosAtivosFin = (f) => Object.keys(DIMENSOES_FIN).filter((d) => f[d]?.length);

const passaDims = (l, f, ignorar = []) => filtrosAtivosFin(f).every((d) => ignorar.includes(d) || f[d].includes(l[d] ?? null));
export function filtrarFin(modelo, f) {
  return modelo.fatos.filter((l) => (!f.de || l.data >= f.de) && (!f.ate || l.data <= f.ate) && passaDims(l, f));
}

// ---------- Medidas
function bases(fatos) {
  const b = { recebido: 0, pago: 0, aReceber: 0, aPagar: 0, atrasadoPagar: 0, atrasadoReceber: 0, faturas: 0, finEntradas: 0, finSaidas: 0, resinaEntradas: 0, resinaSaidas: 0, n: 0 };
  for (const l of fatos) {
    if (l.origem === 'transferencia') continue; // não é entrada nem saída de dinheiro da família
    b.n++;
    const entrada = l.tipo === 'entrada';
    if (l.situacao === 'realizado') entrada ? (b.recebido += l.valor) : (b.pago += l.valor);
    else {
      entrada ? (b.aReceber += l.valor) : (b.aPagar += l.valor);
      if (l.situacao === 'atrasado') entrada ? (b.atrasadoReceber += l.valor) : (b.atrasadoPagar += l.valor);
    }
    if (l.origem === 'fatura' && !entrada) b.faturas += l.valor;
    if (l.grupo === GRUPO_FINANCEIRO) entrada ? (b.finEntradas += l.valor) : (b.finSaidas += l.valor);
    if (l.sistema === 'resina') entrada ? (b.resinaEntradas += l.valor) : (b.resinaSaidas += l.valor);
  }
  return b;
}

export const MEDIDAS_FIN = {
  recebido: { nome: 'Recebido', formato: 'brl', tipo: 'entrada', formula: 'CALCULATE(SUM(Movimentos[Entrada]), Movimentos[Situação] = "Realizado")', explica: 'Dinheiro que entrou de fato nas contas no período (no dia em que entrou). Sem transferências entre contas.', calc: (b) => centavos(b.recebido) },
  pago: { nome: 'Pago', formato: 'brl', tipo: 'saida', formula: 'CALCULATE(SUM(Movimentos[Saída]), Movimentos[Situação] = "Realizado")', explica: 'Dinheiro que saiu de fato das contas no período. Inclui o pagamento das faturas (as compras do cartão em si não, para não contar duas vezes).', calc: (b) => centavos(b.pago), menorMelhor: true },
  fluxo: { nome: 'Fluxo de caixa', formato: 'brl', tipo: 'ambos', formula: '[Recebido] − [Pago]', explica: 'Quanto o dinheiro nas contas aumentou (ou diminuiu) no período, contando só o que já aconteceu.', calc: (b) => centavos(b.recebido - b.pago) },
  a_receber: { nome: 'A receber', formato: 'brl', tipo: 'entrada', formula: 'CALCULATE(SUM(Movimentos[Entrada]), Movimentos[Situação] IN {"Previsto", "Atrasado"})', explica: 'Entradas em aberto com vencimento no período (inclui as atrasadas).', calc: (b) => centavos(b.aReceber) },
  a_pagar: { nome: 'A pagar', formato: 'brl', tipo: 'saida', formula: 'CALCULATE(SUM(Movimentos[Saída]), Movimentos[Situação] IN {"Previsto", "Atrasado"})', explica: 'Contas e faturas em aberto com vencimento no período (inclui as atrasadas).', calc: (b) => centavos(b.aPagar), menorMelhor: true },
  atrasado: { nome: 'Atrasado (a pagar)', formato: 'brl', tipo: 'saida', formula: 'CALCULATE([A pagar], Movimentos[Vencimento] < TODAY())', explica: 'O que já venceu e ainda não foi pago.', calc: (b) => centavos(b.atrasadoPagar), menorMelhor: true },
  atrasado_receber: { nome: 'Atrasado (a receber)', formato: 'brl', tipo: 'entrada', formula: 'CALCULATE([A receber], Movimentos[Vencimento] < TODAY())', explica: 'O que já venceu e ainda não foi recebido.', calc: (b) => centavos(b.atrasadoReceber), menorMelhor: true },
  resultado_previsto: { nome: 'Resultado com previstos', formato: 'brl', tipo: 'ambos', formula: '([Recebido] + [A receber]) − ([Pago] + [A pagar])', explica: 'Como o período fecha se tudo o que está em aberto for pago e recebido.', calc: (b) => centavos(b.recebido + b.aReceber - b.pago - b.aPagar) },
  faturas: { nome: 'Faturas de cartão', formato: 'brl', tipo: 'saida', formula: 'CALCULATE([Pago] + [A pagar], Movimentos[Origem] = "Fatura")', explica: 'Faturas pagas no período mais as que vencem nele e ainda faltam pagar.', calc: (b) => centavos(b.faturas), menorMelhor: true },
  fin_saidas: { nome: 'Bancos e empréstimos (saídas)', formato: 'brl', tipo: 'saida', formula: 'CALCULATE([Pago] + [A pagar], Categorias[Grupo] = "Financeiro")', explica: 'Tarifas, juros e parcelas de empréstimo (categorias do grupo Financeiro).', calc: (b) => centavos(b.finSaidas), menorMelhor: true },
  fin_entradas: { nome: 'Bancos e empréstimos (entradas)', formato: 'brl', tipo: 'entrada', formula: 'CALCULATE([Recebido] + [A receber], Categorias[Grupo] = "Financeiro")', explica: 'Rendimentos e empréstimos recebidos (categorias do grupo Financeiro).', calc: (b) => centavos(b.finEntradas) },
  resina_entradas: { nome: 'Vindo da Resina', formato: 'brl', tipo: 'entrada', formula: 'CALCULATE([Recebido] + [A receber], Movimentos[Sistema] = "Resina")', explica: 'Recebimentos da conta corrente e arrendamento a receber lançados pela Resina no Caixa.', calc: (b) => centavos(b.resinaEntradas) },
  resina_saidas: { nome: 'Gasto pela Resina', formato: 'brl', tipo: 'saida', formula: 'CALCULATE([Pago] + [A pagar], Movimentos[Sistema] = "Resina")', explica: 'Compras de insumos da Resina pagas pelas contas do Caixa (as do cartão entram na fatura).', calc: (b) => centavos(b.resinaSaidas), menorMelhor: true },
  lancamentos: { nome: 'Movimentos', formato: 'int', tipo: 'ambos', formula: 'COUNTROWS(FILTER(Movimentos, Movimentos[Origem] <> "Transferência"))', explica: 'Quantos lançamentos (entradas, saídas e faturas) entram na conta.', calc: (b) => b.n },
};

export function calcularFin(fatos, ids = Object.keys(MEDIDAS_FIN)) {
  const b = bases(fatos);
  return Object.fromEntries(ids.map((id) => [id, MEDIDAS_FIN[id].calc(b)]));
}

/** Agrupa por uma coluna do fato (mes, conta_id, area...): [{ chave, ...medidas }] */
export function agruparFin(fatos, chave, ids) {
  const g = new Map();
  for (const l of fatos) {
    const k = l[chave] ?? null;
    (g.get(k) || g.set(k, []).get(k)).push(l);
  }
  return [...g].map(([k, ls]) => ({ chave: k, ...calcularFin(ls, ids) }));
}

// ---------- Saldo (medida acumulada: não depende do começo do período, como no Power BI com DATESBETWEEN(..., MIN, MAX))
/** Contas que entram no saldo: as do filtro de contas, ou as que somam no "Saldo total" do Início */
export function contasDoSaldo(modelo, f) {
  return f.conta_id?.length ? modelo.contas.filter((c) => f.conta_id.includes(c.id)) : modelo.contas.filter((c) => c.noSaldo);
}

/**
 * Saldo das contas ao fim do dia `dia`.
 * `previsto` = soma também o que está em aberto até lá (o atrasado conta como se fosse pago hoje).
 * As faturas a pagar ainda não têm conta: no previsto, entram só sem o filtro de contas.
 * Só o filtro de contas vale aqui: saldo é das contas, não de uma categoria.
 */
export function saldoEm(modelo, f, dia, { previsto = false } = {}) {
  const contas = contasDoSaldo(modelo, f);
  const ids = new Set(contas.map((c) => c.id));
  const comFaturas = previsto && !f.conta_id?.length;
  let s = contas.reduce((t, c) => t + c.saldo_inicial, 0);
  for (const l of modelo.fatos) {
    if (!ids.has(l.conta_id) && !(comFaturas && l.virtual)) continue;
    const quando = l.situacao === 'atrasado' ? modelo.hoje : l.data;
    if (quando > dia || (l.situacao !== 'realizado' && !previsto)) continue;
    s += (l.tipo === 'entrada' ? 1 : -1) * l.valor;
  }
  return centavos(s);
}

/** Saldo de cada conta ao fim do dia (para o gráfico "Saldo por conta") */
export function saldoPorConta(modelo, f, dia) {
  return contasDoSaldo(modelo, { ...f, conta_id: f.conta_id?.length ? f.conta_id : modelo.contas.map((c) => c.id) })
    .map((c) => ({ conta_id: c.id, nome: c.nome, noSaldo: c.noSaldo, saldo: saldoEm(modelo, { conta_id: [c.id] }, dia) }));
}

/** Indicadores de saldo do período: inicial, final (o real, até hoje), previsto no fim e meses de fôlego */
export function saldosDoPeriodo(modelo, f, fatos) {
  const { hoje } = modelo;
  const antes = diaAntes(f.de);
  const fimReal = f.ate < hoje ? f.ate : hoje;
  const inicial = saldoEm(modelo, f, antes, { previsto: f.de > hoje });
  const final = saldoEm(modelo, f, fimReal);
  const previsto = saldoEm(modelo, f, f.ate, { previsto: true });
  // fôlego: quantos meses o saldo de hoje paga, na média de saídas pagas por mês do período
  const meses = Math.max(1, mesesEntreFin(f.de, fimReal < f.de ? f.de : fimReal).length);
  const mediaPaga = calcularFin(fatos, ['pago']).pago / meses;
  return { inicial, final, previsto, folego: dividir(final, mediaPaga), mediaPaga: centavos(mediaPaga) };
}

export const MEDIDAS_SALDO = {
  saldo: { nome: 'Saldo nas contas', formato: 'brl', formula: 'CALCULATE([Saldo inicial das contas] + SUM(Movimentos[Valor com sinal]), Movimentos[Situação] = "Realizado", Movimentos[Data] <= MIN(MAX(Data[Dia]), TODAY()))', explica: 'Quanto há nas contas no fim do período (ou hoje, se o período ainda não acabou). Só o filtro de contas muda este número; sem ele, valem as contas que somam no saldo do Início.' },
  saldo_previsto: { nome: 'Saldo previsto', formato: 'brl', formula: '[Saldo nas contas] + CALCULATE([A receber] − [A pagar], Movimentos[Data] <= MAX(Data[Dia]))', explica: 'O saldo no último dia do período se tudo o que está em aberto até lá for pago e recebido (o atrasado conta como pago hoje). Faturas a pagar ainda não têm conta: entram só sem o filtro de contas.' },
  folego: { nome: 'Fôlego', formato: 'meses', formula: 'DIVIDE([Saldo nas contas], [Pago] / Meses do período)', explica: 'Por quantos meses o saldo de hoje paga as saídas, na média do período.' },
};

// ---------- A pagar e a receber por prazo (aging)
export const PRAZOS = [
  { id: 'atrasado', nome: 'Atrasado' },
  { id: '7', nome: 'Até 7 dias', ate: 7 },
  { id: '30', nome: '8 a 30 dias', ate: 30 },
  { id: '60', nome: '31 a 60 dias', ate: 60 },
  { id: 'mais', nome: 'Mais de 60 dias', ate: Infinity },
];
const diasEntre = (a, b) => Math.round((Date.UTC(...b.split('-').map((n, i) => n - (i === 1))) - Date.UTC(...a.split('-').map((n, i) => n - (i === 1)))) / 86400000);
/** Tudo o que está em aberto (não depende do período), separado por prazo: [{ id, nome, a_pagar, a_receber, n }] */
export function porPrazo(modelo, f) {
  const r = PRAZOS.map((p) => ({ ...p, a_pagar: 0, a_receber: 0, n: 0 }));
  for (const l of modelo.fatos) {
    if (l.situacao === 'realizado' || l.origem === 'transferencia' || !passaDims(l, f, ['situacao'])) continue;
    const dias = diasEntre(modelo.hoje, l.data);
    const p = dias < 0 ? r[0] : r.find((x) => x.ate != null && dias <= x.ate);
    l.tipo === 'entrada' ? (p.a_receber += l.valor) : (p.a_pagar += l.valor);
    p.n++;
  }
  return r.map((p) => ({ ...p, a_pagar: centavos(p.a_pagar), a_receber: centavos(p.a_receber) }));
}
/** Movimentos em aberto de um prazo (mesma regra de porPrazo) */
export function abertosDoPrazo(modelo, f, id) {
  return modelo.fatos.filter((l) => {
    if (l.situacao === 'realizado' || l.origem === 'transferencia' || !passaDims(l, f, ['situacao'])) return false;
    const dias = diasEntre(modelo.hoje, l.data);
    const p = dias < 0 ? PRAZOS[0] : PRAZOS.find((x) => x.ate != null && dias <= x.ate);
    return p.id === id;
  });
}

// ---------- Faturas dos cartões
/** Faturas do período (pelo mês da fatura), respeitando o filtro de cartões */
export function faturasDoPeriodo(modelo, f) {
  return modelo.faturas.filter((x) => x.mes >= f.de.slice(0, 7) && x.mes <= f.ate.slice(0, 7) && (!f.cartao_id?.length || f.cartao_id.includes(x.cartao_id)) && x.total > 0.004);
}

// ---------- Tempo
export function mesesEntreFin(de, ate) {
  const meses = [];
  let [a, m] = de.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < 600; i++) {
    const k = `${a}-${String(m).padStart(2, '0')}`;
    if (k > ate.slice(0, 7)) break;
    meses.push(k);
    if (++m > 12) { m = 1; a++; }
  }
  return meses;
}
const p2 = (n) => String(n).padStart(2, '0');
const fimDoMesISO = (k) => { const [a, m] = k.split('-').map(Number); return `${k}-${p2(new Date(a, m, 0).getDate())}`; };
function diaAntes(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const x = new Date(a, m - 1, d - 1);
  return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
}
const deslocarAno = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  return `${a + n}-${p2(m)}-${p2(Math.min(d, new Date(a + n, m, 0).getDate()))}`;
};
export const anoAnteriorFin = (f) => ({ ...f, de: deslocarAno(f.de, -1), ate: deslocarAno(f.ate, -1) });

/**
 * Fluxo mês a mês: recebido, pago, a receber, a pagar e o saldo no fim de cada mês
 * (real nos meses que já passaram, previsto do mês atual em diante).
 */
export function fluxoMensal(modelo, f, fatos) {
  const porMes = new Map(agruparFin(fatos, 'mes', ['recebido', 'pago', 'a_receber', 'a_pagar', 'fluxo']).map((g) => [g.chave, g]));
  const mesHoje = modelo.hoje.slice(0, 7);
  return mesesEntreFin(f.de, f.ate).map((mes) => {
    const g = porMes.get(mes) || { recebido: 0, pago: 0, a_receber: 0, a_pagar: 0, fluxo: 0 };
    const futuro = mes >= mesHoje;
    const fim = fimDoMesISO(mes);
    return { mes, recebido: g.recebido, pago: g.pago, a_receber: g.a_receber, a_pagar: g.a_pagar, fluxo: g.fluxo, futuro, saldo: futuro ? saldoEm(modelo, f, fim, { previsto: true }) : saldoEm(modelo, f, fim) };
  });
}

/** Ano contra ano de uma medida (jan → dez), acumulada se pedir. O ano atual para no mês de hoje. */
export function comparativoAnosFin(fatos, id, { acumulado = true, hoje } = {}) {
  const anos = [...new Set(fatos.map((l) => l.ano))].sort();
  return anos.map((ano) => {
    const doAno = fatos.filter((l) => l.ano === ano);
    const porMes = new Map(agruparFin(doAno, 'mes', [id]).map((g) => [Number(g.chave.slice(5, 7)) - 1, g[id]]));
    let soma = 0;
    const valores = Array.from({ length: 12 }, (_, m) => {
      if (hoje && ano === hoje.slice(0, 4) && m > Number(hoje.slice(5, 7)) - 1) return null;
      const v = porMes.get(m) ?? 0;
      if (!acumulado) return v;
      soma += v;
      return centavos(soma);
    });
    return { ano, valores, total: calcularFin(doAno, [id])[id] };
  });
}

/** Períodos prontos. Além dos do passado, "Próximos 3 meses" para olhar o que vem pela frente. */
export function periodosFin(hoje, modelo) {
  const a = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
  const fim = (ano, mes) => `${ano}-${p2(mes)}-${p2(new Date(ano, mes, 0).getDate())}`;
  const mesDe = (n) => { const d = new Date(a, m - 1 + n, 1); return [d.getFullYear(), d.getMonth() + 1]; };
  const [a1, m1] = mesDe(-1), [a3, m3] = mesDe(-2), [a12, m12] = mesDe(-11), [af, mf] = mesDe(2);
  return [
    { id: 'mes', nome: 'Este mês', de: `${a}-${p2(m)}-01`, ate: fim(a, m) },
    { id: 'mes-anterior', nome: 'Mês passado', de: `${a1}-${p2(m1)}-01`, ate: fim(a1, m1) },
    { id: 'proximos-3m', nome: 'Próximos 3 meses', de: `${a}-${p2(m)}-01`, ate: fim(af, mf) },
    { id: '3m', nome: 'Últimos 3 meses', de: `${a3}-${p2(m3)}-01`, ate: fim(a, m) },
    { id: '12m', nome: 'Últimos 12 meses', de: `${a12}-${p2(m12)}-01`, ate: fim(a, m) },
    { id: 'ano', nome: `Ano ${a}`, de: `${a}-01-01`, ate: `${a}-12-31` },
    { id: 'ano-anterior', nome: `Ano ${a - 1}`, de: `${a - 1}-01-01`, ate: `${a - 1}-12-31` },
    { id: 'tudo', nome: 'Tudo', de: modelo.primeiraData || `${a}-01-01`, ate: modelo.ultimaData && modelo.ultimaData > hoje ? modelo.ultimaData : hoje },
  ];
}
