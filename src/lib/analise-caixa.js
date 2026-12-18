// =====================================================================
// Análise do Caixa da Família (estilo Power BI): MODELO, FILTROS e MEDIDAS.
//
// Modelo: uma linha por movimento que conta no relatório
//   - lançamentos do caixa (entradas e saídas), sem transferências e sem pagamento de fatura
//     (as compras do cartão já entram pelas parcelas: senão contaria duas vezes)
//   - parcelas do cartão, pelo mês da fatura (reembolso entra negativo)
// É a mesma regra do Relatório (saidasReais/entradas em calculos.js).
// Sem tela: fácil de testar (tests/analise-caixa.test.js).
// =====================================================================
import { dataDeReferencia } from './calculos.js';

const GRUPOS_SEPARADOS = ['Fazenda', 'Empresa']; // mesma lista de store.js (áreas fora do "Resumo da casa")
const centavos = (v) => Math.round(v * 100) / 100;
const dividir = (a, b) => (b ? a / b : null);

/** `base`: vencimento, competencia ou pagamento (como no Relatório). Cartão: sempre o mês da fatura. */
export function montarModeloCaixa(t, base = 'vencimento') {
  const categorias = new Map((t.categorias || []).map((c) => [c.id, c]));
  const dimsCategoria = (id) => {
    const c = categorias.get(id);
    const grupo = c?.grupo || 'Sem grupo';
    return { categoria_id: id ?? null, grupo, area: GRUPOS_SEPARADOS.includes(grupo) ? grupo : 'Casa' };
  };
  const quando = (data) => ({ data, mes: data.slice(0, 7), ano: data.slice(0, 4) });
  const fatos = [];

  for (const l of t.lancamentos || []) {
    if (l.transferencia || l.fatura_cartao_id || (l.tipo !== 'entrada' && l.tipo !== 'saida')) continue;
    const data = dataDeReferencia(l, base);
    const valor = Number(l.valor);
    if (!data || !Number.isFinite(valor)) continue;
    fatos.push({
      ...quando(data), ...dimsCategoria(l.categoria_id), tipo: l.tipo === 'entrada' ? 'entrada' : 'gasto', valor,
      origem: 'caixa', conta_id: l.conta_id ?? null, cartao_id: null, pessoa_id: l.pessoa_id ?? null,
      situacao: l.pago ? 'pago' : 'aberto', descricao: l.descricao || '', id: l.id,
    });
  }

  const compras = new Map((t.compras_cartao || []).map((c) => [c.id, c]));
  for (const p of t.parcelas || []) {
    const c = compras.get(p.compra_id);
    const valor = Number(p.valor);
    if (!c || typeof p.fatura_mes !== 'string' || !Number.isFinite(valor)) continue;
    fatos.push({
      ...quando(p.fatura_mes), ...dimsCategoria(c.categoria_id), tipo: 'gasto', valor,
      origem: 'cartao', conta_id: null, cartao_id: c.cartao_id ?? null, pessoa_id: c.pessoa_id ?? null,
      situacao: 'cartao', descricao: c.descricao || '', id: p.id,
    });
  }

  const datas = fatos.map((f) => f.data).sort();
  return { fatos, primeiraData: datas[0] || null, ultimaData: datas.at(-1) || null, anos: [...new Set(fatos.map((f) => f.ano))].sort() };
}

// ---------- Contexto de filtro
export const DIMENSOES_CAIXA = {
  area: { nome: 'Área', plural: 'Áreas' },
  grupo: { nome: 'Grupo', plural: 'Grupos' },
  categoria_id: { nome: 'Categoria', plural: 'Categorias' },
  origem: { nome: 'Onde', plural: 'Caixa ou cartão' },
  conta_id: { nome: 'Conta', plural: 'Contas' },
  cartao_id: { nome: 'Cartão', plural: 'Cartões' },
  pessoa_id: { nome: 'Pessoa', plural: 'Pessoas' },
  situacao: { nome: 'Situação', plural: 'Situação' },
};
export const filtroVazioCaixa = (de, ate) => ({ de, ate, ...Object.fromEntries(Object.keys(DIMENSOES_CAIXA).map((d) => [d, []])) });
export const filtrosAtivosCaixa = (f) => Object.keys(DIMENSOES_CAIXA).filter((d) => f[d]?.length);

export function filtrarCaixa(modelo, f) {
  const dims = filtrosAtivosCaixa(f);
  return modelo.fatos.filter((l) => (!f.de || l.data >= f.de) && (!f.ate || l.data <= f.ate) && dims.every((d) => f[d].includes(l[d] ?? null)));
}

// ---------- Medidas
function bases(fatos) {
  const b = { entradas: 0, gastos: 0, cartao: 0, caixa: 0, aPagar: 0, aReceber: 0, nGastos: 0 };
  for (const l of fatos) {
    if (l.tipo === 'entrada') { b.entradas += l.valor; if (l.situacao === 'aberto') b.aReceber += l.valor; continue; }
    b.gastos += l.valor; b.nGastos++;
    if (l.origem === 'cartao') b.cartao += l.valor; else b.caixa += l.valor;
    if (l.situacao === 'aberto') b.aPagar += l.valor;
  }
  return b;
}

export const MEDIDAS_CAIXA = {
  gastos: { nome: 'Gastos', formato: 'brl', formula: 'SUM(Movimentos[Gasto])', explica: 'Saídas do caixa e parcelas do cartão (pelo mês da fatura). Sem transferências e sem o pagamento da fatura, para não contar duas vezes.', calc: (b) => centavos(b.gastos), menorMelhor: true },
  entradas: { nome: 'Entradas', formato: 'brl', formula: 'SUM(Movimentos[Entrada])', explica: 'Tudo o que entrou (vendas, rendimentos...). Sem transferências entre contas.', calc: (b) => centavos(b.entradas) },
  resultado: { nome: 'Resultado', formato: 'brl', formula: '[Entradas] − [Gastos]', explica: 'Quanto sobrou (ou faltou) no período.', calc: (b) => centavos(b.entradas - b.gastos) },
  margem: { nome: 'Sobra das entradas', formato: 'pct', formula: 'DIVIDE([Resultado], [Entradas])', explica: 'Quanto das entradas sobrou depois dos gastos.', calc: (b) => (b.entradas ? ((b.entradas - b.gastos) / b.entradas) * 100 : null) },
  cartao: { nome: 'Gasto no cartão', formato: 'brl', formula: 'CALCULATE([Gastos], Movimentos[Onde] = "Cartão")', explica: 'Parcelas das faturas do período (reembolso abate).', calc: (b) => centavos(b.cartao), menorMelhor: true },
  pct_cartao: { nome: '% no cartão', formato: 'pct', formula: 'DIVIDE([Gasto no cartão], [Gastos])', explica: 'Quanto dos gastos foi no cartão.', calc: (b) => (b.gastos ? (b.cartao / b.gastos) * 100 : null), menorMelhor: true },
  a_pagar: { nome: 'Em aberto (a pagar)', formato: 'brl', formula: 'CALCULATE([Gastos], Movimentos[Situação] = "Em aberto")', explica: 'Saídas do caixa no período que ainda não foram pagas (o cartão fica de fora).', calc: (b) => centavos(b.aPagar), menorMelhor: true },
  a_receber: { nome: 'A receber', formato: 'brl', formula: 'CALCULATE([Entradas], Movimentos[Situação] = "Em aberto")', explica: 'Entradas no período que ainda não foram recebidas.', calc: (b) => centavos(b.aReceber) },
  lancamentos: { nome: 'Lançamentos de gasto', formato: 'int', formula: 'COUNTROWS(FILTER(Movimentos, [Gasto]))', explica: 'Quantos gastos (cada parcela conta como um).', calc: (b) => b.nGastos },
  ticket: { nome: 'Gasto médio', formato: 'brl', formula: 'DIVIDE([Gastos], [Lançamentos de gasto])', explica: 'Valor médio de cada gasto.', calc: (b) => dividir(b.gastos, b.nGastos), menorMelhor: true },
};

export function calcularCaixa(fatos, ids = Object.keys(MEDIDAS_CAIXA)) {
  const b = bases(fatos);
  return Object.fromEntries(ids.map((id) => [id, MEDIDAS_CAIXA[id].calc(b)]));
}

/** Agrupa por uma coluna do fato (categoria_id, mes, area...): [{ chave, ...medidas }] */
export function agruparCaixa(fatos, chave, ids) {
  const g = new Map();
  for (const l of fatos) {
    const k = l[chave] ?? null;
    (g.get(k) || g.set(k, []).get(k)).push(l);
  }
  return [...g].map(([k, ls]) => ({ chave: k, ...calcularCaixa(ls, ids) }));
}

// ---------- Tempo
export function mesesEntreCaixa(de, ate) {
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
const deslocarAno = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  return `${a + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, new Date(a + n, m, 0).getDate())).padStart(2, '0')}`;
};
export const anoAnteriorCaixa = (f) => ({ ...f, de: deslocarAno(f.de, -1), ate: deslocarAno(f.ate, -1) });

/** Série mês a mês de várias medidas (mês sem movimento = 0) */
export function serieMensalCaixa(fatos, de, ate, ids) {
  const porMes = new Map(agruparCaixa(fatos, 'mes', ids).map((g) => [g.chave, g]));
  return mesesEntreCaixa(de, ate).map((mes) => ({ mes, ...Object.fromEntries(ids.map((id) => [id, porMes.get(mes)?.[id] ?? (MEDIDAS_CAIXA[id].formato === 'pct' ? null : 0)])) }));
}

/** Ano contra ano: para cada ano, a medida em cada mês (jan → dez), acumulada se pedir. O ano atual para no mês de hoje. */
export function comparativoAnos(fatos, id, { acumulado = true, hoje } = {}) {
  const anos = [...new Set(fatos.map((l) => l.ano))].sort();
  return anos.map((ano) => {
    const doAno = fatos.filter((l) => l.ano === ano);
    const porMes = new Map(agruparCaixa(doAno, 'mes', [id]).map((g) => [Number(g.chave.slice(5, 7)) - 1, g[id]]));
    let soma = 0;
    const valores = Array.from({ length: 12 }, (_, m) => {
      if (hoje && ano === hoje.slice(0, 4) && m > Number(hoje.slice(5, 7)) - 1) return null;
      const v = porMes.get(m) ?? 0;
      if (!acumulado) return v;
      soma += v;
      return centavos(soma);
    });
    return { ano, valores, total: calcularCaixa(doAno, [id])[id] };
  });
}

export function periodosCaixa(hoje, modelo) {
  const a = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
  const p2 = (n) => String(n).padStart(2, '0');
  const fim = (ano, mes) => `${ano}-${p2(mes)}-${p2(new Date(ano, mes, 0).getDate())}`;
  const mesAntes = (n) => { const d = new Date(a, m - 1 - n, 1); return [d.getFullYear(), d.getMonth() + 1]; };
  const [a1, m1] = mesAntes(1), [a3, m3] = mesAntes(2), [a12, m12] = mesAntes(11);
  return [
    { id: 'mes', nome: 'Este mês', de: `${a}-${p2(m)}-01`, ate: fim(a, m) },
    { id: 'mes-anterior', nome: 'Mês passado', de: `${a1}-${p2(m1)}-01`, ate: fim(a1, m1) },
    { id: '3m', nome: 'Últimos 3 meses', de: `${a3}-${p2(m3)}-01`, ate: fim(a, m) },
    { id: '12m', nome: 'Últimos 12 meses', de: `${a12}-${p2(m12)}-01`, ate: fim(a, m) },
    { id: 'ano', nome: `Ano ${a}`, de: `${a}-01-01`, ate: `${a}-12-31` },
    { id: 'ano-anterior', nome: `Ano ${a - 1}`, de: `${a - 1}-01-01`, ate: `${a - 1}-12-31` },
    { id: 'tudo', nome: 'Tudo', de: modelo.primeiraData || `${a}-01-01`, ate: modelo.ultimaData && modelo.ultimaData > hoje ? modelo.ultimaData : hoje },
  ];
}
