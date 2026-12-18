// =====================================================================
// Painel de análise da Resina — 4) RELATÓRIO. Filtros no topo valem para tudo;
// clicar numa barra filtra (ou abre) aquele pedaço, como no Power BI.
// Carregado só quando a pessoa abre o Painel (o ECharts não pesa nas outras telas).
// =====================================================================
import { local } from '../../../lib/local-db.js';
import { brl, esc, hojeISO, dataCompleta } from '../../../lib/format.js';
import { icone, dialogo, toast } from '../../../lib/ui.js';
import { store } from '../../../lib/store.js';
import { nomeProdutor, corProdutor, fazenda, titular, motorista, caminhao, bolinha } from '../comum.js';
import { aReceberPorConta, creditosDoCaixa } from '../calculos.js';
import { montarModelo, limitesDaSafra } from './modelo.js';
import {
  DIMENSOES, MEDIDAS, filtrar, filtrosAtivos, calcular, agrupar, serieMensal, comparativoSafras,
  mesmoPeriodoAnoAnterior, variacao, periodosRapidos, mesesEntre,
} from './medidas.js';
import { cores, base, eixoCategoria, eixoValor, desenhar, liberarSoltos, cliqueNaColuna } from '../../../components/graficos.js';

// ---------- o que a pessoa escolheu (fica guardado neste aparelho)
const CHAVE = 'caixa-painel-resina'; // só os filtros escolhidos no Painel (os dados ficam no banco, que esta tela só lê)
const PADRAO = { preset: 'safra', de: null, ate: null, dims: {}, metrica: 'kg', quebra: 'fazenda_id', linhas: 'produtor_id', ordem: ['kg', true], acumulado: true };
let estado = (() => {
  try { return { ...PADRAO, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }; } catch { return { ...PADRAO }; }
})();
const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch { /* sem armazenamento: só não lembra */ } };
let pilhaVoltar = []; // filtros antes de cada "abrir" (drill), para o botão Voltar
let focoDepois = null;

window.addEventListener('hashchange', () => setTimeout(liberarSoltos, 0));

// ---------- formatos
const KPIS = ['kg', 'tbs', 'cargas', 'valor', 'arrendamento', 'preco_medio', 'insumos', 'resultado'];
const MENOR_MELHOR = new Set(['insumos', 'insumo_kg', 'insumos_proprietaria']);
const MEDIAS = new Set(['preco_medio', 'kg_tb', 'kg_carga', 'insumo_kg']);
const SOMA = (id) => !MEDIAS.has(id) && id !== 'produtores';
const SO_PRODUCAO = new Set(['kg', 'tbs', 'cargas', 'valor', 'arrendamento', 'parte', 'preco_medio', 'kg_tb', 'kg_carga', 'produtores']);
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_SAFRA = ['ago', 'set', 'out', 'nov', 'dez', 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul'];
const rotMes = (k) => `${MESES[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`;
const num = (v, casas = 0) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: 0 });
const compacto = (v) => Number(v || 0).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

/** Valor de uma medida formatado. `curto` = para eixos e rótulos (12,3 mil kg) */
function fmt(id, v, curto = false) {
  if (v == null || Number.isNaN(v)) return '—';
  const f = MEDIDAS[id].formato;
  if (f === 'brl') return MEDIAS.has(id) ? brl(v) : curto && Math.abs(v) >= 10000 ? `R$ ${compacto(v)}` : brl(v);
  if (f === 'kg') return MEDIAS.has(id) ? `${num(v, 1)} kg` : curto ? `${compacto(v)} kg` : `${num(v)} kg`;
  if (f === 'tbs') return curto ? compacto(v) : `${num(v, 1)} Tbs`;
  return num(v);
}
const eixo = (id) => (v) => (MEDIDAS[id].formato === 'brl' ? (Math.abs(v) >= 1000 ? `R$ ${compacto(v)}` : `R$ ${num(v, 2)}`) : compacto(v));

const NULOS = { produtor_id: 'Produtor excluído', fazenda_id: 'Sem fazenda', titular_id: 'Sem conta', motorista_id: 'Sem motorista', caminhao_id: 'Sem caminhão', destino: 'Sem destino' };
function nomeDim(dim, v) {
  if (dim === 'mes') return rotMes(v);
  if (dim === 'safra') return `Safra ${v}`;
  if (dim === 'data') return dataCompleta(v);
  if (v == null) return NULOS[dim];
  switch (dim) {
    case 'produtor_id': return nomeProdutor(v);
    case 'fazenda_id': return fazenda(v)?.nome ?? 'Fazenda excluída';
    case 'titular_id': return titular(v)?.nome ?? 'Conta excluída';
    case 'motorista_id': return motorista(v)?.nome ?? 'Motorista excluído';
    case 'caminhao_id': { const c = caminhao(v); return c ? [c.nome, c.descricao].filter(Boolean).join(' · ') : 'Caminhão excluído'; }
    default: return String(v);
  }
}
// valores das dimensões viajam em atributos data-*: null vira um código
const NULO = '__nenhum__';
const codificar = (v) => (v == null ? NULO : String(v));
const decodificar = (s) => (s === NULO ? null : s);

// ---------- período e filtros
function contexto(modelo) {
  const hoje = hojeISO();
  const presets = periodosRapidos(hoje, modelo);
  let { de, ate } = estado;
  const p = presets.find((x) => x.id === estado.preset);
  if (p) ({ de, ate } = p);
  if (!de || !ate) ({ de, ate } = presets[0]);
  if (de > ate) [de, ate] = [ate, de];
  const f = { de, ate };
  for (const d of Object.keys(DIMENSOES)) f[d] = estado.dims[d] || [];
  return { hoje, presets, f };
}
const aplicarFiltro = (mudar, foco) => (ctx) => { mudar(); guardar(); focoDepois = foco; ctx.atualizar(); };
function abrir(ctx, f, mudancas, aviso) {
  pilhaVoltar.push(JSON.stringify({ preset: estado.preset, de: estado.de, ate: estado.ate, dims: estado.dims }));
  Object.assign(estado, mudancas);
  guardar();
  focoDepois = '[data-voltar]';
  if (aviso) toast(aviso);
  ctx.atualizar();
}
const alternarValor = (dim, valor) => {
  const atual = new Set(estado.dims[dim] || []);
  atual.has(valor) ? atual.delete(valor) : atual.add(valor);
  estado.dims = { ...estado.dims, [dim]: [...atual] };
};

// ---------- tela
export async function renderPainel(el, ctx) {
  const tabelas = local.tabelas();
  const modelo = montarModelo(tabelas);
  if (!modelo.producao.length) {
    el.innerHTML = `<div class="card mx-auto mt-4 max-w-xl animate-entrar">
      <p class="font-semibold">Ainda não há cargas para analisar</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">O painel monta os gráficos a partir das cargas e dos insumos. Registre uma carga ou importe a planilha de produção.</p>
      <div class="mt-4 flex flex-wrap gap-2"><a href="#carga" class="btn-primario">${icone('mais')} Registrar carga</a><a href="#resina" class="btn-neutro">${icone('enviar')} Importar planilha</a></div></div>`;
    return;
  }
  const { hoje, presets, f } = contexto(modelo);
  const fatos = filtrar(modelo, f);
  const fAnt = mesmoPeriodoAnoAnterior(f);
  const fatosAnt = filtrar(modelo, fAnt);
  const med = calcular(fatos);
  // período que ainda não terminou (ex.: safra atual): compara só até a mesma data do ano anterior
  const ateHoje = f.ate > hoje && f.de <= hoje;
  const fComp = ateHoje ? { ...f, ate: hoje } : f;
  const fCompAnt = mesmoPeriodoAnoAnterior(fComp);
  // sem dados desde o começo do período anterior, a comparação seria com um pedaço só: melhor não mostrar
  const antCompleto = Boolean(modelo.primeiraData) && modelo.primeiraData <= fCompAnt.de;
  const medAnt = antCompleto ? calcular(filtrar(modelo, fCompAnt)) : {};
  const m = estado.metrica in MEDIDAS ? estado.metrica : 'kg';
  const nomeM = MEDIDAS[m].nome;
  const ativos = filtrosAtivos(f);

  // a receber hoje (saldo da conta corrente), nas contas filtradas
  const titularIds = f.titular_id.length ? f.titular_id.filter(Boolean) : store.resina_titulares.map((t) => t.id);
  const itensPorCarga = new Map();
  for (const i of tabelas.resina_carga_itens) (itensPorCarga.get(i.carga_id) || itensPorCarga.set(i.carga_id, []).get(i.carga_id)).push(i);
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const aReceber = titularIds.length
    ? aReceberPorConta(tabelas.resina_cargas, itensPorCarga, [...tabelas.resina_movimentos, ...creditosDoCaixa(tabelas.lancamentos)], tabelas.resina_insumos, titularIds, amanha).reduce((s, x) => s + x.aReceber, 0)
    : null;

  const presetAtual = presets.find((p) => p.id === estado.preset);
  const textoPeriodo = `${dataCompleta(f.de)} a ${dataCompleta(f.ate)}`;
  const textoAnterior = ateHoje ? `mesma época de ${fCompAnt.ate.slice(0, 4)} (até ${dataCompleta(fCompAnt.ate).slice(0, 5)})`
    : `mesmo período de ${fAnt.de.slice(0, 4) === fAnt.ate.slice(0, 4) ? fAnt.de.slice(0, 4) : `${fAnt.de.slice(0, 4)}/${fAnt.ate.slice(2, 4)}`}`;

  el.innerHTML = `<div class="grid gap-4 animate-entrar">
    ${secaoFiltros(modelo, f, presets, ativos)}

    <section aria-labelledby="t-kpi">
      <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="t-kpi" class="text-sm font-semibold text-stone-600 dark:text-stone-400">${presetAtual ? esc(presetAtual.nome) : 'Período escolhido'} · ${textoPeriodo}</h2>
        <span class="flex flex-wrap gap-x-4 gap-y-1">
          <a href="#resina" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Produção do mês</a>
          <a href="#financeiro" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Painel financeiro</a>
          <button type="button" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300" data-formulas>Como cada número é calculado</button>
        </span>
      </div>
      <p class="sr-only">Toque num indicador para ver ele nos gráficos abaixo.</p>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        ${KPIS.map((id) => kpi(id, med[id], medAnt[id], m === id, textoAnterior, fatos.insumosParciais && !SO_PRODUCAO.has(id))).join('')}
        <div class="kpi kpi-fixo">
          <span class="kpi-rotulo">${icone('dinheiro', 'size-4')} A receber hoje</span>
          <span class="kpi-valor">${aReceber == null ? '—' : brl(aReceber)}</span>
          <span class="kpi-nota">${f.titular_id.length ? 'nas contas filtradas' : 'saldo de todas as contas'} · <a href="#conta-corrente" class="underline underline-offset-2">conta corrente</a></span>
        </div>
      </div>
    </section>

    ${!fatos.producao.length ? `<div class="card" role="status"><p class="font-semibold">Nada encontrado com estes filtros</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">Troque o período ou tire algum filtro.</p>
      ${ativos.length ? '<button type="button" class="btn-sec mt-3" data-limpar>Tirar os filtros</button>' : ''}</div>` : `
    <section class="card" aria-labelledby="t-mensal">
      ${cabecalho('t-mensal', `${nomeM} por ${mesesEntre(f.de, f.ate).length > 1 ? 'mês' : 'dia'}`, mesesEntre(f.de, f.ate).length > 1 ? 'Toque numa barra para abrir aquele mês. A linha cinza é o mesmo mês do ano anterior.' : 'Cada barra é um dia com carga.')}
      <div data-grafico="mensal" class="h-72 w-full"></div>
    </section>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-prod">
        ${cabecalho('t-prod', `${nomeM} por produtor`, 'Toque num produtor para filtrar o painel inteiro por ele.')}
        <div data-grafico="produtores" class="w-full" style="height:${Math.max(160, 44 + agrupar({ ...fatos, insumos: [] }, 'produtor_id', ['kg']).length * 38)}px"></div>
      </section>
      <section class="card" aria-labelledby="t-safras">
        ${cabecalho('t-safras', `Comparativo de safras · ${nomeM}`, 'Agosto a julho. A safra atual fica colorida; as anteriores, em cinza.',
          `<label class="flex items-center gap-2 text-sm font-medium"><input type="checkbox" class="size-5 accent-brand-600" data-acumulado ${estado.acumulado && SOMA(m) ? 'checked' : ''} ${SOMA(m) ? '' : 'disabled'}> Acumulado</label>`)}
        <div data-grafico="safras" class="h-72 w-full"></div>
      </section>
    </div>

    <section class="card" aria-labelledby="t-calor">
      ${cabecalho('t-calor', `Mapa de ${nomeM.toLowerCase()} · produtor × ${mesesEntre(f.de, f.ate).length > 24 ? 'safra' : 'mês'}`, 'Quanto mais escuro, maior. Mostra quem parou de entregar e os meses fortes de cada um.')}
      <div data-grafico="calor" class="w-full" style="height:${Math.max(200, 90 + agrupar(fatos, 'produtor_id', ['kg']).length * 34)}px"></div>
    </section>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-quebra">
        ${cabecalho('t-quebra', `${nomeM} por ${DIMENSOES[estado.quebra]?.nome.toLowerCase() || 'fazenda'}`, 'Toque numa barra para filtrar.')}
        <div class="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Separar por">
          ${['fazenda_id', 'titular_id', 'motorista_id', 'caminhao_id', 'destino'].map((d) => `<button type="button" class="chip" data-quebra="${d}" aria-pressed="${estado.quebra === d}">${DIMENSOES[d].nome}</button>`).join('')}
        </div>
        <div data-grafico="quebra" class="w-full" style="height:${Math.max(160, 44 + agrupar(fatos, estado.quebra, ['kg']).length * 38)}px"></div>
      </section>
      ${secaoInsumos(fatos)}
    </div>

    ${secaoMatriz(fatos, med)}`}
  </div>`;

  if (fatos.producao.length) {
    liberarSoltos();
    const c = cores();
    graficoMensal(el, ctx, c, fatos, fatosAnt, f, fAnt, m);
    graficoProdutores(el, ctx, c, fatos, m, med);
    graficoSafras(el, ctx, c, filtrar(modelo, f, { semData: true }), m, hoje);
    graficoCalor(el, ctx, c, fatos, f, m);
    graficoQuebra(el, ctx, c, fatos, m);
    graficoInsumos(el, ctx, c, fatos);
  }
  ligarEventos(el, ctx, modelo, f, fatos, med);
  if (focoDepois) { el.querySelector(focoDepois)?.focus({ preventScroll: true }); focoDepois = null; }
}

const cabecalho = (id, titulo, dica, extra = '') => `
  <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
    <div class="min-w-0"><h2 id="${id}" class="font-semibold">${esc(titulo)}</h2><p class="text-sm text-stone-600 dark:text-stone-400">${esc(dica)}</p></div>${extra}
  </div>`;

function kpi(id, v, ant, ativo, textoAnterior, parcial) {
  const d = variacao(v, ant);
  let nota;
  if (d == null) nota = `<span class="kpi-nota">${ant === undefined ? 'os dados começam depois do' : 'sem dados para comparar com'} ${esc(textoAnterior)}</span>`;
  else {
    const subiu = d >= 0;
    const bom = MENOR_MELHOR.has(id) ? !subiu : subiu;
    nota = `<span class="kpi-nota ${Math.abs(d) < 0.05 ? '' : bom ? 'valor-entrada' : 'valor-saida'}">
      ${icone(subiu ? 'entrada' : 'saida', 'inline size-3.5 align-[-2px]')}<span class="sr-only">${subiu ? 'subiu' : 'caiu'}</span>
      <strong>${num(Math.abs(d), 1)}%</strong> <span class="text-stone-600 dark:text-stone-400">vs ${esc(textoAnterior)}</span></span>`;
  }
  return `<button type="button" class="kpi" data-metrica="${id}" aria-pressed="${ativo}" title="${esc(MEDIDAS[id].explica)}">
    <span class="kpi-rotulo">${esc(MEDIDAS[id].nome)}${parcial ? ' <span class="selo selo-neutro" title="Insumos não têm fazenda, motorista, caminhão nem destino">sem esse filtro</span>' : ''}</span>
    <span class="kpi-valor">${fmt(id, v)}</span>${nota}</button>`;
}

function secaoFiltros(modelo, f, presets, ativos) {
  const personalizado = !presets.some((p) => p.id === estado.preset);
  const chips = ativos.flatMap((d) => f[d].map((v) => `<li><button type="button" class="chip chip-filtro" data-tirar="${d}" data-valor="${esc(codificar(v))}"
      aria-label="Tirar o filtro ${esc(DIMENSOES[d].nome)}: ${esc(nomeDim(d, v))}">${d === 'produtor_id' ? bolinha(corProdutor(v), 'size-2.5') : ''}<span class="text-stone-600 dark:text-stone-400">${DIMENSOES[d].nome}:</span> ${esc(nomeDim(d, v))} ${icone('x', 'size-3.5')}</button></li>`));
  return `<section class="card grid gap-3 p-3 sm:p-4" aria-label="Filtros do painel">
    <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Período">
      ${icone('calendario', 'size-4 text-stone-500 mr-1')}
      ${presets.map((p) => `<button type="button" class="chip" data-preset="${p.id}" aria-pressed="${estado.preset === p.id}">${esc(p.nome)}</button>`).join('')}
      <button type="button" class="chip" data-preset="personalizado" aria-pressed="${personalizado}">Escolher datas</button>
    </div>
    ${personalizado ? `<div class="flex flex-wrap items-end gap-2">
      <label class="grid gap-1 text-sm font-semibold">De<input type="date" class="campo min-h-10 py-1.5" name="de" value="${f.de}"></label>
      <label class="grid gap-1 text-sm font-semibold">Até<input type="date" class="campo min-h-10 py-1.5" name="ate" value="${f.ate}"></label>
    </div>` : ''}
    <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por">
      ${icone('busca', 'size-4 text-stone-500 mr-1')}
      ${Object.entries(DIMENSOES).map(([d, info]) => {
        const n = f[d].length;
        const opcoes = valoresDe(modelo, d).length;
        if (opcoes < 2 && !n) return '';
        return `<button type="button" class="chip" data-abrir-filtro="${d}" aria-haspopup="dialog" aria-pressed="${n > 0}">${info.plural}${n ? ` <span class="selo selo-ok">${n}</span>` : ''} ${icone('direita', 'size-3.5 rotate-90')}</button>`;
      }).join('')}
    </div>
    ${chips.length || pilhaVoltar.length ? `<div class="flex flex-wrap items-center gap-1.5 border-t border-stone-200 pt-3 dark:border-stone-800">
      ${pilhaVoltar.length ? `<button type="button" class="chip" data-voltar>${icone('esquerda', 'size-3.5')} Voltar</button>` : ''}
      <ul class="contents">${chips.join('')}</ul>
      ${chips.length ? '<button type="button" class="ml-auto text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300" data-limpar>Limpar filtros</button>' : ''}
    </div>` : ''}
  </section>`;
}

/** Valores que existem numa dimensão (para a lista do filtro), do maior para o menor em kg */
function valoresDe(modelo, d) {
  const kg = new Map();
  for (const l of modelo.producao) kg.set(l[d] ?? null, (kg.get(l[d] ?? null) || 0) + l.kg);
  if (DIMENSOES[d].insumos) for (const l of modelo.insumos) if (!kg.has(l[d] ?? null)) kg.set(l[d] ?? null, 0);
  return [...kg].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

function secaoInsumos(fatos) {
  const linhas = agrupar(fatos, 'produtor_id', ['kg', 'insumos', 'insumo_kg']).filter((l) => l.insumos > 0 || l.kg > 0);
  const total = calcular(fatos, ['insumo_kg']).insumo_kg;
  const alertas = linhas.filter((l) => (l.insumos > 0 && !l.kg) || (l.insumo_kg != null && total && l.insumo_kg >= total * 1.25));
  return `<section class="card" aria-labelledby="t-ins">
    ${cabecalho('t-ins', 'Insumo gasto por kg de resina', `Por produtor. A linha tracejada é a média${total ? ` (${brl(total)} por kg)` : ''}. Menor é melhor.`)}
    ${fatos.insumosParciais ? '<p class="mb-2 rounded-lg bg-stone-100 px-3 py-2 text-sm dark:bg-stone-800">Os insumos não têm fazenda, motorista, caminhão nem destino: aqui eles aparecem sem esses filtros.</p>' : ''}
    ${linhas.some((l) => l.insumos > 0) ? `<div data-grafico="insumos" class="w-full" style="height:${Math.max(160, 44 + linhas.length * 38)}px"></div>` : '<p class="text-sm text-stone-600 dark:text-stone-400">Nenhum insumo lançado no período.</p>'}
    ${alertas.length ? `<ul class="mt-3 grid gap-1.5">${alertas.map((l) => `<li class="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
      ${icone('alerta', 'size-4 mt-0.5')}<span><strong>${esc(nomeProdutor(l.chave))}</strong>: ${!l.kg ? `usou ${brl(l.insumos)} em insumos e não entregou resina no período.` : `${brl(l.insumo_kg)} por kg, ${num((l.insumo_kg / total - 1) * 100)}% acima da média. Pode ser desperdício ou resina que não chegou nas cargas.`}</span></li>`).join('')}</ul>` : ''}
  </section>`;
}

// ---------- matriz (a "tabela dinâmica"): também é a versão em texto de todos os gráficos
const LINHAS_MATRIZ = { produtor_id: 'Produtor', fazenda_id: 'Fazenda', titular_id: 'Conta', motorista_id: 'Motorista', caminhao_id: 'Caminhão', destino: 'Destino', mes: 'Mês', safra: 'Safra' };
const COLUNAS = ['cargas', 'tbs', 'kg', 'kg_tb', 'valor', 'preco_medio', 'arrendamento', 'parte', 'insumos', 'insumo_kg', 'resultado'];

function linhasMatriz(fatos) {
  const dim = estado.linhas in LINHAS_MATRIZ ? estado.linhas : 'produtor_id';
  const linhas = agrupar(fatos, dim, COLUNAS).map((l) => ({ ...l, _nome: nomeDim(dim, l.chave) }));
  const insumosTem = dim in (fatos.insumos[0] || { produtor_id: 1, titular_id: 1, mes: 1, safra: 1 });
  if (!insumosTem) for (const l of linhas) for (const k of ['insumos', 'insumo_kg', 'resultado']) l[k] = null;
  const [col, desc] = estado.ordem;
  const chaveOrdem = (l) => (col === '_nome' ? (dim === 'mes' || dim === 'safra' ? l.chave : l._nome) : l[col] ?? -Infinity);
  linhas.sort((a, b) => {
    const x = chaveOrdem(a), y = chaveOrdem(b);
    const r = typeof x === 'string' ? x.localeCompare(y, 'pt-BR') : x - y;
    return desc ? -r : r;
  });
  return { dim, linhas, insumosTem };
}

function secaoMatriz(fatos, med) {
  const { dim, linhas, insumosTem } = linhasMatriz(fatos);
  const [col, desc] = estado.ordem;
  const th = (id, nome, classe = 'text-right') => {
    const ordenado = col === id;
    return `<th scope="col" class="${classe} whitespace-nowrap px-3 py-2 font-semibold" aria-sort="${ordenado ? (desc ? 'descending' : 'ascending') : 'none'}">
      <button type="button" class="inline-flex items-center gap-1 hover:underline" data-ordenar="${id}">${nome}${ordenado ? icone(desc ? 'saida' : 'entrada', 'size-3.5') : ''}</button></th>`;
  };
  return `<section class="card" aria-labelledby="t-matriz">
    ${cabecalho('t-matriz', 'Tabela de análise', 'Escolha como separar as linhas. Toque no nome de uma coluna para ordenar.',
      `<div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2 text-sm font-semibold">Linhas por
          <select class="campo min-h-10 w-auto py-1.5" data-linhas>${Object.entries(LINHAS_MATRIZ).map(([k, n]) => `<option value="${k}" ${k === dim ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button type="button" class="btn-neutro min-h-10 py-1.5" data-csv>${icone('baixar', 'size-4')} Baixar planilha</button>
      </div>`)}
    <div class="-mx-4 overflow-x-auto sm:-mx-5">
      <table class="tabela-colunas w-full min-w-[56rem] text-sm tabular-nums">
        <caption class="sr-only">Medidas por ${LINHAS_MATRIZ[dim].toLowerCase()}</caption>
        <thead><tr>${th('_nome', LINHAS_MATRIZ[dim], 'text-left')}${COLUNAS.map((c) => th(c, MEDIDAS[c].nome)).join('')}</tr></thead>
        <tbody>${linhas.map((l) => `<tr>
          <th scope="row" class="px-3 py-2 text-left font-medium"><span class="flex items-center gap-2">${dim === 'produtor_id' ? bolinha(corProdutor(l.chave)) : ''}${esc(l._nome)}</span></th>
          ${COLUNAS.map((c) => `<td class="px-3 py-2 text-right whitespace-nowrap">${fmt(c, l[c])}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr class="border-t-2 border-stone-300 font-bold dark:border-stone-600">
          <th scope="row" class="px-3 py-2 text-left">Total</th>${COLUNAS.map((c) => `<td class="px-3 py-2 text-right whitespace-nowrap">${fmt(c, med[c])}</td>`).join('')}</tr></tfoot>
      </table>
    </div>
    ${insumosTem ? '' : `<p class="mt-2 text-sm text-stone-600 dark:text-stone-400">Insumos não têm ${LINHAS_MATRIZ[dim].toLowerCase()}: as colunas de insumos ficam só no total.</p>`}
  </section>`;
}

function baixarPlanilha(fatos) {
  const { dim, linhas } = linhasMatriz(fatos);
  const n = (v) => (v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ','));
  const csv = [[LINHAS_MATRIZ[dim], ...COLUNAS.map((c) => MEDIDAS[c].nome)], ...linhas.map((l) => [l._nome, ...COLUNAS.map((c) => n(l[c]))])]
    .map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `painel-resina-${LINHAS_MATRIZ[dim].toLowerCase()}-${hojeISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- gráficos
const tooltipLinhas = (titulo, linhas) => `<div style="font-weight:600;margin-bottom:4px">${esc(titulo)}</div>${linhas.map(([marca, nome, valor]) =>
  `<div style="display:flex;gap:12px;justify-content:space-between;align-items:center"><span>${marca}${esc(nome)}</span><strong style="font-variant-numeric:tabular-nums">${valor}</strong></div>`).join('')}`;
const marca = (cor) => `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${cor};margin-right:6px"></span>`;

function graficoMensal(el, ctx, c, fatos, fatosAnt, f, fAnt, m) {
  const alvo = el.querySelector('[data-grafico="mensal"]');
  const porMes = mesesEntre(f.de, f.ate).length > 1;
  let rotulos, atual, anterior = null, chaves;
  if (porMes) {
    const s = serieMensal(fatos, f.de, f.ate, m);
    const a = serieMensal(fatosAnt, fAnt.de, fAnt.ate, m);
    chaves = s.map((x) => x.mes);
    rotulos = chaves.map(rotMes);
    atual = s.map((x) => x.valor);
    anterior = s.map((_, i) => a[i]?.valor ?? null);
    if (anterior.every((v) => !v)) anterior = null;
  } else {
    const dias = agrupar(fatos, 'data', [m]).sort((x, y) => (x.chave < y.chave ? -1 : 1));
    chaves = dias.map((d) => d.chave);
    rotulos = chaves.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`);
    atual = dias.map((d) => d[m]);
  }
  const g = desenhar(alvo, {
    ...base(c),
    grid: { left: 8, right: 16, top: anterior ? 36 : 16, bottom: 8, containLabel: true },
    legend: anterior ? { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: c.texto2 }, data: ['Período escolhido', 'Ano anterior'] } : undefined,
    tooltip: {
      ...base(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } },
      formatter: (ps) => tooltipLinhas(ps[0].name, ps.map((p) => [marca(p.color), p.seriesName, fmt(m, p.value)])),
    },
    xAxis: eixoCategoria(c, rotulos),
    yAxis: eixoValor(c, eixo(m)),
    series: [
      { name: 'Período escolhido', type: 'bar', data: atual, itemStyle: { color: c.principal, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 40, emphasis: { itemStyle: { opacity: 0.85 } }, cursor: porMes ? 'pointer' : 'default' },
      ...(anterior ? [{ name: 'Ano anterior', type: 'line', data: anterior, symbol: 'circle', symbolSize: 8, itemStyle: { color: c.antigas[1], borderColor: c.fundo, borderWidth: 2 }, lineStyle: { width: 2, color: c.antigas[1] }, z: 3 }] : []),
    ],
  });
  // a coluna inteira do mês responde ao toque (não só em cima da barra)
  if (porMes) cliqueNaColuna(g, (i) => {
    const k = chaves[i];
    if (!k) return;
    const [a, mm] = k.split('-').map(Number);
    const fim = `${k}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}`;
    abrir(ctx, f, { preset: 'personalizado', de: `${k}-01`, ate: fim }, `Mostrando ${rotMes(k)}. Use Voltar para sair.`);
  });
}

function barrasHorizontais(c, linhas, m, { cor, total }) {
  return {
    ...base(c),
    grid: { left: 8, right: 64, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      ...base(c).tooltip, trigger: 'item',
      formatter: (p) => tooltipLinhas(p.name, [[marca(p.color), MEDIDAS[m].nome, fmt(m, p.value)], ...(total && SOMA(m) ? [['', 'Do total', `${num((p.value / total) * 100, 1)}%`]] : [])]),
    },
    xAxis: eixoValor(c, eixo(m), { splitNumber: 3 }),
    yAxis: eixoCategoria(c, linhas.map((l) => l.nome), { inverse: true, axisLabel: { color: c.texto, fontSize: 13, width: 130, overflow: 'truncate' } }),
    series: [{
      type: 'bar', barMaxWidth: 22, cursor: 'pointer',
      data: linhas.map((l) => ({ value: l.valor, itemStyle: { color: cor(l), borderRadius: [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', color: c.texto2, fontSize: 12, formatter: (p) => (total && SOMA(m) ? `${num((p.value / total) * 100, 0)}%` : fmt(m, p.value, true)) },
      emphasis: { itemStyle: { opacity: 0.85 } },
    }],
  };
}

function graficoProdutores(el, ctx, c, fatos, m, med) {
  const linhas = agrupar({ ...fatos, insumos: SO_PRODUCAO.has(m) ? [] : fatos.insumos }, 'produtor_id', [m]).filter((g) => g[m] != null && g[m] !== 0).map((g) => ({ chave: g.chave, nome: nomeDim('produtor_id', g.chave), valor: g[m] })).sort((a, b) => (b.valor ?? -Infinity) - (a.valor ?? -Infinity));
  desenhar(el.querySelector('[data-grafico="produtores"]'), barrasHorizontais(c, linhas, m, { cor: (l) => corProdutor(l.chave), total: med[m] }), (p) => {
    const l = linhas[p.dataIndex];
    aplicarFiltro(() => alternarValor('produtor_id', l.chave), '[data-abrir-filtro="produtor_id"]')(ctx);
  });
}

function graficoQuebra(el, ctx, c, fatos, m) {
  const d = estado.quebra in DIMENSOES ? estado.quebra : 'fazenda_id';
  const linhas = agrupar(fatos, d, [m]).map((g) => ({ chave: g.chave, nome: nomeDim(d, g.chave), valor: g[m] })).sort((a, b) => (b.valor ?? -Infinity) - (a.valor ?? -Infinity));
  desenhar(el.querySelector('[data-grafico="quebra"]'), barrasHorizontais(c, linhas, m, { cor: () => c.principal, total: calcular(fatos, [m])[m] }), (p) => {
    const l = linhas[p.dataIndex];
    aplicarFiltro(() => alternarValor(d, l.chave), `[data-abrir-filtro="${d}"]`)(ctx);
  });
}

function graficoSafras(el, ctx, c, fatosSemData, m, hoje) {
  const acumulado = estado.acumulado && SOMA(m);
  const safras = comparativoSafras(fatosSemData, m, { acumulado, hoje }).slice(-4);
  const n = safras.length;
  desenhar(el.querySelector('[data-grafico="safras"]'), {
    ...base(c),
    grid: { left: 8, right: 84, top: 36, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: c.texto2 } },
    tooltip: {
      ...base(c).tooltip, trigger: 'axis',
      formatter: (ps) => tooltipLinhas(`${ps[0].name}${acumulado ? ' (acumulado)' : ''}`, ps.filter((p) => p.value != null).reverse().map((p) => [marca(p.color), p.seriesName, fmt(m, p.value)])),
    },
    xAxis: eixoCategoria(c, MESES_SAFRA, { boundaryGap: false }),
    yAxis: eixoValor(c, eixo(m)),
    series: safras.map((s, i) => {
      const atual = i === n - 1;
      const cor = atual ? c.principal : c.antigas[Math.min(c.antigas.length - 1, n - 2 - i)];
      return {
        name: s.safra, type: 'line', data: s.valores, symbol: 'circle', symbolSize: atual ? 8 : 6, cursor: 'pointer',
        lineStyle: { width: atual ? 3 : 2, color: cor }, itemStyle: { color: cor, borderColor: c.fundo, borderWidth: 2 }, z: atual ? 5 : 2,
        endLabel: { show: true, formatter: s.safra, color: atual ? c.texto : c.texto2, fontSize: 12, fontWeight: atual ? 600 : 400 },
        emphasis: { focus: 'series' },
      };
    }),
  }, (p) => {
    const { de, ate } = limitesDaSafra(p.seriesName);
    abrir(ctx, null, { preset: 'personalizado', de, ate }, `Mostrando a safra ${p.seriesName}. Use Voltar para sair.`);
  });
}

function graficoCalor(el, ctx, c, fatos, f, m) {
  const meses = mesesEntre(f.de, f.ate);
  const porSafra = meses.length > 24;
  const colunas = porSafra ? [...new Set(fatos.producao.map((l) => l.safra))].sort() : meses;
  const chaveCol = porSafra ? 'safra' : 'mes';
  const produtores = agrupar(fatos, 'produtor_id', ['kg']).sort((a, b) => b.kg - a.kg).map((g) => g.chave);
  const dados = [];
  let maior = 0;
  produtores.forEach((pid, y) => {
    const doProdutor = { producao: fatos.producao.filter((l) => l.produtor_id === pid), insumos: fatos.insumos.filter((l) => l.produtor_id === pid) };
    const porCol = new Map(agrupar(doProdutor, chaveCol, [m]).map((g) => [g.chave, g[m]]));
    colunas.forEach((k, x) => {
      const v = porCol.get(k);
      if (v == null || (v === 0 && SOMA(m))) return; // célula vazia = não entregou
      maior = Math.max(maior, v);
      dados.push([x, y, v]);
    });
  });
  desenhar(el.querySelector('[data-grafico="calor"]'), {
    ...base(c),
    grid: { left: 8, right: 8, top: 4, bottom: 64, containLabel: true },
    tooltip: { ...base(c).tooltip, trigger: 'item', formatter: (p) => tooltipLinhas(`${nomeProdutor(produtores[p.value[1]])} · ${porSafra ? `Safra ${colunas[p.value[0]]}` : rotMes(colunas[p.value[0]])}`, [['', MEDIDAS[m].nome, fmt(m, p.value[2])]]) },
    xAxis: eixoCategoria(c, colunas.map((k) => (porSafra ? k : rotMes(k))), { splitArea: { show: false }, axisLabel: { color: c.texto2, fontSize: 11, interval: 'auto', hideOverlap: true, rotate: colunas.length > 6 && el.clientWidth < 700 ? 45 : colunas.length > 12 ? 45 : 0 } }),
    yAxis: eixoCategoria(c, produtores.map((p) => nomeProdutor(p)), { inverse: true, axisLabel: { color: c.texto, fontSize: 13, width: 130, overflow: 'truncate' } }),
    visualMap: {
      min: 0, max: maior || 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 140,
      text: ['mais', 'menos'], textStyle: { color: c.texto2 }, inRange: { color: c.escala }, formatter: (v) => fmt(m, v, true),
    },
    series: [{ type: 'heatmap', data: dados, cursor: 'pointer', itemStyle: { borderColor: c.fundo, borderWidth: 2, borderRadius: 4 }, emphasis: { itemStyle: { borderColor: c.texto, borderWidth: 2 } } }],
  }, (p) => {
    const pid = produtores[p.value[1]];
    const k = colunas[p.value[0]];
    let periodo;
    if (porSafra) periodo = limitesDaSafra(k);
    else { const [a, mm] = k.split('-').map(Number); periodo = { de: `${k}-01`, ate: `${k}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}` }; }
    abrir(ctx, f, { preset: 'personalizado', ...periodo, dims: { ...estado.dims, produtor_id: [pid] } }, `Mostrando ${nomeProdutor(pid)} em ${porSafra ? `safra ${k}` : rotMes(k)}. Use Voltar para sair.`);
  });
}

function graficoInsumos(el, ctx, c, fatos) {
  const alvo = el.querySelector('[data-grafico="insumos"]');
  if (!alvo) return;
  const linhas = agrupar(fatos, 'produtor_id', ['kg', 'insumos', 'insumo_kg']).filter((l) => l.insumos > 0 || l.kg > 0)
    .map((g) => ({ chave: g.chave, nome: nomeProdutor(g.chave), valor: g.insumo_kg ?? 0, g })).sort((a, b) => b.valor - a.valor);
  const media = calcular(fatos, ['insumo_kg']).insumo_kg;
  const op = barrasHorizontais(c, linhas, 'insumo_kg', { cor: (l) => corProdutor(l.chave) });
  op.tooltip.formatter = (p) => {
    const l = linhas[p.dataIndex].g;
    return tooltipLinhas(p.name, [[marca(p.color), 'Insumo por kg', l.insumo_kg == null ? 'sem resina' : brl(l.insumo_kg)], ['', 'Insumos', brl(l.insumos)], ['', 'Resina', fmt('kg', l.kg)]]);
  };
  op.series[0].label.formatter = (p) => (linhas[p.dataIndex].g.kg ? brl(p.value) : 'sem resina');
  if (media) op.series[0].markLine = { silent: true, symbol: 'none', lineStyle: { type: 'dashed', color: c.texto2, width: 1.5 }, label: { show: false }, data: [{ xAxis: media }] };
  desenhar(alvo, op, (p) => aplicarFiltro(() => alternarValor('produtor_id', linhas[p.dataIndex].chave), '[data-abrir-filtro="produtor_id"]')(ctx));
}

// ---------- janelas e eventos
function janelaFiltro(ctx, modelo, d) {
  const valores = valoresDe(modelo, d);
  const marcados = new Set((estado.dims[d] || []).map(codificar));
  const janela = dialogo({
    titulo: `Filtrar por ${DIMENSOES[d].nome.toLowerCase()}`,
    corpo: `<form class="grid gap-3" data-form-filtro>
      ${valores.length > 8 ? '<input type="search" class="campo" placeholder="Procurar" aria-label="Procurar na lista" data-procurar>' : ''}
      <div class="flex gap-3 text-sm font-semibold"><button type="button" class="text-brand-700 underline dark:text-brand-300" data-todos>Marcar todos</button><button type="button" class="text-brand-700 underline dark:text-brand-300" data-nenhum>Desmarcar todos</button></div>
      <fieldset class="grid max-h-[50dvh] gap-1 overflow-y-auto"><legend class="sr-only">${DIMENSOES[d].plural}</legend>
        ${valores.map((v) => `<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-stone-100 dark:hover:bg-stone-800" data-item="${esc(nomeDim(d, v).toLowerCase())}">
          <input type="checkbox" class="size-5 accent-brand-600" value="${esc(codificar(v))}" ${marcados.has(codificar(v)) ? 'checked' : ''}>
          ${d === 'produtor_id' ? bolinha(corProdutor(v)) : ''}<span>${esc(nomeDim(d, v))}</span></label>`).join('')}
      </fieldset>
      <p class="dica mt-0">Nenhum marcado = todos.</p>
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" class="btn-neutro" data-fechar>Cancelar</button><button type="submit" class="btn-primario">Aplicar</button></div>
    </form>`,
  });
  const form = janela.querySelector('form');
  const caixas = () => [...form.querySelectorAll('input[type=checkbox]')];
  form.querySelector('[data-todos]').onclick = () => caixas().forEach((x) => { if (!x.closest('label').hidden) x.checked = true; });
  form.querySelector('[data-nenhum]').onclick = () => caixas().forEach((x) => { x.checked = false; });
  const busca = form.querySelector('[data-procurar]');
  if (busca) busca.oninput = () => form.querySelectorAll('[data-item]').forEach((l) => { l.hidden = !l.dataset.item.includes(busca.value.trim().toLowerCase()); });
  form.onsubmit = (e) => {
    e.preventDefault();
    const escolhidos = caixas().filter((x) => x.checked).map((x) => decodificar(x.value));
    estado.dims = { ...estado.dims, [d]: escolhidos.length === valores.length ? [] : escolhidos };
    guardar();
    janela.close();
    focoDepois = `[data-abrir-filtro="${d}"]`;
    ctx.atualizar();
  };
}

function janelaFormulas() {
  dialogo({
    titulo: 'Como cada número é calculado',
    largura: 'max-w-2xl',
    corpo: `<p class="text-sm text-stone-600 dark:text-stone-400">Os números respeitam os filtros escolhidos. A fórmula está no mesmo jeito do DAX (Power BI), para quem conhece.</p>
      <dl class="mt-3 grid gap-3">${Object.values(MEDIDAS).map((x) => `<div class="rounded-xl border border-stone-200 p-3 dark:border-stone-800">
        <dt class="font-semibold">${esc(x.nome)}</dt><dd class="mt-0.5 text-sm">${esc(x.explica)}</dd>
        <dd class="mt-1.5"><code class="rounded bg-stone-100 px-1.5 py-0.5 text-xs dark:bg-stone-800">${esc(x.formula)}</code></dd></div>`).join('')}</dl>
      <p class="mt-3 text-sm text-stone-600 dark:text-stone-400"><strong>Comparação</strong>: cada indicador mostra quanto subiu ou caiu em relação ao mesmo período do ano anterior (SAMEPERIODLASTYEAR). Verde é bom, vermelho é ruim. Para insumos, cair é bom.</p>`,
  });
}

function ligarEventos(el, ctx, modelo, f, fatos) {
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.preset) {
      // clicar de novo no período que já está escolhido tira a escolha: fica sem filtro de período ("Tudo")
      const ativo = b.getAttribute('aria-pressed') === 'true';
      if (ativo && b.dataset.preset === 'tudo') return;
      const novo = ativo ? 'tudo' : b.dataset.preset;
      if (novo === 'personalizado') Object.assign(estado, { de: f.de, ate: f.ate });
      pilhaVoltar = [];
      return aplicarFiltro(() => { estado.preset = novo; }, `[data-preset="${novo}"]`)(ctx);
    }
    if (b.dataset.abrirFiltro) return janelaFiltro(ctx, modelo, b.dataset.abrirFiltro);
    if (b.dataset.tirar) {
      const d = b.dataset.tirar, v = decodificar(b.dataset.valor);
      return aplicarFiltro(() => { estado.dims = { ...estado.dims, [d]: (estado.dims[d] || []).filter((x) => x !== v) }; }, '[data-limpar], [data-abrir-filtro]')(ctx);
    }
    if ('limpar' in b.dataset) return aplicarFiltro(() => { estado.dims = {}; }, `[data-abrir-filtro]`)(ctx);
    if ('voltar' in b.dataset) {
      const antes = JSON.parse(pilhaVoltar.pop());
      return aplicarFiltro(() => Object.assign(estado, antes), pilhaVoltar.length ? '[data-voltar]' : `[data-preset="${antes.preset}"]`)(ctx);
    }
    if (b.dataset.metrica) {
      // clicar de novo no indicador escolhido volta para o padrão (Resina em kg)
      const novo = estado.metrica === b.dataset.metrica ? PADRAO.metrica : b.dataset.metrica;
      return aplicarFiltro(() => { estado.metrica = novo; }, `[data-metrica="${b.dataset.metrica}"]`)(ctx);
    }
    if (b.dataset.quebra) return aplicarFiltro(() => { estado.quebra = b.dataset.quebra; }, `[data-quebra="${b.dataset.quebra}"]`)(ctx);
    if (b.dataset.ordenar) {
      const col = b.dataset.ordenar;
      return aplicarFiltro(() => { estado.ordem = [col, estado.ordem[0] === col ? !estado.ordem[1] : col !== '_nome']; }, `[data-ordenar="${col}"]`)(ctx);
    }
    if ('csv' in b.dataset) return baixarPlanilha(fatos);
    if ('formulas' in b.dataset) return janelaFormulas();
  };
  el.onchange = (e) => {
    const x = e.target;
    if (x.name === 'de' || x.name === 'ate') {
      if (!x.value) return;
      return aplicarFiltro(() => { estado.preset = 'personalizado'; estado[x.name] = x.value; }, `input[name="${x.name}"]`)(ctx);
    }
    if ('acumulado' in x.dataset) return aplicarFiltro(() => { estado.acumulado = x.checked; }, '[data-acumulado]')(ctx);
    if ('linhas' in x.dataset) return aplicarFiltro(() => { estado.linhas = x.value; estado.ordem = [x.value === 'mes' || x.value === 'safra' ? '_nome' : 'kg', x.value !== 'mes' && x.value !== 'safra']; }, '[data-linhas]')(ctx);
  };
}
