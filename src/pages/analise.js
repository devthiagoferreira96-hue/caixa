// Análise do Caixa (estilo Power BI). A tela de verdade fica em analise-tela.js e só é baixada
// quando a pessoa abre a Análise (assim os gráficos não pesam nas outras telas).
export default {
  titulo: 'Análise',
  usaMes: false,
  ajuda: `
    <p>A <strong>Análise</strong> junta todos os lançamentos (caixa e cartão) em números e gráficos, como um relatório do Power BI.</p>
    <p><strong>Filtros no topo</strong>: escolha o período (este mês, últimos 12 meses, o ano, ou as datas que quiser) e, se precisar, só algumas áreas, grupos, categorias, contas, cartões ou pessoas. Os filtros valem para tudo ao mesmo tempo.</p>
    <p><strong>Organizar por</strong>: vencimento, competência ou pagamento, como no Relatório. O cartão entra sempre pelo mês da fatura.</p>
    <p><strong>Indicadores</strong>: cada quadro mostra o total e quanto subiu ou caiu em relação ao mesmo período do ano anterior. Toque num quadro para ver aquele número nos gráficos.</p>
    <p><strong>Gráficos que filtram</strong>: toque numa categoria, área ou mês para filtrar ou abrir só aquele pedaço. O botão <strong>Voltar</strong> desfaz.</p>
    <p><strong>Tocar de novo</strong> num filtro que está escolhido tira a escolha (no período, volta para <strong>Tudo</strong>).</p>
    <p><strong>Tabela de análise</strong>: separe as linhas como quiser (categoria, grupo, mês, conta, pessoa...), ordene por qualquer coluna e baixe em planilha.</p>
    <p>Pagamento de fatura e transferência entre contas não contam como gasto: as compras do cartão já entram pelas parcelas.</p>`,
  async render(el, ctx) {
    const { renderAnalise } = await import('./analise-tela.js');
    if (!ctx.aindaAtual()) return;
    await renderAnalise(el, ctx);
  },
};
