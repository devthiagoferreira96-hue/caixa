// Painel Financeiro (estilo Power BI): o dinheiro do Caixa e da Resina juntos. A tela de verdade fica em
// financeiro-tela.js e só é baixada quando a pessoa abre o Financeiro (assim os gráficos não pesam nas outras telas).
export default {
  titulo: 'Financeiro',
  usaMes: false,
  ajuda: `
    <p>O <strong>Financeiro</strong> mostra a saúde do dinheiro da família e da Resina juntos, como um relatório do Power BI: saldo, o que entrou e saiu, o que falta pagar e receber, faturas e bancos.</p>
    <p><strong>Pelo dinheiro de verdade</strong>: o que foi pago ou recebido entra no dia em que o dinheiro saiu ou entrou; o que está em aberto, no vencimento. O pagamento da fatura conta como saída (as compras do cartão em si ficam na Análise).</p>
    <p><strong>Filtros no topo</strong>: escolha o período (este mês, próximos 3 meses, 12 meses, o ano, ou as datas que quiser) e, se precisar, só algumas áreas, grupos, categorias, contas, cartões, pessoas, a situação ou só o que veio da Resina. Os filtros valem para tudo ao mesmo tempo.</p>
    <p><strong>Saldo</strong>: quanto há nas contas no fim do período. Sem filtro de contas, valem as contas que somam no saldo do Início. O <strong>saldo previsto</strong> conta também o que está em aberto até o fim do período.</p>
    <p><strong>Indicadores</strong>: cada quadro mostra o total e quanto subiu ou caiu em relação ao mesmo período do ano anterior. Toque num quadro (Recebido, Pago, A pagar...) para ver aquele número nos gráficos.</p>
    <p><strong>Gráficos que filtram</strong>: toque num mês, numa conta, num cartão ou numa categoria para filtrar ou abrir só aquele pedaço. Em <strong>A pagar e a receber por prazo</strong>, toque num prazo para ver a lista. O botão <strong>Voltar</strong> desfaz.</p>
    <p><strong>Tocar de novo</strong> num filtro que está escolhido tira a escolha (no período, volta para <strong>Tudo</strong>).</p>
    <p><strong>Tabela de análise</strong>: separe as linhas como quiser (mês, conta, categoria, Caixa ou Resina...), ordene por qualquer coluna e baixe em planilha.</p>`,
  async render(el, ctx) {
    const { renderFinanceiro } = await import('./financeiro-tela.js');
    if (!ctx.aindaAtual()) return;
    await renderFinanceiro(el, ctx);
  },
};
