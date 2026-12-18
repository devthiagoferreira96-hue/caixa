// =====================================================================
// Painel de análise — 3) VISUALIZAÇÃO. Gráficos com Apache ECharts (vai dentro do build:
// funciona sem internet). Só as partes usadas são importadas, para o app não pesar.
// As cores vêm do tema escolhido em Ajustes > Aparência (claro e escuro).
// =====================================================================
import * as echarts from 'echarts/core';
import { BarChart, LineChart, HeatmapChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, VisualMapComponent, MarkLineComponent, AriaComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

echarts.use([BarChart, LineChart, HeatmapChart, GridComponent, TooltipComponent, LegendComponent, VisualMapComponent, MarkLineComponent, AriaComponent, SVGRenderer]);

const ativos = new Set();

/** Converte qualquer cor CSS (inclusive oklch) para #rrggbb — o ECharts só entende hex/rgb */
const tela = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function hex(cor) {
  tela.clearRect(0, 0, 1, 1);
  tela.fillStyle = '#000';
  tela.fillStyle = cor;
  tela.fillRect(0, 0, 1, 1);
  const [r, g, b] = tela.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}
const variavel = (nome) => hex(getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || '#888');

/** Cores do momento (lidas de novo a cada desenho: a pessoa pode ter trocado o tema) */
export function cores() {
  const escuro = document.documentElement.classList.contains('dark');
  const v = (n) => variavel(`--color-${n}`);
  return {
    escuro,
    texto: escuro ? v('stone-100') : v('stone-900'),
    texto2: escuro ? v('stone-400') : v('stone-600'),
    grade: escuro ? v('stone-800') : v('stone-200'),
    eixo: escuro ? v('stone-700') : v('stone-300'),
    fundo: escuro ? v('stone-900') : v('cartao'),
    principal: escuro ? v('brand-400') : v('brand-600'),
    // safras anteriores: cinzas cada vez mais claros (a atual fica com a cor principal)
    antigas: escuro ? [v('stone-300'), v('stone-500'), v('stone-600')] : [v('stone-600'), v('stone-400'), v('stone-300')],
    // escala de intensidade (mapa de calor): uma cor só, do claro ao escuro
    escala: escuro ? [v('stone-800'), v('brand-800'), v('brand-600'), v('brand-400'), v('brand-200')] : [v('brand-50'), v('brand-200'), v('brand-400'), v('brand-600'), v('brand-800')],
  };
}

/** Partes comuns: fonte, tooltip e eixos discretos */
export function base(c) {
  return {
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', color: c.texto2 },
    animationDuration: 350,
    aria: { enabled: true, decal: { show: false } },
    tooltip: {
      backgroundColor: c.fundo, borderColor: c.eixo, borderWidth: 1, padding: [8, 12],
      textStyle: { color: c.texto, fontSize: 13 }, extraCssText: 'border-radius:12px;box-shadow:0 8px 24px rgb(0 0 0 / .15);',
      confine: true,
    },
  };
}
export const eixoCategoria = (c, dados, extra = {}) => ({
  type: 'category', data: dados, axisLine: { lineStyle: { color: c.eixo } }, axisTick: { show: false },
  axisLabel: { color: c.texto2, fontSize: 12 }, ...extra,
});
export const eixoValor = (c, formatar, extra = {}) => ({
  type: 'value', splitLine: { lineStyle: { color: c.grade } }, axisLabel: { color: c.texto2, fontSize: 12, formatter: formatar, hideOverlap: true }, ...extra,
});

/**
 * Desenha (ou redesenha) um gráfico dentro de `el`. Acompanha o tamanho da caixa.
 * `aoClicar(params)` recebe o clique numa barra/ponto (para filtrar os outros gráficos).
 */
export function desenhar(el, opcao, aoClicar) {
  let g = echarts.getInstanceByDom(el);
  if (!g) {
    g = echarts.init(el, null, { renderer: 'svg' });
    const obs = new ResizeObserver(() => { if (el.isConnected) g.resize(); });
    obs.observe(el);
    ativos.add({ g, obs, el });
  }
  g.setOption(opcao, true);
  g.off('click');
  if (aoClicar) g.on('click', aoClicar);
  return g;
}

/** Libera os gráficos que saíram da tela (troca de tela ou redesenho) */
export function liberarSoltos() {
  for (const a of [...ativos]) {
    if (a.el.isConnected) continue;
    a.obs.disconnect();
    a.g.dispose();
    ativos.delete(a);
  }
}
export function liberarTodos() {
  for (const a of ativos) { a.obs.disconnect(); a.g.dispose(); }
  ativos.clear();
}

/**
 * Clique em qualquer ponto da coluna de uma categoria do eixo X (não só em cima da barra) chama `fn(índice)`.
 * Mais fácil de acertar no celular e em barras baixas.
 */
export function cliqueNaColuna(g, fn) {
  const zr = g.getZr();
  zr.off('click');
  zr.on('click', (e) => {
    const ponto = [e.offsetX, e.offsetY];
    if (!g.containPixel('grid', ponto)) return;
    const r = g.convertFromPixel({ gridIndex: 0 }, ponto); // [x, y]: no eixo de categorias, x é o índice da coluna
    const i = Math.round(Array.isArray(r) ? r[0] : NaN);
    if (Number.isFinite(i) && i >= 0) fn(i);
  });
  zr.setCursorStyle?.('pointer');
}
