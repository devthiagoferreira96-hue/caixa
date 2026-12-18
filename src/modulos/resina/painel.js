// Painel de análise da Resina (estilo Power BI). A tela de verdade fica em bi/painel-tela.js
// e só é baixada quando a pessoa abre o Painel (assim os gráficos não pesam nas outras telas).
import { seDesligado } from './comum.js';

export default {
  titulo: 'Painel',
  usaMes: false,
  ajuda: `
    <p>O <strong>Painel</strong> junta tudo o que foi lançado (cargas, insumos e conta corrente) em números e gráficos, como um relatório do Power BI.</p>
    <p><strong>Filtros no topo</strong>: escolha o período (safra, mês, 12 meses, ou as datas que quiser) e, se precisar, só alguns produtores, fazendas, contas, motoristas, caminhões ou destinos. Os filtros valem para todos os números e gráficos ao mesmo tempo.</p>
    <p><strong>Indicadores</strong>: cada quadro mostra o total e quanto subiu ou caiu em relação ao mesmo período do ano anterior. Toque num quadro para ver aquele número nos gráficos.</p>
    <p><strong>Gráficos que filtram</strong>: toque num produtor, numa fazenda ou num mês para filtrar ou abrir só aquele pedaço. O botão <strong>Voltar</strong> desfaz.</p>
    <p><strong>Tocar de novo</strong> num filtro que está escolhido tira a escolha (no período, volta para <strong>Tudo</strong>).</p>
    <p><strong>Tabela de análise</strong>: escolha como separar as linhas (produtor, fazenda, mês, safra...), ordene por qualquer coluna e baixe em planilha.</p>
    <p>Em <strong>Como cada número é calculado</strong> estão as fórmulas de cada indicador.</p>`,
  async render(el, ctx) {
    if (seDesligado(el)) return;
    const { renderPainel } = await import('./bi/painel-tela.js');
    if (!ctx.aindaAtual()) return;
    await renderPainel(el, ctx);
  },
};
