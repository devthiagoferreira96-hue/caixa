"""QA do Extrato do produtor: o lado do produtor (parte dele nas cargas como histórico e insumos só como informação),
botão na Conta corrente levando o produtor e o período, situação do insumo acompanhando o Extrato do Caixa, PDF, Excel e celular.
Uso: python extrato_produtor.py [pasta-de-saida] [endereço]   (padrão: build em http://localhost:8765/)"""
import asyncio, sys, os, tempfile, datetime, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comum import preparar, pular_tour
from insumos import lancar, adicionar as adicionar_ins
import re
from playwright.async_api import async_playwright
SAIDA = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
U = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:8765/'
CHROME = next((c for c in [r'C:\Program Files\Google\Chrome\Application\chrome.exe', '/usr/bin/google-chrome'] if os.path.exists(c)), None)
R = []
def ok(n, c, x=''): R.append(('PASS' if c else 'FALHA', n, x))
txt = lambda s: s.replace('\xa0', ' ')

async def ir(pg, r):
    await pg.evaluate("location.hash='#inicio'"); await pg.wait_for_timeout(200)
    await pg.evaluate(f"location.hash='#{r}'"); await pg.wait_for_timeout(700)
async def ultimo_toast(pg):
    t = await pg.locator('#toasts > *').all_inner_texts()
    return t[-1] if t else ''

async def ultimo_toast(pg):
    t = await pg.locator('#toasts > *').all_inner_texts()
    return t[-1] if t else ''

async def adicionar(pg, secao, campos):
    await pg.evaluate("document.getElementById('toasts').innerHTML=''")
    d = pg.locator(f'[data-secao={secao}]')
    if not await d.evaluate('e=>e.open'): await d.locator('summary').click()
    f = d.locator('form[data-id=""]')
    for nome, valor in campos.items():
        await f.locator(f'[name={nome}]').fill(str(valor))
    await f.locator('button[type=submit]').click(); await pg.wait_for_timeout(500)

async def nova_carga(pg, data, nota, peso, linhas):
    await ir(pg, 'carga'); await pg.wait_for_timeout(1500)
    await pg.fill('#c-data', data); await pg.locator('#c-data').dispatch_event('change'); await pg.wait_for_timeout(300)
    await pg.fill('#c-nota', nota); await pg.fill('#c-destino', 'Usina')
    await pg.fill('#c-peso-chegada', str(peso))
    for nome, tbs, arr in linhas:
        await pg.click('[data-adicionar]'); await pg.wait_for_timeout(150)
        li = pg.locator('[data-item]').last
        await li.locator('select').select_option(label=nome); await pg.wait_for_timeout(150)
        li = pg.locator('[data-item]').last
        await li.locator('[data-campo-item=tbs]').fill(str(tbs))
        await li.locator('[data-campo-item=arrendamento]').fill(str(arr))
    await pg.evaluate("document.getElementById('toasts').innerHTML=''")
    await pg.click('button[type=submit]'); await pg.wait_for_timeout(900)
    return await ultimo_toast(pg)

def textos_do_pdf(dados):
    """Os textos desenhados no PDF (o conteúdo não é comprimido: cada texto é "(...) Tj", com acentos em \\ooo)"""
    s = dados.decode('latin-1')
    out = []
    for m in re.finditer(r'\(((?:\\.|[^\\)])*)\) Tj', s):
        t = re.sub(r'\\([0-7]{3})', lambda x: chr(int(x.group(1), 8)), m.group(1))
        out.append(re.sub(r'\\(.)', r'\1', t).encode('latin-1').decode('cp1252'))
    return out

async def baixar(pg, botao, nome):
    async with pg.expect_download() as d:
        await pg.click(botao)
    dl = await d.value
    caminho = os.path.join(SAIDA, nome)
    await dl.save_as(caminho)
    return caminho, dl.suggested_filename

async def main():
    hoje = datetime.date.today()
    ini = hoje.replace(day=1)
    m1 = (ini - datetime.timedelta(days=1)).replace(day=1)
    dA, dB, dI = m1.replace(day=5), m1.replace(day=20), m1.replace(day=10)
    fim = (ini - datetime.timedelta(days=1))
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME) if CHROME else await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        erros = []
        pg.on('pageerror', lambda e: erros.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and erros.append(m.text))
        await preparar(pg, U, exemplo=False); await pular_tour(pg)
        await ir(pg, 'ajustes')
        await pg.click('[data-secao=modulos] summary'); await pg.check('[data-modulo-resina]'); await pg.wait_for_timeout(800)
        await ir(pg, 'resina-cadastros')
        for n, a in [('João', 40), ('Pedro', 50)]:
            await adicionar(pg, 'resina_produtores', {'nome': n, 'arrendamento': a})
        await adicionar(pg, 'resina_precos', {'inicio': '2020-01-01', 'valor_kg': '500'})
        await adicionar(pg, 'resina_titulares', {'nome': 'Empresa', 'documento': '12.345.678/0001-90'})
        await adicionar_ins(pg, 'resina_produtos', {'nome': 'Pasta estimulante', 'unidade': 'kg', 'valor_unitario': '5000'})
        # A: João 1200 kg × 5 = 6.000 (60% dele = 3.600); Pedro 800 kg = 4.000 (50% = 2.000). B: João 1000 kg = 5.000 (3.000)
        ok('carga A salva', 'registrada' in await nova_carga(pg, dA.isoformat(), 'A1', 2000, [('João', 6, 40), ('Pedro', 4, 50)]))
        ok('carga B salva', 'registrada' in await nova_carga(pg, dB.isoformat(), 'B2', 1000, [('João', 5, 40)]))
        total, t = await lancar(pg, 'João', dI.isoformat(), [('Pasta estimulante', 20, None)])
        ok('insumo de R$ 1.000 do João (50% dele)', total == 'R$ 1.000,00', (total, t))

        # menu e tela vazia
        ok('menu tem "Extrato do produtor"', await pg.locator('[data-nav="extrato-produtor"]').count() >= 1)
        await ir(pg, 'conta-corrente')
        await pg.fill('#cc-de', dA.isoformat()); await pg.fill('#cc-ate', fim.isoformat())
        await pg.click('[data-filtrar-periodo]'); await pg.wait_for_timeout(600)
        await pg.select_option('[data-produtor]', label='João'); await pg.wait_for_timeout(600)
        conta_antes = await pg.inner_text('#conteudo')
        await pg.click('[data-extrato-produtor]'); await pg.wait_for_timeout(900)
        ok('botão da Conta corrente abre o Extrato do produtor', 'extrato-produtor' in pg.url and txt(await pg.inner_text('#titulo-pagina')) == 'Extrato do produtor')
        ok('vem com o mesmo produtor', await pg.locator('#ep-produtor option:checked').inner_text() == 'João')
        ok('vem com o mesmo período', [await pg.input_value('#ep-de'), await pg.input_value('#ep-ate')] == [dA.isoformat(), fim.isoformat()])

        res = txt(await pg.inner_text('[data-resumo-produtor]'))
        ok('resumo: 2 cargas, total 11.000, parte dele 6.600, insumos 500', all(s in res for s in ['2', 'R$ 11.000,00', 'R$ 6.600,00', 'R$ 500,00']), res)
        sec = pg.locator('[data-cargas-produtor]')
        cs = [txt(x) for x in await sec.locator('table tbody tr').all_inner_texts()]
        ok('uma linha por carga dele, com % dele e parte', len(cs) == 2 and '60%' in cs[0] and '3.600,00' in cs[0] and '3.000,00' in cs[1] and 'Empresa' in cs[0], cs)
        ok('Pedro não aparece nas cargas', 'Pedro' not in await sec.inner_text())
        rod = txt(await sec.locator('tfoot').inner_text())
        ok('total das cargas: 11.000 e 6.600', all(s in rod for s in ['11.000,00', '6.600,00']), rod)
        ok('explica que é pago direto na nota', 'paga direto a ele' in await sec.inner_text())
        ins = pg.locator('[data-insumos-produtor]')
        li = [txt(x) for x in await ins.locator('table tbody tr').all_inner_texts()]
        ok('insumo: total 1.000, 50%, parte 500', len(li) == 1 and all(s in li[0] for s in ['1.000,00', '50%', '500,00']), li)
        situ1 = li[0] if li else ''
        ok('insumo ainda não devolvido', 'Falta devolver' in situ1 or 'Não lançado no Caixa' in situ1, situ1)

        # devolver no Caixa (marcar o "a receber" como recebido) muda a situação
        if 'Falta devolver' in situ1:
            await ir(pg, 'extrato'); await pg.wait_for_timeout(500)
            item = pg.locator('#conteudo li', has_text='A receber · insumos').filter(has_text='João')
            await item.locator('[data-pagar]').first.click(); await pg.wait_for_timeout(800)
            await ir(pg, 'extrato-produtor')
            li = [txt(x) for x in await pg.locator('[data-insumos-produtor] table tbody tr').all_inner_texts()]
            ok('recebido no Caixa vira "Devolvido em"', li and 'Devolvido em' in li[0], li)
            ok('resumo: nada pendente', 'Nada pendente' in await pg.inner_text('[data-resumo-produtor]'))

        # não mexe na Conta corrente
        await ir(pg, 'conta-corrente')
        depois = await pg.inner_text('#conteudo')
        ok('Conta corrente continua com a parte da proprietária', '2.400,00' in depois and 'Cargas de João' in depois)
        await ir(pg, 'extrato-produtor')

        # PDF
        caminho, nome = await baixar(pg, '[data-exportar-pdf]', 'extrato-joao.pdf')
        tx = textos_do_pdf(open(caminho, 'rb').read())
        ok('PDF: nome do arquivo com o produtor', nome.startswith('extrato-João'), nome)
        ok('PDF: título e produtor', 'Extrato do produtor' in tx and 'João' in tx)
        ok('PDF: cargas com a parte dele', any(t.startswith('Cargas de João') for t in tx) and '3.600,00' in tx and '6.600,00' in tx, tx[:60])
        ok('PDF: insumos com a parte dele', any(t.startswith('Insumos de João') for t in tx) and '500,00' in tx)
        ok('PDF: sem o Pedro', 'Pedro' not in ' '.join(tx))
        # Excel
        caminho, nome = await baixar(pg, '[data-exportar]', 'extrato-joao.xlsx')
        with zipfile.ZipFile(caminho) as z:
            nomes = z.namelist(); xml = ' '.join(z.read(n).decode('utf-8') for n in nomes if n.endswith('.xml'))
        ok('Excel: abas Cargas e Insumos', 'Cargas' in xml and 'Insumos' in xml and nome.endswith('.xlsx'), nome)
        ok('Excel: parte dele (3600) e insumo (500)', '3600' in xml and '>500<' in xml)

        # trocar produtor e período
        await pg.select_option('[data-produtor]', label='Pedro'); await pg.wait_for_timeout(600)
        ok('Pedro: só a carga A, parte 2.000, sem insumo', '2.000,00' in txt(await pg.inner_text('[data-cargas-produtor]')) and 'Nenhum insumo de Pedro' in await pg.inner_text('[data-insumos-produtor]'))
        await pg.fill('#ep-de', dB.isoformat()); await pg.fill('#ep-ate', dB.isoformat()); await pg.click('[data-filtrar-periodo]'); await pg.wait_for_timeout(600)
        ok('período sem carga do Pedro: avisa', 'Nenhuma carga de Pedro' in await pg.inner_text('[data-cargas-produtor]'))
        await pg.click('[data-mes-inteiro]'); await pg.wait_for_timeout(600)
        ok('"Mês inteiro" volta ao mês do topo', not await pg.locator('[data-mes-inteiro]').count() and (await pg.input_value('#ep-de')).endswith('-01'))

        # celular
        await pg.set_viewport_size({'width': 390, 'height': 844})
        await pg.select_option('[data-produtor]', label='João'); await pg.wait_for_timeout(300)
        await pg.fill('#ep-de', dA.isoformat()); await pg.fill('#ep-ate', fim.isoformat()); await pg.click('[data-filtrar-periodo]'); await pg.wait_for_timeout(700)
        larg = await pg.evaluate('document.documentElement.scrollWidth')
        ok('celular: sem rolagem para o lado', larg <= 390, larg)
        ok('celular: cartões das cargas', await pg.locator('[data-cargas-produtor] ul li').count() == 3)
        await pg.screenshot(path=os.path.join(SAIDA, 'extrato-produtor-celular.png'), full_page=True)
        await pg.set_viewport_size({'width': 1280, 'height': 900}); await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SAIDA, 'extrato-produtor.png'), full_page=True)
        ok('sem erros no console', not erros, erros[:3])
        await b.close()
    for r in R:
        if r[0] != 'PASS': print(r)
    print(f"{sum(r[0] == 'PASS' for r in R)} passaram, {sum(r[0] != 'PASS' for r in R)} falharam")

if __name__ == '__main__':
    asyncio.run(main())
