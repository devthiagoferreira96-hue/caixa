"""QA do período (De/Até) na conta corrente: abre com o mês inteiro; "De" e "Até" + Filtrar mostram só aqueles dias
(pode pegar mais de um mês), com o saldo anterior do dia antes do "De". Excel e PDF saem com o período.
Uso: python conta_corrente_periodo.py [pasta-de-saida] [endereço]   (padrão: build em http://localhost:8765/)"""
import asyncio, sys, os, re, zipfile, tempfile, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comum import preparar, pular_tour
from playwright.async_api import async_playwright
SAIDA = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
U = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:8765/'
CHROME = next((c for c in [r'C:\Program Files\Google\Chrome\Application\chrome.exe', '/usr/bin/google-chrome'] if os.path.exists(c)), None)
R = []
def ok(n, c, x=''): R.append(('PASS' if c else 'FALHA', n, x))

async def ir(pg, r):
    await pg.evaluate("location.hash='#inicio'"); await pg.wait_for_timeout(200)
    await pg.evaluate(f"location.hash='#{r}'"); await pg.wait_for_timeout(700)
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

async def filtrar(pg, de, ate):
    await pg.fill('#cc-de', de); await pg.fill('#cc-ate', ate)
    await pg.click('[data-filtrar-periodo]'); await pg.wait_for_timeout(700)

async def main():
    hoje = datetime.date.today()
    ini = hoje.replace(day=1)
    fim = (ini.replace(day=28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1)
    # três cargas em meses passados: A (mês -2, dia 20), B (mês -1, dia 5), C (mês -1, dia 20)
    m1 = (ini - datetime.timedelta(days=1)).replace(day=1)
    m2 = (m1 - datetime.timedelta(days=1)).replace(day=1)
    dA, dB, dC = m2.replace(day=20), m1.replace(day=5), m1.replace(day=20)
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
        # A: João 1200kg×5×40% = 2400; Pedro 800kg×5×50% = 2000 · B e C: João 1000×5×40% = 2000 cada
        ok('carga A salva', 'registrada' in await nova_carga(pg, dA.isoformat(), 'A1', 2000, [('João', 6, 40), ('Pedro', 4, 50)]))
        ok('carga B salva', 'registrada' in await nova_carga(pg, dB.isoformat(), 'B2', 1000, [('João', 5, 40)]))
        ok('carga C salva', 'registrada' in await nova_carga(pg, dC.isoformat(), 'C3', 1000, [('João', 5, 40)]))

        await ir(pg, 'conta-corrente')
        # registrar a carga leva o topo para o mês dela: volta para o mês atual
        if await pg.locator('button[data-mes="0"]').count():
            await pg.click('button[data-mes="0"]'); await pg.wait_for_timeout(700)
        ok('abre com o mês inteiro em De e Até', await pg.input_value('#cc-de') == ini.isoformat() and await pg.input_value('#cc-ate') == fim.isoformat(),
           (await pg.input_value('#cc-de'), await pg.input_value('#cc-ate')))
        ok('mês inteiro: sem botão "Mês inteiro" nem aviso', await pg.locator('[data-mes-inteiro]').count() == 0 and await pg.locator('[data-periodo-aviso]').count() == 0)
        txt = await pg.inner_text('#conteudo')
        ok('mês atual: saldo anterior = 8.400 (tudo antes)', 'R$ 8.400,00' in txt, txt[:500])

        # digitar não filtra sozinho
        await pg.fill('#cc-de', dA.isoformat()); await pg.wait_for_timeout(400)
        ok('digitar não filtra sozinho', await pg.locator('[data-periodo-aviso]').count() == 0)

        # período que pega dois meses: do dia 25 do mês A até o dia 10 do mês B → só a carga B
        de, ate = m2.replace(day=25), m1.replace(day=10)
        await filtrar(pg, de.isoformat(), ate.isoformat())
        txt = await pg.inner_text('#conteudo')
        ok('período: aviso com as datas', await pg.locator('[data-periodo-aviso]').count() == 1 and ate.strftime('%d/%m/%Y') in await pg.inner_text('[data-periodo-aviso]'))
        ok('período: botão "Mês inteiro"', await pg.locator('[data-mes-inteiro]').count() == 1)
        ok('período: campos mantêm as datas', await pg.input_value('#cc-de') == de.isoformat() and await pg.input_value('#cc-ate') == ate.isoformat())
        linhas = await pg.locator('[aria-labelledby=t-extrato] table tbody tr').all_inner_texts()
        ok('período: saldo anterior + só a carga B', len(linhas) == 2 and 'B2' in linhas[1], linhas)
        ok('período: saldo anterior com a data do "De"', de.strftime('%d/%m/%Y') in linhas[0], linhas[:1])
        ok('período: saldo anterior −4.400, débito 2.000, saldo final 6.400',
           all(s in txt for s in ['R$ 4.400,00', 'R$ 2.000,00', 'R$ 6.400,00']), txt[:700])
        ok('período: textos "do período"', all(s in txt for s in ['Débitos do período', 'Créditos do período', 'Saldo no fim do período', 'Total do período']), txt[:700])
        ok('período: título com as datas', f"Movimento de {de.strftime('%d/%m/%Y')} a {ate.strftime('%d/%m/%Y')}" in txt)

        # Excel com o período
        async with pg.expect_download() as d: await pg.click('[data-exportar]')
        dl = await d.value
        nome = dl.suggested_filename
        arq = os.path.join(SAIDA, 'conta-periodo.xlsx'); await dl.save_as(arq)
        ok('Excel: nome do arquivo com o período', f'{de.isoformat()}-a-{ate.isoformat()}' in nome, nome)
        z = zipfile.ZipFile(arq); sh = z.read('xl/worksheets/sheet1.xml').decode()
        tudo = sh + (z.read('xl/sharedStrings.xml').decode() if 'xl/sharedStrings.xml' in z.namelist() else '')
        ok('Excel: saldo anterior −4400 e débito −2000', '<v>-4400</v>' in sh and '<v>-2000</v>' in sh)
        ok('Excel: título com o período', f"{de.strftime('%d/%m/%Y')} a {ate.strftime('%d/%m/%Y')}" in tudo)
        ok('Excel: só uma linha de movimento', len(re.findall(r'<f>L\d+\+J\d+\+K\d+</f>', sh)) == 1, re.findall(r'<f>[^<]*</f>', sh))

        # PDF com o período
        async with pg.expect_download() as d: await pg.click('[data-exportar-pdf]')
        dl = await d.value
        ok('PDF: nome do arquivo com o período', f'{de.isoformat()}-a-{ate.isoformat()}' in dl.suggested_filename, dl.suggested_filename)
        await dl.save_as(os.path.join(SAIDA, 'conta-periodo.pdf'))

        # produtor junto com o período
        await pg.select_option('[data-produtor]', label='Pedro'); await pg.wait_for_timeout(600)
        ok('produtor + período: Pedro não tem nada no período', await pg.locator('[aria-labelledby=t-extrato] table').count() == 0 and await pg.input_value('#cc-de') == de.isoformat())
        await pg.select_option('[data-produtor]', value=''); await pg.wait_for_timeout(600)

        # data inválida
        await pg.fill('#cc-ate', ''); await pg.click('[data-filtrar-periodo]'); await pg.wait_for_timeout(300)
        ok('data vazia: avisa e não filtra', await pg.locator('[data-periodo-erro]').is_visible() and await pg.input_value('#cc-de') == de.isoformat())

        # Enter também filtra; datas trocadas são acertadas
        await pg.fill('#cc-de', m1.replace(day=30 if m1.month != 2 else 28).isoformat()); await pg.fill('#cc-ate', dB.isoformat())
        await pg.press('#cc-ate', 'Enter'); await pg.wait_for_timeout(700)
        linhas = await pg.locator('[aria-labelledby=t-extrato] table tbody tr').all_inner_texts()
        ok('Enter filtra e datas trocadas viram De ≤ Até', await pg.input_value('#cc-de') == dB.isoformat() and len(linhas) == 3, linhas)

        # Mês inteiro volta ao normal
        await pg.click('[data-mes-inteiro]'); await pg.wait_for_timeout(700)
        ok('"Mês inteiro" volta para o mês do topo', await pg.input_value('#cc-de') == ini.isoformat() and await pg.locator('[data-periodo-aviso]').count() == 0)

        # trocar o mês no topo também volta ao normal
        await filtrar(pg, de.isoformat(), ate.isoformat())
        await pg.click('[data-mes="-1"]'); await pg.wait_for_timeout(800)
        ok('trocar o mês no topo volta para o mês inteiro', await pg.input_value('#cc-de') == m1.isoformat() and await pg.locator('[data-periodo-aviso]').count() == 0,
           await pg.input_value('#cc-de'))
        txt = await pg.inner_text('#conteudo')
        ok('mês anterior inteiro: B e C, total do mês', 'B2' in txt and 'C3' in txt and 'Total do mês' in txt)

        # celular
        await filtrar(pg, de.isoformat(), ate.isoformat())
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(400)
        largura = await pg.evaluate('document.documentElement.scrollWidth')
        ok('celular: sem rolagem lateral', largura <= 390, largura)
        await pg.screenshot(path=os.path.join(SAIDA, 'periodo-celular.png'), full_page=True)
        await pg.set_viewport_size({'width': 1280, 'height': 900}); await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SAIDA, 'periodo-computador.png'), full_page=True)

        ok('sem erros no console', not erros, erros[:5])
        await b.close()
    for r in R: print(r[0], r[1], '' if r[0] == 'PASS' else r[2])
    print(f"{sum(r[0] == 'PASS' for r in R)} passaram, {sum(r[0] != 'PASS' for r in R)} falharam")

asyncio.run(main())
