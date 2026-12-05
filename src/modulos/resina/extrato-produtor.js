// Extrato do produtor: o lado DELE, para mandar ao produtor. Junta as cargas e os insumos dele de todas as contas.
// - Cargas: histórico da parte dele (100% − arrendamento), paga direto a ele por quem compra a resina, na nota.
// - Insumos: só informação (a parte cobrada dele e se ele já devolveu, conforme o "a receber" do Caixa).
// Não grava nada e não mexe no Caixa: a Conta corrente continua sendo o controle da proprietária.
import { brl, esc, dataCompleta, nomeMes, mesISO } from '../../lib/format.js';
import { store } from '../../lib/store.js';
import { local } from '../../lib/local-db.js';
import { icone, estadoVazio, toast } from '../../lib/ui.js';
import { entregar } from '../../components/backup.js';
import { todasAsCargas, insumosEntre } from './dados.js';
import { nomeProduto, quantidade } from './insumos.js';
import { extratoDoProdutor, codigoCarga } from './calculos.js';
import { gerarPdfProdutor, gerarExcelProdutor, textoSituacao, TEXTO_CARGAS, TEXTO_INSUMOS } from './exportar-produtor.js';
import { numero, quadro, nomeProdutor, titular, seDesligado } from './comum.js';

/** Produtor e período escolhidos. A Conta corrente preenche ao abrir esta tela pelo botão dela. */
export const filtroProdutor = { produtor: '', de: '', ate: '', periodoMes: '' };

const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && d >= '2000-01-01' && d <= '2100-12-31';
const fimDoMes = (iso) => { const [a, m] = iso.split('-').map(Number); return `${iso.slice(0, 8)}${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };

/** O mês do topo inteiro, ou as datas de "De" e "Até" (como na Conta corrente). Trocar o mês volta ao mês inteiro. */
function periodoDaTela() {
  const inicio = mesISO(store.mes);
  if (filtroProdutor.periodoMes !== inicio) { filtroProdutor.de = ''; filtroProdutor.ate = ''; filtroProdutor.periodoMes = inicio; }
  let de = dataValida(filtroProdutor.de) ? filtroProdutor.de : inicio;
  let ate = dataValida(filtroProdutor.ate) ? filtroProdutor.ate : fimDoMes(inicio);
  if (de > ate) [de, ate] = [ate, de];
  return { de, ate, escolhido: de !== inicio || ate !== fimDoMes(inicio) };
}

const moeda = (v) => (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => `${numero(v, 2)}%`;
const nomeConta = (id) => (id ? titular(id)?.nome ?? 'Conta excluída' : 'Sem conta');
const textoInsumo = (l) => `${quantidade(l.quantidade, l.produto_id)} ${nomeProduto(l.produto_id)}${l.obs ? ` - ${l.obs}` : ''}`;
const corSituacao = (e) => (e === 'pendente' ? 'selo-aberto' : e === 'recebido' ? 'selo-ok' : 'selo-neutro');

export default {
  titulo: 'Extrato do produtor',
  usaMes: true,
  ajuda: `
    <p>O extrato do <strong>lado do produtor</strong>, para mandar a ele. Escolha o produtor e o período: aparecem as cargas e os insumos dele de <strong>todas as contas</strong> (CNPJ, CPF...).</p>
    <p><strong>Cargas</strong>: a parte dele em cada carga (100% menos o arrendamento). Quem compra a resina paga essa parte direto a ele, na nota fiscal, então aqui fica só o <strong>registro</strong>.</p>
    <p><strong>Insumos</strong>: só como informação. Mostra a parte cobrada dele e a situação: <em>Devolvido</em> (a entrada "a receber" foi marcada como recebida no Extrato do Caixa), <em>Falta devolver</em> ou <em>Não lançado no Caixa</em>.</p>
    <p>Esta tela <strong>não muda nada</strong>: não lança no Caixa e não mexe na Conta corrente, que continua mostrando a parte da proprietária.</p>
    <p><strong>Exportar PDF</strong> e <strong>Exportar Excel</strong> saem com o produtor e o período escolhidos, bons para mandar a ele.</p>`,

  async render(el, ctx) {
    if (seDesligado(el)) return;
    if (ctx.param && store.resina_produtores.some((p) => p.id === ctx.param)) filtroProdutor.produtor = ctx.param;
    const [{ cargas, itensPorCarga }, insumos] = await Promise.all([todasAsCargas(), insumosEntre('0000-01-01', '9999-12-31')]);
    if (!ctx.aindaAtual()) return;

    // produtores que têm carga ou insumo (os ativos sem nada também, para poder escolher)
    const comDados = new Set([...[...itensPorCarga.values()].flat().map((i) => i.produtor_id), ...insumos.map((i) => i.produtor_id)]);
    const produtores = store.resina_produtores.filter((p) => p.ativo !== false || comDados.has(p.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    if (!produtores.length) {
      el.innerHTML = `<div class="card mx-auto w-full max-w-xl animate-entrar">${estadoVazio('Nenhum produtor cadastrado', 'Cadastre os produtores e registre as cargas para ver o extrato de cada um.', `<a href="#resina-cadastros" class="btn-primario">${icone('cadastros')} Abrir os cadastros</a>`)}</div>`;
      return;
    }
    if (!produtores.some((p) => p.id === filtroProdutor.produtor)) filtroProdutor.produtor = '';
    const prodId = filtroProdutor.produtor;
    const periodo = periodoDaTela();
    const textoPeriodo = periodo.escolhido ? `${dataCompleta(periodo.de)} a ${dataCompleta(periodo.ate)}` : nomeMes(store.mes);
    const x = prodId ? extratoDoProdutor({ cargas, itensPorCarga, insumos, lancamentos: local.tabelas().lancamentos || [], produtorId: prodId, de: periodo.de, ate: periodo.ate }) : null;
    const nome = prodId ? esc(nomeProdutor(prodId)) : '';

    el.innerHTML = `<div class="grid gap-4 animate-entrar">
      <section class="card grid gap-3" aria-label="Escolher produtor e período">
        <div class="flex flex-wrap items-end gap-3">
          <div class="w-full sm:w-64"><label class="rotulo text-xs" for="ep-produtor">Produtor</label>
            <select id="ep-produtor" class="campo" data-produtor><option value="">Escolha o produtor</option>${produtores.map((p) =>
              `<option value="${p.id}" ${p.id === prodId ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></div>
          <span class="flex-1"></span>
          <div class="flex flex-wrap gap-2">
            <a href="#conta-corrente" class="btn-neutro">${icone('extrato')} Conta corrente</a>
            <button type="button" class="btn-sec" data-exportar ${prodId ? '' : 'disabled'}>${icone('planilha')} Exportar Excel</button>
            <button type="button" class="btn-sec" data-exportar-pdf ${prodId ? '' : 'disabled'}>${icone('documento')} Exportar PDF</button>
          </div>
        </div>
        <fieldset class="flex flex-wrap items-end gap-2">
          <legend class="sr-only">Período do extrato</legend>
          <div class="min-w-36 flex-1 sm:flex-none"><label for="ep-de" class="rotulo text-xs">De</label><input id="ep-de" type="date" class="campo" data-periodo-campo value="${periodo.de}"></div>
          <div class="min-w-36 flex-1 sm:flex-none"><label for="ep-ate" class="rotulo text-xs">Até</label><input id="ep-ate" type="date" class="campo" data-periodo-campo value="${periodo.ate}"></div>
          <button type="button" class="btn-sec" data-filtrar-periodo>${icone('busca')} Filtrar</button>
          ${periodo.escolhido ? `<button type="button" class="btn-neutro" data-mes-inteiro>${icone('x')} Mês inteiro</button>` : ''}
          <p class="dica w-full" data-periodo-erro hidden role="alert"></p>
        </fieldset>
        <p class="text-sm text-stone-600 dark:text-stone-400">O lado do produtor, para mandar a ele: a parte dele nas cargas e os insumos, de todas as contas. Não mexe no Caixa nem na Conta corrente.</p>
      </section>
      ${!x ? `<div class="card">${estadoVazio('Escolha o produtor', 'Escolha o produtor acima para ver as cargas e os insumos dele no período.')}</div>` : `
      <div class="grid grid-cols-2 gap-2 lg:grid-cols-4" data-resumo-produtor>
        ${quadro('Cargas', `${x.total.cargas}`, `<p class="text-xs text-stone-600 dark:text-stone-400">${numero(x.total.kg, 2)} kg · ${numero(x.total.tbs, 1)} Tbs</p>`)}
        ${quadro('Total da resina', brl(x.total.valor), '<p class="text-xs text-stone-600 dark:text-stone-400">kg × R$ do kg</p>')}
        ${quadro('Parte do produtor', `<span class="text-brand-800 dark:text-brand-300">${brl(x.total.parte)}</span>`, '<p class="text-xs text-stone-600 dark:text-stone-400">Paga a ele na nota</p>')}
        ${quadro('Insumos (parte dele)', brl(x.total.insumosDele), `<p class="text-xs ${x.total.aDevolver ? 'font-semibold text-amber-800 dark:text-amber-300' : 'text-stone-600 dark:text-stone-400'}">${x.total.aDevolver ? `Falta devolver ${brl(x.total.aDevolver)}` : 'Nada pendente'}</p>`)}
      </div>
      ${secaoCargas(x, nome, textoPeriodo)}
      ${secaoInsumos(x, nome, textoPeriodo)}`}
    </div>`;

    // ---------- eventos
    el.onchange = (e) => {
      if (e.target.matches('[data-produtor]')) { filtroProdutor.produtor = e.target.value; ctx.atualizar(); }
    };
    const filtrarPeriodo = () => {
      const de = el.querySelector('#ep-de'), ate = el.querySelector('#ep-ate'), erro = el.querySelector('[data-periodo-erro]');
      const ruim = [de, ate].find((c) => !dataValida(c.value));
      [de, ate].forEach((c) => c.toggleAttribute('aria-invalid', c === ruim));
      if (ruim) { erro.textContent = 'Escolha uma data válida em "De" e em "Até".'; erro.hidden = false; return ruim.focus(); }
      filtroProdutor.de = de.value; filtroProdutor.ate = ate.value;
      return ctx.atualizar();
    };
    el.querySelectorAll('[data-periodo-campo]').forEach((c) => c.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); filtrarPeriodo(); } }));
    el.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.filtrarPeriodo !== undefined) filtrarPeriodo();
      else if (b.dataset.mesInteiro !== undefined) { filtroProdutor.de = ''; filtroProdutor.ate = ''; ctx.atualizar(); }
      else if (x && (b.dataset.exportar !== undefined || b.dataset.exportarPdf !== undefined)) {
        const pdf = b.dataset.exportarPdf !== undefined;
        const produtor = nomeProdutor(prodId);
        const dados = { produtor, periodo: textoPeriodo, extrato: x, nomeConta, textoInsumo };
        const sufixo = periodo.escolhido ? `${periodo.de}-a-${periodo.ate}` : periodo.de.slice(0, 7);
        const nomeArq = `extrato-${produtor}-${sufixo}.${pdf ? 'pdf' : 'xlsx'}`.replace(/[\\/:*?"<>|\s]+/g, '-');
        try {
          const bytes = pdf ? gerarPdfProdutor(dados) : gerarExcelProdutor(dados);
          const tipo = pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          if (await entregar(new File([bytes], nomeArq, { type: tipo }), 'Extrato do produtor')) toast(`${pdf ? 'PDF gerado' : 'Planilha gerada'}: ${nomeArq}`);
        } catch (err) { console.error(err); toast(`Não foi possível gerar ${pdf ? 'o PDF' : 'a planilha'}. Tente de novo.`, { tipo: 'erro' }); }
      }
    };
  },
};

const th = (c, i, direita) => `<th scope="col" class="px-1.5 py-2 font-semibold ${i >= direita ? 'text-right' : ''}">${c}</th>`;
const td = 'whitespace-nowrap px-1.5 py-2 text-right';
const cabeca = 'border-y border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-600 dark:border-stone-800 dark:bg-stone-800/50 dark:text-stone-400';
const pe = 'border-t-2 border-stone-200 font-semibold dark:border-stone-700';
const titulo = (id, t, periodo) => `<h2 id="${id}" class="card-titulo px-4 pt-4">${t} <span class="text-sm font-normal text-stone-600 dark:text-stone-400">· ${esc(periodo)}</span></h2>`;

function secaoCargas(x, nome, periodo) {
  const t = x.total;
  const linkCarga = (l) => `<a href="#carga/${l.carga_id}" class="font-medium underline-offset-2 hover:underline">${codigoCarga(l.carga)}</a>`;
  return `<section class="card p-0" aria-labelledby="t-ep-cargas" data-cargas-produtor>
    ${titulo('t-ep-cargas', `Cargas de ${nome}`, periodo)}
    <p class="dica px-4 pt-1">${TEXTO_CARGAS}</p>
    ${x.cargas.length ? `
    <div class="hidden overflow-x-auto pt-2 md:block">
      <table class="w-full min-w-[52rem] text-sm tabular-nums">
        <thead class="${cabeca}"><tr>${['Data', 'Carga', 'Nota', 'Destino', 'Conta', 'Tbs', 'kg', 'R$ do kg', 'Total', '% dele', 'Parte dele'].map((c, i) => th(c, i, 5)).join('')}</tr></thead>
        <tbody class="divide-y divide-stone-100 dark:divide-stone-800">${x.cargas.map((l) => `<tr>
          <td class="whitespace-nowrap px-1.5 py-2">${dataCompleta(l.data)}</td>
          <td class="whitespace-nowrap px-1.5 py-2">${linkCarga(l)}</td>
          <td class="px-1.5 py-2">${esc(l.nota)}</td><td class="px-1.5 py-2">${esc(l.destino)}</td><td class="px-1.5 py-2">${esc(nomeConta(l.titular_id))}</td>
          <td class="${td}">${numero(l.tbs, 1)}</td><td class="${td}">${numero(l.kg, 2)}</td><td class="${td}">${moeda(l.preco)}</td>
          <td class="${td}">${moeda(l.valor)}</td><td class="${td}">${pct(l.pct_dele)}</td><td class="${td} font-semibold text-brand-800 dark:text-brand-300">${moeda(l.parte)}</td></tr>`).join('')}</tbody>
        <tfoot class="${pe}"><tr><td class="px-1.5 py-2" colspan="5">Total · ${t.cargas} ${t.cargas === 1 ? 'carga' : 'cargas'}</td><td class="${td}">${numero(t.tbs, 1)}</td><td class="${td}">${numero(t.kg, 2)}</td><td></td>
          <td class="${td}">${moeda(t.valor)}</td><td></td><td class="${td}">${moeda(t.parte)}</td></tr></tfoot>
      </table>
    </div>
    <ul class="grid gap-2 px-4 pb-4 pt-2 md:hidden">${x.cargas.map((l) => `<li class="rounded-xl border border-stone-200 p-3 text-sm dark:border-stone-800">
      <div class="flex items-start justify-between gap-3">${linkCarga(l)}<span class="shrink-0 font-semibold tabular-nums text-brand-800 dark:text-brand-300">${brl(l.parte)}</span></div>
      <p class="mt-0.5 text-stone-600 dark:text-stone-400">${[dataCompleta(l.data), l.nota ? `Nota ${l.nota}` : '', l.destino, nomeConta(l.titular_id)].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="mt-0.5 tabular-nums text-stone-600 dark:text-stone-400">${numero(l.tbs, 1)} Tbs · ${numero(l.kg, 2)} kg · ${brl(l.preco)}/kg · total ${brl(l.valor)} · ${pct(l.pct_dele)} dele</p></li>`).join('')}
      <li class="px-1 text-sm font-semibold tabular-nums">Total: ${t.cargas} ${t.cargas === 1 ? 'carga' : 'cargas'} · parte dele ${brl(t.parte)}</li></ul>
    <div class="pb-4 max-md:hidden"></div>`
    : `<p class="px-4 pb-4 pt-2 text-sm text-stone-600 dark:text-stone-400">Nenhuma carga de ${nome} no período.</p>`}
  </section>`;
}

function secaoInsumos(x, nome, periodo) {
  const t = x.total;
  const selo = (s) => `<span class="selo ${corSituacao(s.estado)}">${esc(textoSituacao(s))}</span>`;
  return `<section class="card p-0" aria-labelledby="t-ep-insumos" data-insumos-produtor>
    ${titulo('t-ep-insumos', `Insumos de ${nome}`, periodo)}
    <p class="dica px-4 pt-1">${TEXTO_INSUMOS}</p>
    ${x.insumos.length ? `
    <div class="hidden overflow-x-auto pt-2 md:block">
      <table class="w-full min-w-[48rem] text-sm tabular-nums">
        <thead class="${cabeca}"><tr>${['Data', 'Insumo', 'Nota', 'Conta', 'Total', '% dele', 'Parte dele', 'Situação'].map((c, i) => th(c, i, 4)).join('')}</tr></thead>
        <tbody class="divide-y divide-stone-100 dark:divide-stone-800">${x.insumos.map((l) => `<tr>
          <td class="whitespace-nowrap px-1.5 py-2">${dataCompleta(l.data)}</td>
          <td class="min-w-40 px-1.5 py-2">${esc(textoInsumo(l))}</td>
          <td class="px-1.5 py-2">${esc(l.nota)}</td><td class="px-1.5 py-2">${esc(nomeConta(l.titular_id))}</td>
          <td class="${td}">${moeda(l.total)}</td><td class="${td}">${pct(l.pct_produtor)}</td><td class="${td} font-semibold">${moeda(l.parte)}</td>
          <td class="px-1.5 py-2 text-right">${selo(l.situacao)}</td></tr>`).join('')}</tbody>
        <tfoot class="${pe}"><tr><td class="px-1.5 py-2" colspan="4">Total</td><td class="${td}">${moeda(t.insumos)}</td><td></td><td class="${td}">${moeda(t.insumosDele)}</td>
          <td class="${td} ${t.aDevolver ? 'text-amber-800 dark:text-amber-300' : ''}">${t.aDevolver ? `Falta ${moeda(t.aDevolver)}` : ''}</td></tr></tfoot>
      </table>
    </div>
    <ul class="grid gap-2 px-4 pb-4 pt-2 md:hidden">${x.insumos.map((l) => `<li class="rounded-xl border border-stone-200 p-3 text-sm dark:border-stone-800">
      <div class="flex items-start justify-between gap-3"><span class="font-medium">${esc(textoInsumo(l))}</span><span class="shrink-0 font-semibold tabular-nums">${brl(l.parte)}</span></div>
      <p class="mt-0.5 text-stone-600 dark:text-stone-400">${[dataCompleta(l.data), l.nota ? `Nota ${l.nota}` : '', nomeConta(l.titular_id)].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="mt-1 flex flex-wrap items-center gap-2 tabular-nums text-stone-600 dark:text-stone-400">${pct(l.pct_produtor)} de ${brl(l.total)} ${selo(l.situacao)}</p></li>`).join('')}
      <li class="px-1 text-sm font-semibold tabular-nums">Total: parte dele ${brl(t.insumosDele)}${t.aDevolver ? ` · falta devolver ${brl(t.aDevolver)}` : ''}</li></ul>
    <div class="pb-4 max-md:hidden"></div>`
    : `<p class="px-4 pb-4 pt-2 text-sm text-stone-600 dark:text-stone-400">Nenhum insumo de ${nome} no período.</p>`}
  </section>`;
}
