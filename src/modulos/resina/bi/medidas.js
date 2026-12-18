// =====================================================================
// Painel de análise — 2) FILTROS e MEDIDAS (o papel do DAX no Power BI).
//
// - Contexto de filtro: período (de/até) + listas de produtores, fazendas, contas...
//   Lista vazia = todos. Os filtros valem para todos os gráficos ao mesmo tempo.
// - Medidas: cada uma tem nome, fórmula (mostrada na tela em "Como é calculado")
//   e a conta. Valem para o total ou para qualquer recorte (por produtor, por mês...).
// - Inteligência de tempo: mesmo período do ano anterior, série por mês, comparativo de safras.
// Sem tela: fácil de testar (tests/bi.test.js).
// =====================================================================
import { safraDe } from './modelo.js';

const centavos = (v) => Math.round(v * 100) / 100;
const dividir = (a, b) => (b ? a / b : null); // DIVIDE() do DAX: sem divisão por zero

// ---------- Contexto de filtro
/** Dimensões que podem ser filtradas: chave no fato, nome na tela e se os insumos têm essa informação */
export const DIMENSOES = {
  produtor_id: { nome: 'Produtor', plural: 'Produtores', insumos: true },
  fazenda_id: { nome: 'Fazenda', plural: 'Fazendas', insumos: false },
  titular_id: { nome: 'Conta', plural: 'Contas', insumos: true },
  motorista_id: { nome: 'Motorista', plural: 'Motoristas', insumos: false },
  caminhao_id: { nome: 'Caminhão', plural: 'Caminhões', insumos: false },
  destino: { nome: 'Destino', plural: 'Destinos', insumos: false },
};

export const filtroVazio = (de, ate) => ({ de, ate, ...Object.fromEntries(Object.keys(DIMENSOES).map((d) => [d, []])) });

/** Quantos filtros de dimensão estão ligados */
export const filtrosAtivos = (f) => Object.keys(DIMENSOES).filter((d) => f[d]?.length);

/**
 * Aplica o contexto de filtro ao modelo.
 * `semData` = ignora o período (usado no comparativo de safras, que mostra todas).
 * Insumos não têm fazenda, motorista, caminhão nem destino: esses filtros não valem para eles
 * (`insumosParciais` avisa a tela, como o Power BI faz quando não há relação entre as tabelas).
 */
export function filtrar(modelo, f, { semData = false } = {}) {
  const dims = filtrosAtivos(f);
  const naData = (d) => semData || ((!f.de || d >= f.de) && (!f.ate || d <= f.ate));
  const passa = (l, soInsumos) => dims.every((d) => (soInsumos && !DIMENSOES[d].insumos) || f[d].includes(l[d] ?? null));
  return {
    producao: modelo.producao.filter((l) => naData(l.data) && passa(l, false)),
    cargas: modelo.cargas.filter((c) => naData(c.data) && dims.every((d) => d === 'produtor_id' || f[d].includes(c[d] ?? null))),
    insumos: modelo.insumos.filter((l) => naData(l.data) && passa(l, true)),
    insumosParciais: dims.some((d) => !DIMENSOES[d].insumos),
  };
}

// ---------- Medidas
/** Soma de todas as bases de uma vez (uma passada só pelos dados) */
function bases({ producao, insumos }) {
  const b = { kg: 0, tbs: 0, valor: 0, arrendamento: 0, parte: 0, insumos: 0, cobrado: 0, proprietaria: 0 };
  const cargas = new Set(), produtores = new Set();
  for (const l of producao) {
    b.kg += l.kg; b.tbs += l.tbs; b.valor += l.valor; b.arrendamento += l.arrendamento; b.parte += l.parte;
    cargas.add(l.carga_id);
    produtores.add(l.produtor_id);
  }
  for (const l of insumos) { b.insumos += l.total; b.cobrado += l.cobrado; b.proprietaria += l.proprietaria; }
  b.cargas = cargas.size;
  b.produtores = produtores.size;
  return b;
}

/**
 * As medidas do painel. `formula` imita o DAX para quem conhece o Power BI;
 * `explica` é a mesma coisa em português simples.
 */
export const MEDIDAS = {
  kg: { nome: 'Resina', formato: 'kg', formula: 'SUM(Produção[kg])', explica: 'Soma do kg de resina de todas as cargas.', calc: (b) => b.kg },
  tbs: { nome: 'Tambores', formato: 'tbs', formula: 'SUM(Produção[Tbs])', explica: 'Soma dos tambores (Tbs) de todas as cargas.', calc: (b) => b.tbs },
  cargas: { nome: 'Cargas', formato: 'int', formula: 'DISTINCTCOUNT(Produção[Carga])', explica: 'Quantas cargas diferentes.', calc: (b) => b.cargas },
  valor: { nome: 'Valor da resina', formato: 'brl', formula: 'SUM(Produção[Valor])', explica: 'kg × R$ do kg de cada produtor em cada carga.', calc: (b) => centavos(b.valor) },
  arrendamento: { nome: 'Arrendamento', formato: 'brl', formula: 'SUM(Produção[Arrendamento])', explica: 'A parte da proprietária: a % de arrendamento do valor de cada produtor.', calc: (b) => centavos(b.arrendamento) },
  parte: { nome: 'Parte dos produtores', formato: 'brl', formula: 'SUM(Produção[Parte do produtor])', explica: 'Valor da resina menos o arrendamento.', calc: (b) => centavos(b.parte) },
  preco_medio: { nome: 'Preço médio do kg', formato: 'brl', formula: 'DIVIDE([Valor da resina], [Resina])', explica: 'Valor da resina ÷ kg. É a média ponderada pelo peso, não a média simples dos preços.', calc: (b) => dividir(b.valor, b.kg) },
  kg_tb: { nome: 'kg por tambor', formato: 'kg', formula: 'DIVIDE([Resina], [Tambores])', explica: 'Quantos kg rende, em média, cada tambor.', calc: (b) => dividir(b.kg, b.tbs) },
  kg_carga: { nome: 'kg por carga', formato: 'kg', formula: 'DIVIDE([Resina], [Cargas])', explica: 'Peso médio de uma carga.', calc: (b) => dividir(b.kg, b.cargas) },
  insumos: { nome: 'Insumos', formato: 'brl', formula: 'SUM(Insumos[Total])', explica: 'Tudo o que foi gasto em insumos (estimulante, sacos...).', calc: (b) => centavos(b.insumos) },
  insumos_proprietaria: { nome: 'Insumos pagos pela proprietária', formato: 'brl', formula: 'SUM(Insumos[Total]) − SUM(Insumos[Cobrado do produtor])', explica: 'A parte dos insumos que não é cobrada dos produtores.', calc: (b) => centavos(b.proprietaria) },
  resultado: { nome: 'Resultado da proprietária', formato: 'brl', formula: '[Arrendamento] − [Insumos pagos pela proprietária]', explica: 'O que sobra do arrendamento depois dos insumos que a proprietária pagou.', calc: (b) => centavos(b.arrendamento - b.proprietaria) },
  insumo_kg: { nome: 'Insumo por kg', formato: 'brl', formula: 'DIVIDE([Insumos], [Resina])', explica: 'Quanto de insumo foi gasto para cada kg de resina. Menor é melhor.', calc: (b) => dividir(b.insumos, b.kg) },
  produtores: { nome: 'Produtores ativos', formato: 'int', formula: 'DISTINCTCOUNT(Produção[Produtor])', explica: 'Quantos produtores entregaram resina.', calc: (b) => b.produtores },
};

/** Calcula as medidas pedidas (ou todas) num pedaço já filtrado do modelo */
export function calcular(fatos, ids = Object.keys(MEDIDAS)) {
  const b = bases(fatos);
  return Object.fromEntries(ids.map((id) => [id, MEDIDAS[id].calc(b)]));
}

/**
 * Agrupa por uma dimensão (como colocar um campo nas "Linhas" de uma matriz).
 * `chave` = coluna do fato (produtor_id, mes, safra...). Insumos só entram se tiverem essa coluna.
 * Retorna [{ chave, ...medidas }] (sem ordem).
 */
export function agrupar(fatos, chave, ids) {
  const grupos = new Map();
  const grupo = (k) => grupos.get(k) || grupos.set(k, { producao: [], insumos: [] }).get(k);
  for (const l of fatos.producao) grupo(l[chave] ?? null).producao.push(l);
  const insumosTem = fatos.insumos.length && chave in fatos.insumos[0];
  if (insumosTem) for (const l of fatos.insumos) grupo(l[chave] ?? null).insumos.push(l);
  return [...grupos].map(([k, g]) => ({ chave: k, ...calcular(g, ids) }));
}

// ---------- Inteligência de tempo
const deslocarAno = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  const ultimo = new Date(a + n, m, 0).getDate(); // 29/02 → 28/02
  return `${a + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
};
/** SAMEPERIODLASTYEAR: o mesmo período, um ano antes */
export const mesmoPeriodoAnoAnterior = (f) => ({ ...f, de: deslocarAno(f.de, -1), ate: deslocarAno(f.ate, -1) });

/** Variação em % entre dois valores (null quando não dá para comparar) */
export function variacao(atual, anterior) {
  if (atual == null || anterior == null || !anterior) return null;
  return ((atual - anterior) / Math.abs(anterior)) * 100;
}

/** Todos os meses entre duas datas ("2025-08" … "2026-07"), inclusive os sem movimento */
export function mesesEntre(de, ate) {
  const meses = [];
  let [a, m] = de.slice(0, 7).split('-').map(Number);
  const fim = ate.slice(0, 7);
  for (let i = 0; i < 600; i++) {
    const k = `${a}-${String(m).padStart(2, '0')}`;
    if (k > fim) break;
    meses.push(k);
    if (++m > 12) { m = 1; a++; }
  }
  return meses;
}

/** Série mês a mês de uma medida no período (mês sem nada = 0, ou null nas médias) */
export function serieMensal(fatos, de, ate, id) {
  const porMes = new Map(agrupar(fatos, 'mes', [id]).map((g) => [g.chave, g[id]]));
  const media = ['preco_medio', 'kg_tb', 'kg_carga', 'insumo_kg'].includes(id);
  return mesesEntre(de, ate).map((mes) => ({ mes, valor: porMes.get(mes) ?? (media ? null : 0) }));
}

/**
 * Comparativo de safras: para cada safra, a medida em cada mês (agosto → julho).
 * `acumulado` = soma corrida (o "running total" do DAX). Só medidas de soma fazem sentido acumuladas.
 * A safra que ainda não terminou para no mês de `hoje` (não desenha zeros no futuro).
 */
export function comparativoSafras(fatos, id, { acumulado = false, hoje } = {}) {
  const safras = [...new Set(fatos.producao.map((l) => l.safra))].sort();
  const safraAtual = hoje ? safraDe(hoje) : null;
  const mesAtual = hoje ? (Number(hoje.slice(5, 7)) + 4) % 12 : 11;
  const media = ['preco_medio', 'kg_tb', 'kg_carga', 'insumo_kg'].includes(id);
  return safras.map((safra) => {
    const daSafra = { producao: fatos.producao.filter((l) => l.safra === safra), insumos: fatos.insumos.filter((l) => l.safra === safra) };
    const porMes = new Map(agrupar(daSafra, 'mes_safra', [id]).map((g) => [g.chave, g[id]]));
    let soma = 0;
    const valores = Array.from({ length: 12 }, (_, m) => {
      if (safra === safraAtual && m > mesAtual) return null;
      const v = porMes.get(m) ?? (media ? null : 0);
      if (!acumulado || media) return v;
      soma += v || 0;
      return centavos(soma);
    });
    return { safra, valores, total: calcular(daSafra, [id])[id] };
  });
}

// ---------- Presets de período (os botões rápidos do filtro de data)
export function periodosRapidos(hoje, modelo) {
  const a = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
  const p2 = (n) => String(n).padStart(2, '0');
  const fimMes = (ano, mes) => `${ano}-${p2(mes)}-${p2(new Date(ano, mes, 0).getDate())}`;
  const safra = safraDe(hoje), s0 = Number(safra.slice(0, 4));
  const doze = new Date(a, m - 12, 1);
  return [
    { id: 'safra', nome: `Safra ${safra}`, de: `${s0}-08-01`, ate: `${s0 + 1}-07-31` },
    { id: 'safra-anterior', nome: `Safra ${s0 - 1}/${s0}`, de: `${s0 - 1}-08-01`, ate: `${s0}-07-31` },
    { id: 'mes', nome: 'Este mês', de: `${a}-${p2(m)}-01`, ate: fimMes(a, m) },
    { id: '12m', nome: 'Últimos 12 meses', de: `${doze.getFullYear()}-${p2(doze.getMonth() + 1)}-01`, ate: fimMes(a, m) },
    { id: 'ano', nome: `Ano ${a}`, de: `${a}-01-01`, ate: `${a}-12-31` },
    { id: 'tudo', nome: 'Tudo', de: modelo.primeiraData || `${a}-01-01`, ate: modelo.ultimaData && modelo.ultimaData > hoje ? modelo.ultimaData : hoje },
  ];
}
