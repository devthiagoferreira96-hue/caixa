// =====================================================================
// Análise do Caixa da Família (estilo Power BI): filtros no topo valem para tudo;
// clicar numa barra filtra (ou abre) aquele pedaço. As contas ficam em lib/analise-caixa.js.
// Carregada só quando a pessoa abre a Análise (o ECharts não pesa nas outras telas).
// =====================================================================
import { local } from '../lib/local-db.js';
import { brl, esc, hojeISO, dataCompleta } from '../lib/format.js';
import { icone, dialogo, toast } from '../lib/ui.js';
import { buscar } from '../lib/store.js';
import { BASES_RELATORIO } from '../lib/calculos.js';
import {
  montarModeloCaixa, DIMENSOES_CAIXA, MEDIDAS_CAIXA, filtrarCaixa, filtrosAtivosCaixa, calcularCaixa, agruparCaixa,
  serieMensalCaixa, comparativoAnos, anoAnteriorCaixa, periodosCaixa, mesesEntreCaixa,
} from '../lib/analise-caixa.js';
import { cores, base as baseGrafico, eixoCategoria, eixoValor, desenhar, liberarSoltos, cliqueNaColuna } from '../components/graficos.js';

// ---------- escolhas da pessoa (ficam neste aparelho)
const CHAVE = 'caixa-painel-analise'; // só os filtros escolhidos na Análise (os dados ficam no banco, que esta tela só lê)
const PADRAO = { preset: '12m', de: null, ate: null, dims: {}, metrica: 'gastos', base: 'vencimento', quebra: 'area', linhas: 'categoria_id', ordem: ['gastos', true], acumulado: true };
let estado = (() => { try { return { ...PADRAO, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }; } catch { return { ...PADRAO }; } })();
const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch { /* sem armazenamento */ } };
let pilhaVoltar = [];
let focoDepois = null;
window.addEventListener('hashchange', () => setTimeout(liberarSoltos, 0));

const KPIS = ['gastos', 'entradas', 'resultado', 'margem', 'cartao', 'a_pagar', 'a_receber', 'ticket'];
const NAO_GRAFICO = new Set(['margem', 'pct_cartao', 'a_receber']); // indicadores que não viram métrica dos gráficos
const MEDIAS = new Set(['margem', 'pct_cartao', 'ticket']);
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotMes = (k) => `${MESES[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`;
const num = (v, c = 0) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: c });
const compacto = (v) => Number(v || 0).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
function fmt(id, v, curto = false) {
  if (v == null || Number.isNaN(v)) return '—';
  const f = MEDIDAS_CAIXA[id].formato;
  if (f === 'pct') return `${num(v, 1)}%`;
  if (f === 'int') return num(v);
  return curto && Math.abs(v) >= 10000 ? `R$ ${compacto(v)}` : brl(v);
}
const eixoBrl = (v) => (Math.abs(v) >= 1000 ? `R$ ${compacto(v)}` : `R$ ${num(v)}`);

const NOMES_ORIGEM = { caixa: 'Contas (caixa)', cartao: 'Cartão' };
const NOMES_SITUACAO = { pago: 'Pago', aberto: 'Em aberto', cartao: 'No cartão' };
function nomeDim(d, v) {
  if (d === 'mes') return rotMes(v);
  if (d === 'ano') return String(v);
  if (d === 'origem') return NOMES_ORIGEM[v] || v;
  if (d === 'situacao') return NOMES_SITUACAO[v] || v;
  if (d === 'area' || d === 'grupo') return v || 'Sem grupo';
  if (v == null) return { categoria_id: 'Sem categoria', conta_id: 'Sem conta', cartao_id: 'Sem cartão', pessoa_id: 'Sem pessoa' }[d] || '—';
  const tabela = { categoria_id: 'categorias', conta_id: 'contas', cartao_id: 'cartoes', pessoa_id: 'pessoas' }[d];
  return buscar(tabela, v)?.nome || 'Excluído';
}
const NULO = '__nenhum__';
const codificar = (v) => (v == null ? NULO : String(v));
const decodificar = (s) => (s === NULO ? null : s);

function contexto(modelo) {
  const hoje = hojeISO();
  const presets = periodosCaixa(hoje, modelo);
  let { de, ate } = estado;
  const p = presets.find((x) => x.id === estado.preset);
  if (p) ({ de, ate } = p);
  if (!de || !ate) ({ de, ate } = presets[3]);
  if (de > ate) [de, ate] = [ate, de];
  const f = { de, ate };
  for (const d of Object.keys(DIMENSOES_CAIXA)) f[d] = estado.dims[d] || [];
  return { hoje, presets, f };
}
const mudar = (fn, foco) => (ctx) => { fn(); guardar(); focoDepois = foco; ctx.atualizar(); };
function abrir(ctx, mudancas, aviso) {
  pilhaVoltar.push(JSON.stringify({ preset: estado.preset, de: estado.de, ate: estado.ate, dims: estado.dims }));
  Object.assign(estado, mudancas);
  guardar();
  focoDepois = '[data-voltar]';
  if (aviso) toast(aviso);
  ctx.atualizar();
}
const alternar = (d, v) => {
  const s = new Set(estado.dims[d] || []);
  s.has(v) ? s.delete(v) : s.add(v);
  estado.dims = { ...estado.dims, [d]: [...s] };
};
const fimDoMes = (k) => { const [a, m] = k.split('-').map(Number); return `${k}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };

// ---------- tela
export async function renderAnalise(el, ctx) {
  const tabelas = local.tabelas();
  if (!(estado.base in BASES_RELATORIO)) estado.base = 'vencimento';
  const modelo = montarModeloCaixa(tabelas, estado.base);
  if (!modelo.fatos.length) {
    el.innerHTML = `<div class="card mx-auto mt-4 max-w-xl animate-entrar"><p class="font-semibold">Ainda não há lançamentos para analisar</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">A análise monta os gráficos a partir das entradas, saídas e compras no cartão.</p>
      <a href="#novo" class="btn-primario mt-4">${icone('mais')} Novo lançamento</a></div>`;
    return;
  }
  const { hoje, presets, f } = contexto(modelo);
  const fatos = filtrarCaixa(modelo, f);
  const med = calcularCaixa(fatos);
  // comparação justa: período que ainda não terminou compara só até hoje, nos dois anos
  const ateHoje = f.ate > hoje && f.de <= hoje;
  const fComp = ateHoje ? { ...f, ate: hoje } : f;
  const fAnt = anoAnteriorCaixa(fComp);
  const medComp = ateHoje ? calcularCaixa(filtrarCaixa(modelo, fComp)) : med;
  // sem dados desde o começo do período anterior, a comparação seria com um pedaço só: melhor não mostrar
  const antCompleto = Boolean(modelo.primeiraData) && modelo.primeiraData <= fAnt.de;
  const medAnt = antCompleto ? calcularCaixa(filtrarCaixa(modelo, fAnt)) : {};
  const m = estado.metrica in MEDIDAS_CAIXA && !NAO_GRAFICO.has(estado.metrica) ? estado.metrica : 'gastos';
  const ativos = filtrosAtivosCaixa(f);
  const meses = mesesEntreCaixa(f.de, f.ate);
  const presetAtual = presets.find((p) => p.id === estado.preset);
  const textoAnt = ateHoje ? `mesma época de ${fAnt.ate.slice(0, 4)}` : `mesmo período de ${fAnt.de.slice(0, 4) === fAnt.ate.slice(0, 4) ? fAnt.de.slice(0, 4) : `${fAnt.de.slice(0, 4)}/${fAnt.ate.slice(2, 4)}`}`;
  const agendado = ateHoje ? Math.round((med.gastos - medComp.gastos) * 100) / 100 : 0;
  const nomeM = MEDIDAS_CAIXA[m].nome;

  el.innerHTML = `<div class="grid gap-4 animate-entrar">
    ${secaoFiltros(modelo, f, presets, ativos)}

    <section aria-labelledby="t-kpi">
      <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="t-kpi" class="text-sm font-semibold text-stone-600 dark:text-stone-400">${presetAtual ? esc(presetAtual.nome) : 'Período escolhido'} · ${dataCompleta(f.de)} a ${dataCompleta(f.ate)} · por ${esc(BASES_RELATORIO[estado.base].nome.toLowerCase())}</h2>
        <span class="flex flex-wrap gap-x-4 gap-y-1">
          <a href="#relatorio" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Relatório do mês</a>
          <a href="#financeiro" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Painel financeiro</a>
          <button type="button" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300" data-formulas>Como cada número é calculado</button>
        </span>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">${KPIS.map((id) => kpi(id, med[id], medComp[id], medAnt[id], m === id, textoAnt)).join('')}</div>
      ${agendado > 0.004 ? `<p class="mt-2 text-sm text-stone-600 dark:text-stone-400">${icone('calendario', 'inline size-4 align-[-3px]')} Inclui <strong>${brl(agendado)}</strong> de gastos já lançados para depois de hoje (contas fixas, parcelas). A comparação usa só até hoje.</p>` : ''}
    </section>

    ${!fatos.length ? `<div class="card" role="status"><p class="font-semibold">Nada encontrado com estes filtros</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">Troque o período ou tire algum filtro.</p>
      ${ativos.length ? '<button type="button" class="btn-sec mt-3" data-limpar>Tirar os filtros</button>' : ''}</div>` : `
    <section class="card" aria-labelledby="t-mensal">
      ${cabecalho('t-mensal', meses.length > 1 ? 'Entradas e gastos por mês' : 'Entradas e gastos', meses.length > 1 ? 'Toque num mês para abrir só ele. A linha é o resultado (entradas − gastos).' : 'Abra um período maior para ver mês a mês.')}
      <div data-grafico="mensal" class="h-72 w-full"></div>
    </section>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-cat">
        ${cabecalho('t-cat', `${nomeM} por categoria`, 'As 12 maiores. Toque numa para filtrar o painel inteiro.')}
        <div data-grafico="categorias" class="w-full" style="height:${44 + Math.min(13, agruparCaixa(fatosDaMetrica(fatos, m), 'categoria_id', [m]).length) * 34}px"></div>
      </section>
      <section class="card" aria-labelledby="t-anos">
        ${cabecalho('t-anos', `Ano a ano · ${nomeM}`, 'Janeiro a dezembro. O ano atual fica colorido; os anteriores, em cinza.',
          `<label class="flex items-center gap-2 text-sm font-medium"><input type="checkbox" class="size-5 accent-brand-600" data-acumulado ${estado.acumulado && !MEDIAS.has(m) ? 'checked' : ''} ${MEDIAS.has(m) ? 'disabled' : ''}> Acumulado</label>`)}
        <div data-grafico="anos" class="h-72 w-full"></div>
      </section>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-quebra">
        ${cabecalho('t-quebra', `${nomeM} por ${DIMENSOES_CAIXA[estado.quebra]?.nome.toLowerCase() || 'área'}`, 'Toque numa barra para filtrar.')}
        <div class="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Separar por">
          ${['area', 'grupo', 'origem', 'conta_id', 'cartao_id', 'pessoa_id'].map((d) => `<button type="button" class="chip" data-quebra="${d}" aria-pressed="${estado.quebra === d}">${DIMENSOES_CAIXA[d].nome}</button>`).join('')}
        </div>
        <div data-grafico="quebra" class="w-full" style="height:${Math.max(150, 44 + agruparCaixa(fatosDaMetrica(fatos, m), estado.quebra, [m]).length * 36)}px"></div>
      </section>
      ${secaoMaiores(fatos)}
    </div>

    <section class="card" aria-labelledby="t-calor">
      ${cabecalho('t-calor', `Mapa de ${nomeM.toLowerCase()} · categoria × ${meses.length > 24 ? 'ano' : 'mês'}`, 'Quanto mais escuro, maior. Mostra os meses mais pesados de cada categoria.')}
      <div data-grafico="calor" class="w-full" style="height:${120 + Math.min(10, agruparCaixa(fatosDaMetrica(fatos, m), 'categoria_id', [m]).length) * 32}px"></div>
    </section>

    ${secaoMatriz(fatos, med)}`}
  </div>`;

  if (fatos.length) {
    liberarSoltos();
    const c = cores();
    graficoMensal(el, ctx, c, fatos, f, meses);
    graficoCategorias(el, ctx, c, fatos, m);
    graficoAnos(el, c, filtrarCaixa(modelo, { ...f, de: '0000-01-01', ate: '9999-12-31' }), m, hoje);
    graficoQuebra(el, ctx, c, fatos, m);
    graficoCalor(el, ctx, c, fatos, f, m, meses);
  }
  ligarEventos(el, ctx, modelo, f, fatos);
  if (focoDepois) { el.querySelector(focoDepois)?.focus({ preventScroll: true }); focoDepois = null; }
}

/** Entradas ou gastos, conforme a métrica (o resultado usa os dois) */
const fatosDaMetrica = (fatos, m) => (m === 'entradas' || m === 'a_receber' ? fatos.filter((l) => l.tipo === 'entrada') : m === 'resultado' ? fatos : fatos.filter((l) => l.tipo === 'gasto'));

const cabecalho = (id, titulo, dica, extra = '') => `
  <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
    <div class="min-w-0"><h2 id="${id}" class="font-semibold">${esc(titulo)}</h2><p class="text-sm text-stone-600 dark:text-stone-400">${esc(dica)}</p></div>${extra}
  </div>`;

function kpi(id, v, comp, ant, ativo, textoAnt) {
  const info = MEDIDAS_CAIXA[id];
  const d = comp == null || ant == null || !ant ? null : info.formato === 'pct' ? comp - ant : ((comp - ant) / Math.abs(ant)) * 100;
  let nota = `<span class="kpi-nota">${ant === undefined ? 'os lançamentos começam depois do' : 'sem dados para comparar com'} ${esc(textoAnt)}</span>`;
  if (d != null) {
    const subiu = d >= 0;
    const bom = info.menorMelhor ? !subiu : subiu;
    nota = `<span class="kpi-nota ${Math.abs(d) < 0.05 ? '' : bom ? 'valor-entrada' : 'valor-saida'}">${icone(subiu ? 'entrada' : 'saida', 'inline size-3.5 align-[-2px]')}<span class="sr-only">${subiu ? 'subiu' : 'caiu'}</span>
      <strong>${num(Math.abs(d), 1)}${info.formato === 'pct' ? ' p.p.' : '%'}</strong> <span class="text-stone-600 dark:text-stone-400">vs ${esc(textoAnt)}</span></span>`;
  }
  const tag = NAO_GRAFICO.has(id) ? 'div' : 'button';
  return `<${tag} ${tag === 'button' ? `type="button" data-metrica="${id}" aria-pressed="${ativo}"` : ''} class="kpi ${tag === 'div' ? 'kpi-fixo' : ''}" title="${esc(info.explica)}">
    <span class="kpi-rotulo">${esc(info.nome)}</span>
    <span class="kpi-valor ${id === 'resultado' ? (v < 0 ? 'valor-saida' : 'valor-entrada') : ''}">${fmt(id, v)}</span>${nota}</${tag}>`;
}

function valoresDe(modelo, d) {
  const soma = new Map();
  for (const l of modelo.fatos) soma.set(l[d] ?? null, (soma.get(l[d] ?? null) || 0) + Math.abs(l.valor));
  return [...soma].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

function secaoFiltros(modelo, f, presets, ativos) {
  const personalizado = !presets.some((p) => p.id === estado.preset);
  const chips = ativos.flatMap((d) => f[d].map((v) => `<li><button type="button" class="chip chip-filtro" data-tirar="${d}" data-valor="${esc(codificar(v))}" aria-label="Tirar o filtro ${esc(DIMENSOES_CAIXA[d].nome)}: ${esc(nomeDim(d, v))}">
    <span class="text-stone-600 dark:text-stone-400">${DIMENSOES_CAIXA[d].nome}:</span> ${esc(nomeDim(d, v))} ${icone('x', 'size-3.5')}</button></li>`));
  return `<section class="card grid gap-3 p-3 sm:p-4" aria-label="Filtros da análise">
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
      ${Object.entries(DIMENSOES_CAIXA).map(([d, info]) => {
        const n = f[d].length;
        if (valoresDe(modelo, d).length < 2 && !n) return '';
        return `<button type="button" class="chip" data-abrir-filtro="${d}" aria-haspopup="dialog" aria-pressed="${n > 0}">${info.plural}${n ? ` <span class="selo selo-ok">${n}</span>` : ''} ${icone('direita', 'size-3.5 rotate-90')}</button>`;
      }).join('')}
      <label class="ml-auto flex items-center gap-2 text-sm font-semibold max-sm:w-full">Organizar por
        <select class="campo min-h-9 w-auto py-1" data-base title="${esc(BASES_RELATORIO[estado.base].explica)}">${Object.entries(BASES_RELATORIO).map(([v, b]) => `<option value="${v}" ${v === estado.base ? 'selected' : ''}>${esc(b.nome)}</option>`).join('')}</select></label>
    </div>
    ${chips.length || pilhaVoltar.length ? `<div class="flex flex-wrap items-center gap-1.5 border-t border-stone-200 pt-3 dark:border-stone-800">
      ${pilhaVoltar.length ? `<button type="button" class="chip" data-voltar>${icone('esquerda', 'size-3.5')} Voltar</button>` : ''}
      <ul class="contents">${chips.join('')}</ul>
      ${chips.length ? '<button type="button" class="ml-auto text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300" data-limpar>Limpar filtros</button>' : ''}
    </div>` : ''}
  </section>`;
}

function secaoMaiores(fatos) {
  const maiores = fatos.filter((l) => l.tipo === 'gasto' && l.valor > 0).sort((a, b) => b.valor - a.valor).slice(0, 8);
  return `<section class="card" aria-labelledby="t-maiores">
    ${cabecalho('t-maiores', 'Maiores gastos', 'Os 8 lançamentos mais caros do período (cada parcela conta sozinha).')}
    ${maiores.length ? `<ol class="grid">${maiores.map((l, i) => `<li class="flex items-center gap-3 border-t border-stone-100 py-2 first:border-t-0 dark:border-stone-800">
      <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-semibold text-stone-600 dark:bg-stone-800 dark:text-stone-300">${i + 1}</span>
      <span class="min-w-0 flex-1"><span class="block truncate font-medium">${esc(l.descricao || nomeDim('categoria_id', l.categoria_id))}</span>
        <span class="block truncate text-sm text-stone-600 dark:text-stone-400">${esc(nomeDim('categoria_id', l.categoria_id))} · ${l.origem === 'cartao' ? `${esc(nomeDim('cartao_id', l.cartao_id))} (fatura ${rotMes(l.mes)})` : dataCompleta(l.data)}${l.situacao === 'aberto' ? ' · em aberto' : ''}</span></span>
      <span class="shrink-0 font-semibold tabular-nums">${brl(l.valor)}</span></li>`).join('')}</ol>`
      : '<p class="text-sm text-stone-600 dark:text-stone-400">Nenhum gasto no período.</p>'}
  </section>`;
}

// ---------- matriz
const LINHAS = { categoria_id: 'Categoria', grupo: 'Grupo', area: 'Área', mes: 'Mês', ano: 'Ano', origem: 'Caixa ou cartão', conta_id: 'Conta', cartao_id: 'Cartão', pessoa_id: 'Pessoa' };
const COLUNAS = ['entradas', 'gastos', 'resultado', 'cartao', 'a_pagar', 'lancamentos', 'ticket'];
function linhasMatriz(fatos, totalGastos) {
  const dim = estado.linhas in LINHAS ? estado.linhas : 'categoria_id';
  const linhas = agruparCaixa(fatos, dim, COLUNAS).map((l) => ({ ...l, _nome: nomeDim(dim, l.chave), _pct: totalGastos ? (l.gastos / totalGastos) * 100 : null }));
  const [col, desc] = estado.ordem;
  const chave = (l) => (col === '_nome' ? (dim === 'mes' || dim === 'ano' ? l.chave : l._nome) : l[col] ?? -Infinity);
  linhas.sort((a, b) => { const x = chave(a), y = chave(b); const r = typeof x === 'string' ? x.localeCompare(y, 'pt-BR') : x - y; return desc ? -r : r; });
  return { dim, linhas };
}
function secaoMatriz(fatos, med) {
  const { dim, linhas } = linhasMatriz(fatos, med.gastos);
  const [col, desc] = estado.ordem;
  const th = (id, nome, classe = 'text-right') => `<th scope="col" class="${classe} whitespace-nowrap px-3 py-2 font-semibold" aria-sort="${col === id ? (desc ? 'descending' : 'ascending') : 'none'}">
    <button type="button" class="inline-flex items-center gap-1 hover:underline" data-ordenar="${id}">${nome}${col === id ? icone(desc ? 'saida' : 'entrada', 'size-3.5') : ''}</button></th>`;
  return `<section class="card" aria-labelledby="t-matriz">
    ${cabecalho('t-matriz', 'Tabela de análise', 'Escolha como separar as linhas. Toque no nome de uma coluna para ordenar.',
      `<div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2 text-sm font-semibold">Linhas por <select class="campo min-h-10 w-auto py-1.5" data-linhas>${Object.entries(LINHAS).map(([k, n]) => `<option value="${k}" ${k === dim ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button type="button" class="btn-neutro min-h-10 py-1.5" data-csv>${icone('baixar', 'size-4')} Baixar planilha</button></div>`)}
    <div class="-mx-4 overflow-x-auto sm:-mx-5">
      <table class="tabela-colunas w-full min-w-[52rem] text-sm tabular-nums">
        <caption class="sr-only">Medidas por ${LINHAS[dim].toLowerCase()}</caption>
        <thead><tr>${th('_nome', LINHAS[dim], 'text-left')}${COLUNAS.map((c) => th(c, MEDIDAS_CAIXA[c].nome)).join('')}${th('_pct', '% dos gastos')}</tr></thead>
        <tbody>${linhas.map((l) => `<tr><th scope="row" class="px-3 py-2 text-left font-medium">${esc(l._nome)}</th>
          ${COLUNAS.map((c) => `<td class="whitespace-nowrap px-3 py-2 text-right ${c === 'resultado' ? (l[c] < 0 ? 'valor-saida' : '') : ''}">${fmt(c, l[c])}</td>`).join('')}
          <td class="whitespace-nowrap px-3 py-2 text-right">${l._pct == null ? '—' : `${num(l._pct, 1)}%`}</td></tr>`).join('')}</tbody>
        <tfoot><tr class="border-t-2 border-stone-300 font-bold dark:border-stone-600"><th scope="row" class="px-3 py-2 text-left">Total</th>
          ${COLUNAS.map((c) => `<td class="whitespace-nowrap px-3 py-2 text-right">${fmt(c, med[c])}</td>`).join('')}<td class="px-3 py-2 text-right">100%</td></tr></tfoot>
      </table>
    </div>
  </section>`;
}
function baixarPlanilha(fatos) {
  const { dim, linhas } = linhasMatriz(fatos, calcularCaixa(fatos, ['gastos']).gastos);
  const n = (v) => (v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ','));
  const csv = [[LINHAS[dim], ...COLUNAS.map((c) => MEDIDAS_CAIXA[c].nome), '% dos gastos'], ...linhas.map((l) => [l._nome, ...COLUNAS.map((c) => n(l[c])), n(l._pct)])]
    .map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `analise-caixa-${LINHAS[dim].toLowerCase().replace(/\s+/g, '-')}-${hojeISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- gráficos
const linhasTooltip = (titulo, linhas) => `<div style="font-weight:600;margin-bottom:4px">${esc(titulo)}</div>${linhas.map(([marca, nome, valor]) =>
  `<div style="display:flex;gap:12px;justify-content:space-between;align-items:center"><span>${marca}${esc(nome)}</span><strong style="font-variant-numeric:tabular-nums">${valor}</strong></div>`).join('')}`;
const marca = (cor) => `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${cor};margin-right:6px"></span>`;
const corVar = (nome) => {
  const cvs = document.createElement('canvas').getContext('2d');
  cvs.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || '#888';
  cvs.fillRect(0, 0, 1, 1);
  const [r, g, b] = cvs.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};

function graficoMensal(el, ctx, c, fatos, f, meses) {
  const corEntrada = c.escuro ? '#34d399' : corVar('--color-entrada');
  const corGasto = c.escuro ? '#f87171' : corVar('--color-saida');
  const serie = meses.length > 1 ? serieMensalCaixa(fatos, f.de, f.ate, ['entradas', 'gastos', 'resultado']) : [{ mes: f.de.slice(0, 7), ...calcularCaixa(fatos, ['entradas', 'gastos', 'resultado']) }];
  const g = desenhar(el.querySelector('[data-grafico="mensal"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: c.texto2 } },
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } }, formatter: (ps) => linhasTooltip(ps[0].name, ps.map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoCategoria(c, serie.map((s) => rotMes(s.mes))),
    yAxis: eixoValor(c, eixoBrl),
    series: [
      { name: 'Entradas', type: 'bar', data: serie.map((s) => s.entradas), itemStyle: { color: corEntrada, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28, barGap: '10%', cursor: 'pointer' },
      { name: 'Gastos', type: 'bar', data: serie.map((s) => s.gastos), itemStyle: { color: corGasto, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28, cursor: 'pointer' },
      { name: 'Resultado', type: 'line', data: serie.map((s) => s.resultado), symbol: 'circle', symbolSize: 7, lineStyle: { width: 2, color: c.antigas[0] }, itemStyle: { color: c.antigas[0], borderColor: c.fundo, borderWidth: 2 }, z: 5 },
    ],
  });
  // a coluna inteira do mês responde ao toque (não só em cima da barra)
  if (meses.length > 1) cliqueNaColuna(g, (i) => {
    const k = serie[i]?.mes;
    if (k) abrir(ctx, { preset: 'personalizado', de: `${k}-01`, ate: fimDoMes(k) }, `Mostrando ${rotMes(k)}. Use Voltar para sair.`);
  });
}

function barras(c, linhas, m, total, cor = () => c.principal) {
  return {
    ...baseGrafico(c),
    grid: { left: 8, right: 64, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'item', formatter: (p) => linhasTooltip(p.name, [[marca(p.color), MEDIDAS_CAIXA[m].nome, fmt(m, p.value)], ...(total && !MEDIAS.has(m) ? [['', 'Do total', `${num((p.value / total) * 100, 1)}%`]] : [])]) },
    xAxis: eixoValor(c, MEDIDAS_CAIXA[m].formato === 'int' ? (v) => num(v) : eixoBrl, { splitNumber: 3 }),
    yAxis: eixoCategoria(c, linhas.map((l) => l.nome), { inverse: true, axisLabel: { color: c.texto, fontSize: 13, width: 140, overflow: 'truncate' } }),
    series: [{
      type: 'bar', barMaxWidth: 20, cursor: 'pointer',
      data: linhas.map((l) => ({ value: l.valor, itemStyle: { color: cor(l), borderRadius: l.valor < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', color: c.texto2, fontSize: 12, formatter: (p) => (total && !MEDIAS.has(m) && total > 0 && p.value > 0 ? `${num((p.value / total) * 100, 0)}%` : fmt(m, p.value, true)) },
    }],
  };
}

function graficoCategorias(el, ctx, c, fatos, m) {
  const base = fatosDaMetrica(fatos, m);
  let linhas = agruparCaixa(base, 'categoria_id', [m]).map((g) => ({ chave: g.chave, nome: nomeDim('categoria_id', g.chave), valor: g[m] }))
    .filter((l) => l.valor).sort((a, b) => b.valor - a.valor);
  if (linhas.length > 13) {
    const resto = linhas.slice(12);
    linhas = [...linhas.slice(0, 12), { chave: '__outras__', nome: `Outras (${resto.length})`, valor: MEDIAS.has(m) ? null : resto.reduce((s, l) => s + l.valor, 0) }];
  }
  const total = calcularCaixa(base, [m])[m];
  desenhar(el.querySelector('[data-grafico="categorias"]'), barras(c, linhas, m, total, (l) => (l.chave === '__outras__' ? c.antigas[2] : c.principal)), (p) => {
    const l = linhas[p.dataIndex];
    if (l.chave === '__outras__') return toast('Use a Tabela de análise (linhas por categoria) para ver todas.');
    mudar(() => alternar('categoria_id', l.chave), '[data-abrir-filtro="categoria_id"]')(ctx);
  });
}

function graficoQuebra(el, ctx, c, fatos, m) {
  const d = estado.quebra in DIMENSOES_CAIXA ? estado.quebra : 'area';
  const base = fatosDaMetrica(fatos, m);
  const linhas = agruparCaixa(base, d, [m]).map((g) => ({ chave: g.chave, nome: nomeDim(d, g.chave), valor: g[m] })).filter((l) => l.valor).sort((a, b) => b.valor - a.valor);
  desenhar(el.querySelector('[data-grafico="quebra"]'), barras(c, linhas, m, calcularCaixa(base, [m])[m]), (p) => mudar(() => alternar(d, linhas[p.dataIndex].chave), `[data-abrir-filtro="${d}"]`)(ctx));
}

function graficoAnos(el, c, todos, m, hoje) {
  const acumulado = estado.acumulado && !MEDIAS.has(m);
  const anos = comparativoAnos(todos, m, { acumulado, hoje }).filter((a) => a.ano <= hoje.slice(0, 4)).slice(-3);
  const n = anos.length;
  desenhar(el.querySelector('[data-grafico="anos"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 56, top: 36, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: c.texto2 } },
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', formatter: (ps) => linhasTooltip(`${ps[0].name}${acumulado ? ' (acumulado)' : ''}`, ps.filter((p) => p.value != null).reverse().map((p) => [marca(p.color), p.seriesName, fmt(m, p.value)])) },
    xAxis: eixoCategoria(c, MESES, { boundaryGap: false }),
    yAxis: eixoValor(c, MEDIDAS_CAIXA[m].formato === 'int' ? (v) => num(v) : eixoBrl),
    series: anos.map((a, i) => {
      const atual = i === n - 1;
      const cor = atual ? c.principal : c.antigas[Math.min(c.antigas.length - 1, n - 2 - i)];
      return {
        name: a.ano, type: 'line', data: a.valores, symbol: 'circle', symbolSize: atual ? 8 : 6, z: atual ? 5 : 2,
        lineStyle: { width: atual ? 3 : 2, color: cor }, itemStyle: { color: cor, borderColor: c.fundo, borderWidth: 2 },
        endLabel: { show: true, formatter: a.ano, color: atual ? c.texto : c.texto2, fontWeight: atual ? 600 : 400 }, emphasis: { focus: 'series' },
      };
    }),
  });
}

function graficoCalor(el, ctx, c, fatos, f, m, meses) {
  const base = fatosDaMetrica(fatos, m);
  const porAno = meses.length > 24;
  const colunas = porAno ? [...new Set(base.map((l) => l.ano))].sort() : meses;
  const chaveCol = porAno ? 'ano' : 'mes';
  const cats = agruparCaixa(base, 'categoria_id', [m]).filter((g) => g[m]).sort((a, b) => Math.abs(b[m]) - Math.abs(a[m])).slice(0, 10).map((g) => g.chave);
  const dados = [];
  let maior = 0;
  cats.forEach((cat, y) => {
    const porCol = new Map(agruparCaixa(base.filter((l) => (l.categoria_id ?? null) === cat), chaveCol, [m]).map((g) => [g.chave, g[m]]));
    colunas.forEach((k, x) => { const v = porCol.get(k); if (!v) return; maior = Math.max(maior, Math.abs(v)); dados.push([x, y, v]); });
  });
  desenhar(el.querySelector('[data-grafico="calor"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 8, top: 4, bottom: 64, containLabel: true },
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'item', formatter: (p) => linhasTooltip(`${nomeDim('categoria_id', cats[p.value[1]])} · ${porAno ? colunas[p.value[0]] : rotMes(colunas[p.value[0]])}`, [['', MEDIDAS_CAIXA[m].nome, fmt(m, p.value[2])]]) },
    xAxis: eixoCategoria(c, colunas.map((k) => (porAno ? k : rotMes(k))), { axisLabel: { color: c.texto2, fontSize: 11, interval: 'auto', hideOverlap: true, rotate: colunas.length > 6 && el.clientWidth < 700 ? 45 : colunas.length > 12 ? 45 : 0 } }),
    yAxis: eixoCategoria(c, cats.map((k) => nomeDim('categoria_id', k)), { inverse: true, axisLabel: { color: c.texto, fontSize: 12, width: 150, overflow: 'truncate' } }),
    visualMap: { min: 0, max: maior || 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 140, text: ['mais', 'menos'], textStyle: { color: c.texto2 }, inRange: { color: c.escala }, formatter: (v) => fmt(m, v, true) },
    series: [{ type: 'heatmap', data: dados, cursor: 'pointer', itemStyle: { borderColor: c.fundo, borderWidth: 2, borderRadius: 4 }, emphasis: { itemStyle: { borderColor: c.texto, borderWidth: 2 } } }],
  }, (p) => {
    const cat = cats[p.value[1]], k = colunas[p.value[0]];
    const periodo = porAno ? { de: `${k}-01-01`, ate: `${k}-12-31` } : { de: `${k}-01`, ate: fimDoMes(k) };
    abrir(ctx, { preset: 'personalizado', ...periodo, dims: { ...estado.dims, categoria_id: [cat] } }, `Mostrando ${nomeDim('categoria_id', cat)} em ${porAno ? k : rotMes(k)}. Use Voltar para sair.`);
  });
}

// ---------- janelas e eventos
function janelaFiltro(ctx, modelo, d) {
  const valores = valoresDe(modelo, d);
  const marcados = new Set((estado.dims[d] || []).map(codificar));
  const janela = dialogo({
    titulo: `Filtrar por ${DIMENSOES_CAIXA[d].nome.toLowerCase()}`,
    corpo: `<form class="grid gap-3">
      ${valores.length > 8 ? '<input type="search" class="campo" placeholder="Procurar" aria-label="Procurar na lista" data-procurar>' : ''}
      <div class="flex gap-3 text-sm font-semibold"><button type="button" class="text-brand-700 underline dark:text-brand-300" data-todos>Marcar todos</button><button type="button" class="text-brand-700 underline dark:text-brand-300" data-nenhum>Desmarcar todos</button></div>
      <fieldset class="grid max-h-[50dvh] gap-1 overflow-y-auto"><legend class="sr-only">${DIMENSOES_CAIXA[d].plural}</legend>
        ${valores.map((v) => `<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-stone-100 dark:hover:bg-stone-800" data-item="${esc(nomeDim(d, v).toLowerCase())}">
          <input type="checkbox" class="size-5 accent-brand-600" value="${esc(codificar(v))}" ${marcados.has(codificar(v)) ? 'checked' : ''}><span>${esc(nomeDim(d, v))}</span></label>`).join('')}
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
    corpo: `<p class="text-sm text-stone-600 dark:text-stone-400">Os números respeitam os filtros escolhidos. A fórmula está no jeito do DAX (Power BI), para quem conhece.</p>
      <dl class="mt-3 grid gap-3">${Object.values(MEDIDAS_CAIXA).map((x) => `<div class="rounded-xl border border-stone-200 p-3 dark:border-stone-800">
        <dt class="font-semibold">${esc(x.nome)}</dt><dd class="mt-0.5 text-sm">${esc(x.explica)}</dd>
        <dd class="mt-1.5"><code class="rounded bg-stone-100 px-1.5 py-0.5 text-xs dark:bg-stone-800">${esc(x.formula)}</code></dd></div>`).join('')}</dl>
      <p class="mt-3 text-sm text-stone-600 dark:text-stone-400"><strong>Organizar por</strong>: ${Object.values(BASES_RELATORIO).map((b) => `<strong>${esc(b.nome)}</strong>: ${esc(b.explica)}`).join(' ')} O cartão entra sempre pelo mês da fatura.</p>
      <p class="mt-2 text-sm text-stone-600 dark:text-stone-400"><strong>Comparação</strong>: cada indicador mostra quanto subiu ou caiu em relação ao mesmo período do ano anterior. Verde é bom, vermelho é ruim (para gastos, cair é bom). Na sobra das entradas, a diferença é em pontos percentuais (p.p.).</p>`,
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
      return mudar(() => { estado.preset = novo; }, `[data-preset="${novo}"]`)(ctx);
    }
    if (b.dataset.abrirFiltro) return janelaFiltro(ctx, modelo, b.dataset.abrirFiltro);
    if (b.dataset.tirar) {
      const d = b.dataset.tirar, v = decodificar(b.dataset.valor);
      return mudar(() => { estado.dims = { ...estado.dims, [d]: (estado.dims[d] || []).filter((x) => x !== v) }; }, '[data-limpar], [data-abrir-filtro]')(ctx);
    }
    if ('limpar' in b.dataset) return mudar(() => { estado.dims = {}; }, '[data-abrir-filtro]')(ctx);
    if ('voltar' in b.dataset) {
      const antes = JSON.parse(pilhaVoltar.pop());
      return mudar(() => Object.assign(estado, antes), pilhaVoltar.length ? '[data-voltar]' : `[data-preset="${antes.preset}"]`)(ctx);
    }
    if (b.dataset.metrica) {
      // clicar de novo no indicador escolhido volta para o padrão (Gastos)
      const novo = estado.metrica === b.dataset.metrica ? PADRAO.metrica : b.dataset.metrica;
      return mudar(() => { estado.metrica = novo; }, `[data-metrica="${b.dataset.metrica}"]`)(ctx);
    }
    if (b.dataset.quebra) return mudar(() => { estado.quebra = b.dataset.quebra; }, `[data-quebra="${b.dataset.quebra}"]`)(ctx);
    if (b.dataset.ordenar) {
      const col = b.dataset.ordenar;
      return mudar(() => { estado.ordem = [col, estado.ordem[0] === col ? !estado.ordem[1] : col !== '_nome']; }, `[data-ordenar="${col}"]`)(ctx);
    }
    if ('csv' in b.dataset) return baixarPlanilha(fatos);
    if ('formulas' in b.dataset) return janelaFormulas();
  };
  el.onchange = (e) => {
    const x = e.target;
    if ((x.name === 'de' || x.name === 'ate') && x.value) return mudar(() => { estado.preset = 'personalizado'; estado[x.name] = x.value; }, `input[name="${x.name}"]`)(ctx);
    if ('acumulado' in x.dataset) return mudar(() => { estado.acumulado = x.checked; }, '[data-acumulado]')(ctx);
    if ('base' in x.dataset) return mudar(() => { estado.base = x.value; }, '[data-base]')(ctx);
    if ('linhas' in x.dataset) return mudar(() => { estado.linhas = x.value; estado.ordem = x.value === 'mes' || x.value === 'ano' ? ['_nome', false] : ['gastos', true]; }, '[data-linhas]')(ctx);
  };
}
