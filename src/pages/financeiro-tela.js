// =====================================================================
// Painel Financeiro (estilo Power BI): o dinheiro do Caixa e da Resina juntos.
// Filtros no topo valem para tudo; clicar numa barra filtra (ou abre) aquele pedaço.
// As contas ficam em lib/analise-financeiro.js. Mesmo jeito da Análise e do Painel da Resina.
// Carregada só quando a pessoa abre o Financeiro (o ECharts não pesa nas outras telas).
// =====================================================================
import { local } from '../lib/local-db.js';
import { brl, esc, hojeISO, dataCompleta } from '../lib/format.js';
import { icone, dialogo, toast } from '../lib/ui.js';
import { store, buscar } from '../lib/store.js';
import {
  montarModeloFinanceiro, DIMENSOES_FIN, MEDIDAS_FIN, MEDIDAS_SALDO, GRUPO_FINANCEIRO, CAT_FATURA, CAT_TRANSFERENCIA,
  filtrarFin, filtrosAtivosFin, calcularFin, agruparFin, saldosDoPeriodo, saldoPorConta, porPrazo, abertosDoPrazo,
  faturasDoPeriodo, fluxoMensal, comparativoAnosFin, anoAnteriorFin, periodosFin, mesesEntreFin, PRAZOS,
} from '../lib/analise-financeiro.js';
import { cores, base as baseGrafico, eixoCategoria, eixoValor, desenhar, liberarSoltos, cliqueNaColuna } from '../components/graficos.js';
import { resinaAtiva, todasAsCargas, movimentosComCaixa, insumosEntre } from '../modulos/resina/dados.js';
import { aReceberPorConta } from '../modulos/resina/calculos.js';

// ---------- escolhas da pessoa (ficam neste aparelho)
const CHAVE = 'caixa-painel-financeiro'; // só os filtros escolhidos no Financeiro (os dados ficam no banco, que esta tela só lê)
const PADRAO = { preset: '12m', de: null, ate: null, dims: {}, metrica: 'pago', quebra: 'area', linhas: 'mes', ordem: ['_nome', false], acumulado: true };
let estado = (() => { try { return { ...PADRAO, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }; } catch { return { ...PADRAO }; } })();
const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch { /* sem armazenamento */ } };
let pilhaVoltar = [];
let focoDepois = null;
window.addEventListener('hashchange', () => setTimeout(liberarSoltos, 0));

const KPIS = ['saldo', 'saldo_previsto', 'recebido', 'pago', 'fluxo', 'a_receber', 'a_pagar', 'atrasado'];
const METRICAS = new Set(['recebido', 'pago', 'fluxo', 'a_receber', 'a_pagar', 'atrasado']); // indicadores que viram métrica dos gráficos
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotMes = (k) => `${MESES[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`;
const num = (v, c = 0) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: c });
const compacto = (v) => Number(v || 0).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const infoDe = (id) => MEDIDAS_FIN[id] || MEDIDAS_SALDO[id];
function fmt(id, v, curto = false) {
  if (v == null || Number.isNaN(v)) return '—';
  const f = infoDe(id)?.formato || 'brl';
  if (f === 'int') return num(v);
  if (f === 'meses') return `${num(v, 1)} ${Math.abs(v) >= 0.95 && Math.abs(v) < 1.05 ? 'mês' : 'meses'}`;
  return curto && Math.abs(v) >= 10000 ? `R$ ${compacto(v)}` : brl(v);
}
const eixoBrl = (v) => (Math.abs(v) >= 1000 ? `R$ ${compacto(v)}` : `R$ ${num(v)}`);

const NOMES_SISTEMA = { caixa: 'Caixa da família', resina: 'Resina' };
const NOMES_SITUACAO = { realizado: 'Realizado (pago/recebido)', previsto: 'Previsto (em aberto)', atrasado: 'Atrasado' };
function nomeDim(d, v) {
  if (d === 'mes') return rotMes(v);
  if (d === 'ano') return String(v);
  if (d === 'sistema') return NOMES_SISTEMA[v] || v;
  if (d === 'situacao') return NOMES_SITUACAO[v] || v;
  if (d === 'area' || d === 'grupo') return v || 'Sem grupo';
  if (d === 'categoria_id' && v === CAT_FATURA) return 'Pagamento de fatura';
  if (d === 'categoria_id' && v === CAT_TRANSFERENCIA) return 'Transferência entre contas';
  if (v == null) return { categoria_id: 'Sem categoria', conta_id: 'Sem conta (fatura a pagar)', cartao_id: 'Sem cartão', pessoa_id: 'Sem pessoa' }[d] || '—';
  const tabela = { categoria_id: 'categorias', conta_id: 'contas', cartao_id: 'cartoes', pessoa_id: 'pessoas' }[d];
  return buscar(tabela, v)?.nome || 'Excluído';
}
const NULO = '__nenhum__';
const codificar = (v) => (v == null ? NULO : String(v));
const decodificar = (s) => (s === NULO ? null : s);

function contexto(modelo) {
  const { hoje } = modelo;
  const presets = periodosFin(hoje, modelo);
  let { de, ate } = estado;
  const p = presets.find((x) => x.id === estado.preset);
  if (p) ({ de, ate } = p);
  if (!de || !ate) ({ de, ate } = presets.find((x) => x.id === '12m'));
  if (de > ate) [de, ate] = [ate, de];
  const f = { de, ate };
  for (const d of Object.keys(DIMENSOES_FIN)) f[d] = estado.dims[d] || [];
  return { presets, f };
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

/** Entradas ou saídas, conforme a métrica (o fluxo usa as duas). Transferência nunca entra. */
const fatosDaMetrica = (fatos, m) => {
  const tipo = MEDIDAS_FIN[m].tipo;
  return fatos.filter((l) => l.origem !== 'transferencia' && (tipo === 'ambos' || l.tipo === tipo));
};

// ---------- tela
export async function renderFinanceiro(el, ctx) {
  const tabelas = local.tabelas();
  const modelo = montarModeloFinanceiro(tabelas, hojeISO());
  if (!modelo.fatos.length) {
    el.innerHTML = `<div class="card mx-auto mt-4 max-w-xl animate-entrar"><p class="font-semibold">Ainda não há movimentos para analisar</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">O painel financeiro monta os números a partir das entradas, saídas e faturas do Caixa (e do que a Resina lança nele).</p>
      <a href="#novo" class="btn-primario mt-4">${icone('mais')} Novo lançamento</a></div>`;
    return;
  }
  const { hoje } = modelo;
  const { presets, f } = contexto(modelo);
  const fatos = filtrarFin(modelo, f);
  const med = calcularFin(fatos);
  const sal = saldosDoPeriodo(modelo, f, fatos);
  Object.assign(med, { saldo: sal.final, saldo_previsto: sal.previsto, folego: sal.folego });
  // comparação justa: período que ainda não terminou compara só até hoje, nos dois anos
  const ateHoje = f.ate > hoje && f.de <= hoje;
  const fComp = ateHoje ? { ...f, ate: hoje } : f;
  const fAnt = anoAnteriorFin(fComp);
  const medComp = ateHoje ? { ...calcularFin(filtrarFin(modelo, fComp)), saldo: sal.final } : med;
  const antCompleto = Boolean(modelo.primeiraData) && modelo.primeiraData <= fAnt.de;
  const medAnt = antCompleto ? { ...calcularFin(filtrarFin(modelo, fAnt)), saldo: saldosDoPeriodo(modelo, fAnt, []).final } : {};
  const m = METRICAS.has(estado.metrica) ? estado.metrica : 'pago';
  const ativos = filtrosAtivosFin(f);
  const meses = mesesEntreFin(f.de, f.ate);
  const presetAtual = presets.find((p) => p.id === estado.preset);
  const textoAnt = ateHoje ? `mesma época de ${fAnt.ate.slice(0, 4)}` : `mesmo período de ${fAnt.de.slice(0, 4) === fAnt.ate.slice(0, 4) ? fAnt.de.slice(0, 4) : `${fAnt.de.slice(0, 4)}/${fAnt.ate.slice(2, 4)}`}`;
  const nomeM = MEDIDAS_FIN[m].nome;
  const prazos = porPrazo(modelo, f);
  const faturas = faturasDoPeriodo(modelo, f);
  const fin = fatos.filter((l) => l.grupo === GRUPO_FINANCEIRO);
  const contas = saldoPorConta(modelo, f, f.ate < hoje ? f.ate : hoje).filter((c) => c.noSaldo || f.conta_id.length || Math.abs(c.saldo) > 0.004);
  const comResina = fatos.some((l) => l.sistema === 'resina');
  const temResina = comResina || resinaAtiva();

  el.innerHTML = `<div class="grid gap-4 animate-entrar">
    ${secaoFiltros(modelo, f, presets, ativos)}

    <section aria-labelledby="t-kpi">
      <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="t-kpi" class="text-sm font-semibold text-stone-600 dark:text-stone-400">${presetAtual ? esc(presetAtual.nome) : 'Período escolhido'} · ${dataCompleta(f.de)} a ${dataCompleta(f.ate)} · pelo dia em que o dinheiro entrou ou saiu</h2>
        <span class="flex flex-wrap gap-x-4 gap-y-1">
          <a href="#analise" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Análise do Caixa</a>
          ${resinaAtiva() ? '<a href="#painel" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Painel da Resina</a>' : ''}
          <button type="button" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300" data-formulas>Como cada número é calculado</button>
        </span>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">${KPIS.map((id) => kpi(id, med[id], medComp[id], medAnt[id], m === id, textoAnt, med)).join('')}</div>
    </section>

    ${!fatos.length ? `<div class="card" role="status"><p class="font-semibold">Nada encontrado com estes filtros</p>
      <p class="mt-1 text-sm text-stone-600 dark:text-stone-400">Troque o período ou tire algum filtro.</p>
      ${ativos.length ? '<button type="button" class="btn-sec mt-3" data-limpar>Tirar os filtros</button>' : ''}</div>` : `
    <section class="card" aria-labelledby="t-fluxo">
      ${cabecalho('t-fluxo', meses.length > 1 ? 'Fluxo de caixa por mês' : 'Fluxo de caixa', meses.length > 1 ? 'Cor forte: o que já entrou ou saiu. Cor clara: o que está em aberto. A linha é o saldo no fim de cada mês, na escala da direita (tracejada = previsto). Toque num mês para abrir só ele.' : 'Abra um período maior para ver mês a mês.')}
      <div data-grafico="fluxo" class="h-80 w-full"></div>
    </section>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-contas">
        ${cabecalho('t-contas', 'Saldo por conta', `No fim do período${f.ate > hoje ? ' (hoje)' : ''}. Toque numa conta para filtrar o painel.`)}
        <div data-grafico="contas" class="w-full" style="height:${Math.max(150, 44 + contas.length * 36)}px"></div>
      </section>
      <section class="card" aria-labelledby="t-prazo">
        ${cabecalho('t-prazo', 'A pagar e a receber por prazo', 'Tudo o que está em aberto, contando de hoje (não depende do período). Toque num prazo para ver a lista.')}
        <div data-grafico="prazo" class="h-72 w-full"></div>
      </section>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-quebra">
        ${cabecalho('t-quebra', `${nomeM} por ${DIMENSOES_FIN[estado.quebra]?.nome.toLowerCase() || 'área'}`, 'Toque numa barra para filtrar.')}
        <div class="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Separar por">
          ${['area', 'grupo', 'categoria_id', 'conta_id', 'sistema', 'pessoa_id'].map((d) => `<button type="button" class="chip" data-quebra="${d}" aria-pressed="${estado.quebra === d}">${DIMENSOES_FIN[d].nome}</button>`).join('')}
        </div>
        <div data-grafico="quebra" class="w-full" style="height:${Math.max(150, 44 + Math.min(13, linhasQuebra(fatos, m).length) * 36)}px"></div>
      </section>
      ${secaoVencimentos(modelo, f)}
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="card" aria-labelledby="t-faturas">
        ${cabecalho('t-faturas', 'Faturas dos cartões', faturas.length ? 'Pelo mês em que a fatura vence. Toque num cartão para filtrar.' : 'Nenhuma fatura no período.')}
        ${faturas.length ? `<div data-grafico="faturas" class="h-72 w-full"></div>
          <p class="mt-2 text-sm text-stone-600 dark:text-stone-400">${resumoFaturas(faturas)}</p>` : ''}
      </section>
      <section class="card" aria-labelledby="t-bancos">
        ${cabecalho('t-bancos', 'Bancos e empréstimos', fin.length ? `Categorias do grupo ${GRUPO_FINANCEIRO}: rendimentos, tarifas e empréstimos. Toque numa barra para filtrar.` : `Nenhum lançamento do grupo ${GRUPO_FINANCEIRO} no período.`)}
        ${fin.length ? `<div data-grafico="bancos" class="w-full" style="height:${Math.max(150, 60 + new Set(fin.map((l) => l.categoria_id)).size * 44)}px"></div>
          <p class="mt-2 text-sm text-stone-600 dark:text-stone-400">Entradas <strong class="valor-entrada">${brl(med.fin_entradas)}</strong> · saídas <strong class="valor-saida">${brl(med.fin_saidas)}</strong></p>` : ''}
      </section>
    </div>

    ${temResina ? `<section class="card" aria-labelledby="t-resina">
      ${cabecalho('t-resina', 'Resina no financeiro', 'O que a Resina lançou no Caixa: recebimentos da conta corrente, insumos pagos e arrendamento a receber.', resinaAtiva() ? `<a href="#painel" class="btn-neutro min-h-10 py-1.5">${icone('relatorio', 'size-4')} Painel da Resina</a>` : '')}
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        ${kpiSimples('Vindo da Resina', brl(med.resina_entradas), MEDIDAS_FIN.resina_entradas.explica, 'valor-entrada')}
        ${kpiSimples('Gasto pela Resina', brl(med.resina_saidas), MEDIDAS_FIN.resina_saidas.explica, 'valor-saida')}
        ${kpiSimples('Resultado da Resina', brl(Math.round((med.resina_entradas - med.resina_saidas) * 100) / 100), 'Vindo da Resina − gasto pela Resina, no período.', med.resina_entradas - med.resina_saidas < 0 ? 'valor-saida' : 'valor-entrada')}
        <div class="kpi kpi-fixo" data-arrendamento title="Arrendamento das contas CNPJ/CPF que ainda falta receber (conta corrente da Resina, até hoje)."><span class="kpi-rotulo">Arrendamento a receber</span><span class="kpi-valor">…</span><span class="kpi-nota">conta corrente da Resina</span></div>
      </div>
      ${meses.length > 1 && comResina ? '<div data-grafico="resina" class="mt-3 h-56 w-full"></div>' : comResina ? '' : '<p class="mt-3 text-sm text-stone-600 dark:text-stone-400">Nada da Resina no Caixa neste período. Recebimentos marcados para entrar no Caixa, insumos pagos por uma conta e a parte do produtor a receber aparecem aqui.</p>'}
    </section>` : ''}

    <section class="card" aria-labelledby="t-anos">
      ${cabecalho('t-anos', `Ano a ano · ${nomeM}`, 'Janeiro a dezembro. O ano atual fica colorido; os anteriores, em cinza.',
        `<label class="flex items-center gap-2 text-sm font-medium"><input type="checkbox" class="size-5 accent-brand-600" data-acumulado ${estado.acumulado ? 'checked' : ''}> Acumulado</label>`)}
      <div data-grafico="anos" class="h-72 w-full"></div>
    </section>

    ${secaoMatriz(fatos, med)}`}
  </div>`;

  if (fatos.length) {
    liberarSoltos();
    const c = cores();
    graficoFluxo(el, ctx, c, modelo, f, fatos, meses);
    graficoContas(el, ctx, c, contas);
    graficoPrazo(el, c, modelo, f, prazos);
    graficoQuebra(el, ctx, c, fatos, m);
    if (faturas.length) graficoFaturas(el, ctx, c, faturas, f);
    if (fin.length) graficoBancos(el, ctx, c, fin);
    if (comResina && meses.length > 1) graficoResina(el, c, fatos, meses);
    graficoAnos(el, c, filtrarFin(modelo, { ...f, de: '0000-01-01', ate: '9999-12-31' }), m, hoje);
    if (temResina) preencherArrendamento(el, ctx);
  }
  ligarEventos(el, ctx, modelo, f, fatos);
  if (focoDepois) { el.querySelector(focoDepois)?.focus({ preventScroll: true }); focoDepois = null; }
}

const cabecalho = (id, titulo, dica, extra = '') => `
  <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
    <div class="min-w-0"><h2 id="${id}" class="font-semibold">${esc(titulo)}</h2><p class="text-sm text-stone-600 dark:text-stone-400">${esc(dica)}</p></div>${extra}
  </div>`;

const kpiSimples = (rotulo, valor, explica, classe = '') => `<div class="kpi kpi-fixo" title="${esc(explica)}"><span class="kpi-rotulo">${esc(rotulo)}</span><span class="kpi-valor ${classe}">${valor}</span></div>`;

function kpi(id, v, comp, ant, ativo, textoAnt, med) {
  const info = infoDe(id);
  const d = comp == null || ant == null || !ant ? null : ((comp - ant) / Math.abs(ant)) * 100;
  let nota = `<span class="kpi-nota">${ant === undefined ? 'os lançamentos começam depois do' : 'sem dados para comparar com'} ${esc(textoAnt)}</span>`;
  if (id === 'saldo_previsto') nota = `<span class="kpi-nota">no fim do período, se tudo o que está em aberto for pago e recebido</span>`;
  else if (id === 'saldo' && med.folego != null && med.folego > 0) nota = `<span class="kpi-nota">dá para <strong>${fmt('folego', med.folego)}</strong> de saídas, na média do período</span>`;
  else if (id === 'atrasado' && !v) nota = '<span class="kpi-nota valor-entrada">nada atrasado</span>';
  else if (d != null) {
    const subiu = d >= 0;
    const bom = info.menorMelhor ? !subiu : subiu;
    nota = `<span class="kpi-nota ${Math.abs(d) < 0.05 ? '' : bom ? 'valor-entrada' : 'valor-saida'}">${icone(subiu ? 'entrada' : 'saida', 'inline size-3.5 align-[-2px]')}<span class="sr-only">${subiu ? 'subiu' : 'caiu'}</span>
      <strong>${num(Math.abs(d), 1)}%</strong> <span class="text-stone-600 dark:text-stone-400">vs ${esc(textoAnt)}</span></span>`;
  }
  const tag = METRICAS.has(id) ? 'button' : 'div';
  const sinal = id === 'fluxo' || id === 'saldo' || id === 'saldo_previsto' ? (v < 0 ? 'valor-saida' : 'valor-entrada') : id === 'atrasado' && v > 0 ? 'valor-saida' : '';
  return `<${tag} ${tag === 'button' ? `type="button" data-metrica="${id}" aria-pressed="${ativo}"` : ''} class="kpi ${tag === 'div' ? 'kpi-fixo' : ''}" title="${esc(info.explica)}">
    <span class="kpi-rotulo">${esc(info.nome)}</span>
    <span class="kpi-valor ${sinal}">${fmt(id, v)}</span>${nota}</${tag}>`;
}

function valoresDe(modelo, d) {
  const soma = new Map();
  for (const l of modelo.fatos) soma.set(l[d] ?? null, (soma.get(l[d] ?? null) || 0) + Math.abs(l.valor));
  return [...soma].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

function secaoFiltros(modelo, f, presets, ativos) {
  const personalizado = !presets.some((p) => p.id === estado.preset);
  const chips = ativos.flatMap((d) => f[d].map((v) => `<li><button type="button" class="chip chip-filtro" data-tirar="${d}" data-valor="${esc(codificar(v))}" aria-label="Tirar o filtro ${esc(DIMENSOES_FIN[d].nome)}: ${esc(nomeDim(d, v))}">
    <span class="text-stone-600 dark:text-stone-400">${DIMENSOES_FIN[d].nome}:</span> ${esc(nomeDim(d, v))} ${icone('x', 'size-3.5')}</button></li>`));
  return `<section class="card grid gap-3 p-3 sm:p-4" aria-label="Filtros do painel financeiro">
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
      ${Object.entries(DIMENSOES_FIN).map(([d, info]) => {
        const n = f[d].length;
        if (valoresDe(modelo, d).length < 2 && !n) return '';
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

/** Linha de um movimento em aberto (lista de vencimentos e janela do prazo) */
function itemAberto(l) {
  const ondeVem = l.origem === 'fatura' ? nomeDim('cartao_id', l.cartao_id) : nomeDim('categoria_id', l.categoria_id);
  const selo = l.situacao === 'atrasado' ? '<span class="selo selo-atraso">atrasado</span>' : '';
  return `<li class="flex items-center gap-3 border-t border-stone-100 py-2 first:border-t-0 dark:border-stone-800">
    <span class="flex size-7 shrink-0 items-center justify-center rounded-full ${l.tipo === 'entrada' ? 'bg-emerald-50 text-entrada dark:bg-emerald-950 dark:text-emerald-400' : 'bg-red-50 text-saida dark:bg-red-950 dark:text-red-400'}">${icone(l.tipo === 'entrada' ? 'entrada' : 'saida', 'size-4')}<span class="sr-only">${l.tipo === 'entrada' ? 'a receber' : 'a pagar'}</span></span>
    <span class="min-w-0 flex-1"><span class="block truncate font-medium">${esc(l.descricao || ondeVem)}</span>
      <span class="flex flex-wrap items-center gap-x-1.5 text-sm text-stone-600 dark:text-stone-400"><span class="truncate">${esc(ondeVem)} · vence ${dataCompleta(l.data)}${l.sistema === 'resina' ? ' · Resina' : ''}</span>${selo}</span></span>
    <span class="shrink-0 font-semibold tabular-nums ${l.tipo === 'entrada' ? 'valor-entrada' : ''}">${brl(l.valor)}</span></li>`;
}

function secaoVencimentos(modelo, f) {
  const abertos = modelo.fatos.filter((l) => l.situacao !== 'realizado' && l.origem !== 'transferencia' && filtrosAtivosFin(f).every((d) => d === 'situacao' || f[d].includes(l[d] ?? null)))
    .sort((a, b) => a.data.localeCompare(b.data)).slice(0, 8);
  return `<section class="card" aria-labelledby="t-venc">
    ${cabecalho('t-venc', 'Próximos vencimentos', 'Os 8 primeiros em aberto (atrasados primeiro), a pagar e a receber.', '<a href="#extrato" class="text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">Abrir o Extrato</a>')}
    ${abertos.length ? `<ol class="grid">${abertos.map(itemAberto).join('')}</ol>` : '<p class="text-sm text-stone-600 dark:text-stone-400">Nada em aberto. Tudo em dia.</p>'}
  </section>`;
}

function resumoFaturas(faturas) {
  const total = faturas.reduce((s, x) => s + x.total, 0);
  const falta = faturas.reduce((s, x) => s + x.falta, 0);
  const resina = faturas.reduce((s, x) => s + x.resina, 0);
  return `Total <strong>${brl(Math.round(total * 100) / 100)}</strong> · falta pagar <strong class="${falta > 0.004 ? 'valor-saida' : ''}">${brl(Math.round(falta * 100) / 100)}</strong>${resina > 0.004 ? ` · insumos da Resina no cartão <strong>${brl(Math.round(resina * 100) / 100)}</strong>` : ''}`;
}

// ---------- matriz
const LINHAS = { mes: 'Mês', ano: 'Ano', area: 'Área', grupo: 'Grupo', categoria_id: 'Categoria', conta_id: 'Conta', cartao_id: 'Cartão', sistema: 'Caixa ou Resina', situacao: 'Situação', pessoa_id: 'Pessoa' };
const COLUNAS = ['recebido', 'pago', 'fluxo', 'a_receber', 'a_pagar', 'atrasado', 'faturas', 'lancamentos'];
function linhasMatriz(fatos) {
  const dim = estado.linhas in LINHAS ? estado.linhas : 'mes';
  const linhas = agruparFin(fatos.filter((l) => l.origem !== 'transferencia'), dim, COLUNAS).map((l) => ({ ...l, _nome: nomeDim(dim, l.chave) }));
  const [col, desc] = estado.ordem;
  const chave = (l) => (col === '_nome' ? (dim === 'mes' || dim === 'ano' ? l.chave : l._nome) : l[col] ?? -Infinity);
  linhas.sort((a, b) => { const x = chave(a), y = chave(b); const r = typeof x === 'string' ? x.localeCompare(y, 'pt-BR') : x - y; return desc ? -r : r; });
  return { dim, linhas };
}
function secaoMatriz(fatos, med) {
  const { dim, linhas } = linhasMatriz(fatos);
  const [col, desc] = estado.ordem;
  const th = (id, nome, classe = 'text-right') => `<th scope="col" class="${classe} whitespace-nowrap px-3 py-2 font-semibold" aria-sort="${col === id ? (desc ? 'descending' : 'ascending') : 'none'}">
    <button type="button" class="inline-flex items-center gap-1 hover:underline" data-ordenar="${id}">${nome}${col === id ? icone(desc ? 'saida' : 'entrada', 'size-3.5') : ''}</button></th>`;
  return `<section class="card" aria-labelledby="t-matriz">
    ${cabecalho('t-matriz', 'Tabela de análise', 'Escolha como separar as linhas. Toque no nome de uma coluna para ordenar.',
      `<div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-2 text-sm font-semibold">Linhas por <select class="campo min-h-10 w-auto py-1.5" data-linhas>${Object.entries(LINHAS).map(([k, n]) => `<option value="${k}" ${k === dim ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button type="button" class="btn-neutro min-h-10 py-1.5" data-csv>${icone('baixar', 'size-4')} Baixar planilha</button></div>`)}
    <div class="-mx-4 overflow-x-auto sm:-mx-5">
      <table class="tabela-colunas w-full min-w-[56rem] text-sm tabular-nums">
        <caption class="sr-only">Medidas por ${LINHAS[dim].toLowerCase()}</caption>
        <thead><tr>${th('_nome', LINHAS[dim], 'text-left')}${COLUNAS.map((c) => th(c, MEDIDAS_FIN[c].nome)).join('')}</tr></thead>
        <tbody>${linhas.map((l) => `<tr><th scope="row" class="px-3 py-2 text-left font-medium">${esc(l._nome)}</th>
          ${COLUNAS.map((c) => `<td class="whitespace-nowrap px-3 py-2 text-right ${c === 'fluxo' && l[c] < 0 ? 'valor-saida' : c === 'atrasado' && l[c] > 0 ? 'valor-saida' : ''}">${fmt(c, l[c])}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr class="border-t-2 border-stone-300 font-bold dark:border-stone-600"><th scope="row" class="px-3 py-2 text-left">Total</th>
          ${COLUNAS.map((c) => `<td class="whitespace-nowrap px-3 py-2 text-right">${fmt(c, med[c])}</td>`).join('')}</tr></tfoot>
      </table>
    </div>
  </section>`;
}
function baixarPlanilha(fatos) {
  const { dim, linhas } = linhasMatriz(fatos);
  const n = (v) => (v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ','));
  const csv = [[LINHAS[dim], ...COLUNAS.map((c) => MEDIDAS_FIN[c].nome)], ...linhas.map((l) => [l._nome, ...COLUNAS.map((c) => n(l[c]))])]
    .map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `financeiro-${LINHAS[dim].toLowerCase().replace(/\s+/g, '-')}-${hojeISO()}.csv`;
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
const coresEntradaSaida = (c) => ({ entrada: c.escuro ? '#34d399' : corVar('--color-entrada'), saida: c.escuro ? '#f87171' : corVar('--color-saida') });
const legenda = (c) => ({ top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: c.texto2 } });

function graficoFluxo(el, ctx, c, modelo, f, fatos, meses) {
  const { entrada, saida } = coresEntradaSaida(c);
  const serie = fluxoMensal(modelo, f, fatos);
  const nPassados = serie.filter((s) => !s.futuro).length;
  const barra = (nome, chave, cor, pilha, claro) => ({
    name: nome, type: 'bar', stack: pilha, data: serie.map((s) => s[chave]), barMaxWidth: 28, cursor: 'pointer',
    itemStyle: { color: cor, opacity: claro ? 0.4 : 1, borderRadius: claro ? [4, 4, 0, 0] : 0 },
  });
  const caixa = el.querySelector('[data-grafico="fluxo"]');
  const g = desenhar(caixa, {
    ...baseGrafico(c),
    // no celular a legenda (6 itens) quebra em duas linhas: mais espaço em cima
    grid: { left: 8, right: 8, top: caixa.clientWidth < 520 ? 62 : 36, bottom: 8, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } },
      formatter: (ps) => linhasTooltip(ps[0].name, ps.filter((p) => p.value != null && (p.value || p.seriesType === 'line')).map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoCategoria(c, serie.map((s) => rotMes(s.mes))),
    // o saldo fica na própria escala (à direita): senão ele achata as barras do mês
    yAxis: [eixoValor(c, eixoBrl), eixoValor(c, eixoBrl, { position: 'right', splitLine: { show: false } })],
    series: [
      barra('Recebido', 'recebido', entrada, 'entrada', false),
      barra('A receber', 'a_receber', entrada, 'entrada', true),
      barra('Pago', 'pago', saida, 'saida', false),
      barra('A pagar', 'a_pagar', saida, 'saida', true),
      { name: 'Saldo', type: 'line', yAxisIndex: 1, data: serie.map((s, i) => (i < nPassados ? s.saldo : null)), symbol: 'circle', symbolSize: 7, z: 5, connectNulls: false,
        lineStyle: { width: 2, color: c.antigas[0] }, itemStyle: { color: c.antigas[0], borderColor: c.fundo, borderWidth: 2 } },
      { name: 'Saldo previsto', type: 'line', yAxisIndex: 1, data: serie.map((s, i) => (i >= nPassados - 1 ? s.saldo : null)), symbol: 'emptyCircle', symbolSize: 7, z: 5,
        lineStyle: { width: 2, type: 'dashed', color: c.antigas[0] }, itemStyle: { color: c.antigas[0] } },
    ],
  });
  if (meses.length > 1) cliqueNaColuna(g, (i) => {
    const k = serie[i]?.mes;
    if (k) abrir(ctx, { preset: 'personalizado', de: `${k}-01`, ate: fimDoMes(k) }, `Mostrando ${rotMes(k)}. Use Voltar para sair.`);
  });
}

function barras(c, linhas, formatar, total, cor = () => c.principal) {
  return {
    ...baseGrafico(c),
    grid: { left: 8, right: 64, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'item', formatter: (p) => linhasTooltip(p.name, [[marca(p.color), linhas[p.dataIndex].rotulo || 'Valor', formatar(p.value)], ...(total > 0 && p.value > 0 ? [['', 'Do total', `${num((p.value / total) * 100, 1)}%`]] : [])]) },
    xAxis: eixoValor(c, eixoBrl, { splitNumber: 3 }),
    yAxis: eixoCategoria(c, linhas.map((l) => l.nome), { inverse: true, axisLabel: { color: c.texto, fontSize: 13, width: 140, overflow: 'truncate' } }),
    series: [{
      type: 'bar', barMaxWidth: 20, cursor: 'pointer',
      data: linhas.map((l) => ({ value: l.valor, itemStyle: { color: cor(l), borderRadius: l.valor < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', color: c.texto2, fontSize: 12, formatter: (p) => (total > 0 && p.value > 0 ? `${num((p.value / total) * 100, 0)}%` : `R$ ${compacto(p.value)}`) },
    }],
  };
}

function graficoContas(el, ctx, c, contas) {
  const { saida } = coresEntradaSaida(c);
  const linhas = contas.map((x) => ({ chave: x.conta_id, nome: x.nome + (x.noSaldo ? '' : ' (fora do saldo)'), valor: x.saldo, rotulo: 'Saldo' })).sort((a, b) => b.valor - a.valor);
  desenhar(el.querySelector('[data-grafico="contas"]'), barras(c, linhas, brl, 0, (l) => (l.valor < 0 ? saida : c.principal)), (p) => mudar(() => alternar('conta_id', linhas[p.dataIndex].chave), '[data-abrir-filtro="conta_id"]')(ctx));
}

function graficoPrazo(el, c, modelo, f, prazos) {
  const { entrada, saida } = coresEntradaSaida(c);
  const g = desenhar(el.querySelector('[data-grafico="prazo"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } }, formatter: (ps) => linhasTooltip(ps[0].name, ps.map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoCategoria(c, prazos.map((p) => p.nome), { axisLabel: { color: c.texto2, fontSize: 12, interval: 0, hideOverlap: true } }),
    yAxis: eixoValor(c, eixoBrl),
    series: [
      { name: 'A receber', type: 'bar', data: prazos.map((p) => p.a_receber), barMaxWidth: 28, barGap: '10%', cursor: 'pointer', itemStyle: { color: entrada, borderRadius: [4, 4, 0, 0] } },
      { name: 'A pagar', type: 'bar', data: prazos.map((p, i) => ({ value: p.a_pagar, itemStyle: { color: saida, opacity: i === 0 ? 1 : 0.75, borderRadius: [4, 4, 0, 0] } })), barMaxWidth: 28, cursor: 'pointer', itemStyle: { color: saida } },
    ],
  });
  // a coluna inteira do prazo responde ao toque (não só em cima da barra)
  cliqueNaColuna(g, (i) => prazos[i] && janelaPrazo(modelo, f, prazos[i]));
}

function linhasQuebra(fatos, m) {
  const d = estado.quebra in DIMENSOES_FIN ? estado.quebra : 'area';
  return agruparFin(fatosDaMetrica(fatos, m), d, [m]).map((g) => ({ chave: g.chave, nome: nomeDim(d, g.chave), valor: g[m], rotulo: MEDIDAS_FIN[m].nome }))
    .filter((l) => l.valor).sort((a, b) => b.valor - a.valor);
}
function graficoQuebra(el, ctx, c, fatos, m) {
  const d = estado.quebra in DIMENSOES_FIN ? estado.quebra : 'area';
  let linhas = linhasQuebra(fatos, m);
  if (linhas.length > 13) {
    const resto = linhas.slice(12);
    linhas = [...linhas.slice(0, 12), { chave: '__outras__', nome: `Outras (${resto.length})`, valor: resto.reduce((s, l) => s + l.valor, 0), rotulo: MEDIDAS_FIN[m].nome }];
  }
  const total = calcularFin(fatosDaMetrica(fatos, m), [m])[m];
  desenhar(el.querySelector('[data-grafico="quebra"]'), barras(c, linhas, brl, m === 'fluxo' ? 0 : total, (l) => (l.chave === '__outras__' ? c.antigas[2] : c.principal)), (p) => {
    const l = linhas[p.dataIndex];
    if (l.chave === '__outras__') return toast('Use a Tabela de análise para ver todas.');
    mudar(() => alternar(d, l.chave), `[data-abrir-filtro="${d}"]`)(ctx);
  });
}

function graficoFaturas(el, ctx, c, faturas, f) {
  const meses = mesesEntreFin(f.de, f.ate);
  const ids = [...new Set(faturas.map((x) => x.cartao_id))];
  const paleta = [c.principal, ...c.antigas];
  const g = desenhar(el.querySelector('[data-grafico="faturas"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } },
      formatter: (ps) => {
        const k = meses[ps[0].dataIndex];
        return linhasTooltip(`Fatura de ${ps[0].name}`, ps.filter((p) => p.value).map((p) => {
          const x = faturas.find((y) => y.mes === k && y.cartao_id === ids[p.seriesIndex]);
          return [marca(p.color), `${p.seriesName}${x?.falta > 0.004 ? ' (falta ' + brl(x.falta) + ')' : x?.estado === 'paga' ? ' (paga)' : ''}`, brl(p.value)];
        }));
      } },
    xAxis: eixoCategoria(c, meses.map(rotMes)),
    yAxis: eixoValor(c, eixoBrl),
    series: ids.map((id, i) => ({
      name: nomeDim('cartao_id', id), type: 'bar', stack: 'faturas', barMaxWidth: 28, cursor: 'pointer',
      data: meses.map((k) => faturas.find((x) => x.mes === k && x.cartao_id === id)?.total ?? 0),
      itemStyle: { color: paleta[i % paleta.length], borderRadius: i === ids.length - 1 ? [4, 4, 0, 0] : 0 },
    })),
  }, (p) => mudar(() => alternar('cartao_id', ids[p.seriesIndex]), '[data-abrir-filtro="cartao_id"]')(ctx));
  return g;
}

function graficoBancos(el, ctx, c, fin) {
  const { entrada, saida } = coresEntradaSaida(c);
  const cats = agruparFin(fin, 'categoria_id', ['recebido', 'a_receber', 'pago', 'a_pagar'])
    .map((g) => ({ chave: g.chave, nome: nomeDim('categoria_id', g.chave), entradas: Math.round((g.recebido + g.a_receber) * 100) / 100, saidas: Math.round((g.pago + g.a_pagar) * 100) / 100 }))
    .sort((a, b) => b.entradas + b.saidas - (a.entradas + a.saidas));
  desenhar(el.querySelector('[data-grafico="bancos"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 64, top: 36, bottom: 4, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } }, formatter: (ps) => linhasTooltip(ps[0].name, ps.map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoValor(c, eixoBrl, { splitNumber: 3 }),
    yAxis: eixoCategoria(c, cats.map((x) => x.nome), { inverse: true, axisLabel: { color: c.texto, fontSize: 13, width: 140, overflow: 'truncate' } }),
    series: [
      { name: 'Entradas', type: 'bar', data: cats.map((x) => x.entradas), barMaxWidth: 16, cursor: 'pointer', itemStyle: { color: entrada, borderRadius: [0, 4, 4, 0] } },
      { name: 'Saídas', type: 'bar', data: cats.map((x) => x.saidas), barMaxWidth: 16, cursor: 'pointer', itemStyle: { color: saida, borderRadius: [0, 4, 4, 0] } },
    ],
  }, (p) => mudar(() => alternar('categoria_id', cats[p.dataIndex].chave), '[data-abrir-filtro="categoria_id"]')(ctx));
}

function graficoResina(el, c, fatos, meses) {
  const { entrada, saida } = coresEntradaSaida(c);
  const resina = fatos.filter((l) => l.sistema === 'resina');
  const porMes = new Map(agruparFin(resina, 'mes', ['resina_entradas', 'resina_saidas']).map((g) => [g.chave, g]));
  desenhar(el.querySelector('[data-grafico="resina"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: c.grade, opacity: 0.4 } }, formatter: (ps) => linhasTooltip(ps[0].name, ps.map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoCategoria(c, meses.map(rotMes)),
    yAxis: eixoValor(c, eixoBrl),
    series: [
      { name: 'Vindo da Resina', type: 'bar', data: meses.map((k) => porMes.get(k)?.resina_entradas ?? 0), barMaxWidth: 24, barGap: '10%', itemStyle: { color: entrada, borderRadius: [4, 4, 0, 0] } },
      { name: 'Gasto pela Resina', type: 'bar', data: meses.map((k) => porMes.get(k)?.resina_saidas ?? 0), barMaxWidth: 24, itemStyle: { color: saida, borderRadius: [4, 4, 0, 0] } },
    ],
  });
}

function graficoAnos(el, c, todos, m, hoje) {
  const acumulado = estado.acumulado;
  const anos = comparativoAnosFin(fatosDaMetrica(todos, m), m, { acumulado, hoje }).filter((a) => a.ano <= hoje.slice(0, 4)).slice(-3);
  const n = anos.length;
  desenhar(el.querySelector('[data-grafico="anos"]'), {
    ...baseGrafico(c),
    grid: { left: 8, right: 56, top: 36, bottom: 8, containLabel: true },
    legend: legenda(c),
    tooltip: { ...baseGrafico(c).tooltip, trigger: 'axis', formatter: (ps) => linhasTooltip(`${ps[0].name}${acumulado ? ' (acumulado)' : ''}`, ps.filter((p) => p.value != null).reverse().map((p) => [marca(p.color), p.seriesName, brl(p.value)])) },
    xAxis: eixoCategoria(c, MESES, { boundaryGap: false }),
    yAxis: eixoValor(c, eixoBrl),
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

/** Arrendamento a receber da Resina (mesma conta do Início). Vem depois, sem travar a tela. */
async function preencherArrendamento(el, ctx) {
  const quadro = el.querySelector('[data-arrendamento]');
  if (!quadro) return;
  const valor = quadro.querySelector('.kpi-valor');
  try {
    const titulares = store.resina_titulares.filter((t) => t.ativo !== false);
    if (!resinaAtiva() || !titulares.length) { valor.textContent = '—'; return; }
    const [{ cargas, itensPorCarga }, movimentos, insumos] = await Promise.all([todasAsCargas(), movimentosComCaixa(), insumosEntre('0000-01-01', '9999-12-31')]);
    if (!ctx.aindaAtual() || !quadro.isConnected) return;
    const total = aReceberPorConta(cargas, itensPorCarga, movimentos, insumos, titulares.map((t) => t.id), hojeISO()).reduce((s, r) => s + r.aReceber, 0);
    valor.textContent = brl(Math.round(total * 100) / 100);
    if (total > 0.004) valor.classList.add('valor-entrada');
  } catch (e) {
    console.error(e);
    valor.textContent = '—';
  }
}

// ---------- janelas e eventos
function janelaPrazo(modelo, f, prazo) {
  const itens = abertosDoPrazo(modelo, f, prazo.id).sort((a, b) => a.data.localeCompare(b.data));
  dialogo({
    titulo: `${prazo.nome}: em aberto`,
    largura: 'max-w-2xl',
    corpo: `<p class="text-sm text-stone-600 dark:text-stone-400">A pagar <strong class="valor-saida">${brl(prazo.a_pagar)}</strong> · a receber <strong class="valor-entrada">${brl(prazo.a_receber)}</strong> · ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}</p>
      ${itens.length ? `<ol class="mt-2 grid">${itens.map(itemAberto).join('')}</ol>` : '<p class="mt-2 text-sm">Nada neste prazo.</p>'}
      <a href="#extrato" class="btn-neutro mt-4 w-full" data-fechar>${icone('extrato', 'size-4')} Abrir o Extrato para pagar ou receber</a>`,
  });
}

function janelaFiltro(ctx, modelo, d) {
  const valores = valoresDe(modelo, d);
  const marcados = new Set((estado.dims[d] || []).map(codificar));
  const janela = dialogo({
    titulo: `Filtrar por ${DIMENSOES_FIN[d].nome.toLowerCase()}`,
    corpo: `<form class="grid gap-3">
      ${valores.length > 8 ? '<input type="search" class="campo" placeholder="Procurar" aria-label="Procurar na lista" data-procurar>' : ''}
      <div class="flex gap-3 text-sm font-semibold"><button type="button" class="text-brand-700 underline dark:text-brand-300" data-todos>Marcar todos</button><button type="button" class="text-brand-700 underline dark:text-brand-300" data-nenhum>Desmarcar todos</button></div>
      <fieldset class="grid max-h-[50dvh] gap-1 overflow-y-auto"><legend class="sr-only">${DIMENSOES_FIN[d].plural}</legend>
        ${valores.map((v) => `<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-stone-100 dark:hover:bg-stone-800" data-item="${esc(nomeDim(d, v).toLowerCase())}">
          <input type="checkbox" class="size-5 accent-brand-600" value="${esc(codificar(v))}" ${marcados.has(codificar(v)) ? 'checked' : ''}><span>${esc(nomeDim(d, v))}</span></label>`).join('')}
      </fieldset>
      <p class="dica mt-0">Nenhum marcado = todos.${d === 'conta_id' ? ' O saldo passa a ser só das contas marcadas.' : ''}</p>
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
  const todas = [...Object.values(MEDIDAS_SALDO), ...Object.values(MEDIDAS_FIN)];
  dialogo({
    titulo: 'Como cada número é calculado',
    largura: 'max-w-2xl',
    corpo: `<p class="text-sm text-stone-600 dark:text-stone-400">Os números respeitam os filtros escolhidos. A fórmula está no jeito do DAX (Power BI), para quem conhece.</p>
      <dl class="mt-3 grid gap-3">${todas.map((x) => `<div class="rounded-xl border border-stone-200 p-3 dark:border-stone-800">
        <dt class="font-semibold">${esc(x.nome)}</dt><dd class="mt-0.5 text-sm">${esc(x.explica)}</dd>
        <dd class="mt-1.5"><code class="rounded bg-stone-100 px-1.5 py-0.5 text-xs dark:bg-stone-800">${esc(x.formula)}</code></dd></div>`).join('')}</dl>
      <p class="mt-3 text-sm text-stone-600 dark:text-stone-400"><strong>Regime de caixa</strong>: o que foi pago ou recebido entra no dia em que o dinheiro saiu ou entrou; o que está em aberto, no vencimento. O pagamento da fatura é a saída de dinheiro do cartão (as compras em si ficam na Análise do Caixa). Fatura que falta pagar entra como saída prevista no vencimento.</p>
      <p class="mt-2 text-sm text-stone-600 dark:text-stone-400"><strong>Relação com a Resina</strong>: o que a Resina lança no Caixa (recebimentos, insumos e arrendamento a receber) fica marcado como “Resina” no filtro <strong>Caixa ou Resina</strong>.</p>
      <p class="mt-2 text-sm text-stone-600 dark:text-stone-400"><strong>Comparação</strong>: cada indicador mostra quanto subiu ou caiu em relação ao mesmo período do ano anterior. Verde é bom, vermelho é ruim (para saídas, cair é bom).</p>`,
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
      // clicar de novo no indicador escolhido volta para o padrão (Pago)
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
    if ('linhas' in x.dataset) return mudar(() => { estado.linhas = x.value; estado.ordem = x.value === 'mes' || x.value === 'ano' ? ['_nome', false] : ['pago', true]; }, '[data-linhas]')(ctx);
  };
}
