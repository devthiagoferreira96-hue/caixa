"""QA do painel Financeiro (#financeiro): indicadores, gráficos que filtram, saldo igual ao do Início,
filtro de contas, prazos, tabela e celular. Usa os dados de exemplo.
Uso: python financeiro.py [pasta-de-saida]   (servidor do build em http://localhost:8765/)"""
import asyncio, sys, os, re, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comum import SENHA, guardar_codigo, pular_tour
from insumos import ir
from playwright.async_api import async_playwright
U = os.environ.get('URL', 'http://localhost:8765/')
SAIDA = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
CHROME = next((c for c in [r'C:\Program Files\Google\Chrome\Application\chrome.exe', '/usr/bin/google-chrome'] if os.path.exists(c)), None)
R = []
def ok(n, c, x=''): R.append(('PASS' if c else 'FALHA', n, x))
def valor(t):
    m = re.search(r'(-?)\s*R\$\s*(-?)([\d.]+,\d{2})', t)
    return None if not m else (-1 if (m.group(1) or m.group(2)) else 1) * float(m.group(3).replace('.', '').replace(',', '.'))

async def entrar(pg):
    await pg.goto(U)
    await pg.wait_for_selector('#usuario, #senha', timeout=10000)
    if await pg.locator('#usuario').count():
        await pg.fill('#usuario', 'Thiago'); await pg.fill('#senha', SENHA); await pg.fill('#confirmar', SENHA)
        await pg.check('[name=exemplo]')
    else:
        await pg.fill('#senha', SENHA)
    await pg.click('button[type=submit]')
    await guardar_codigo(pg)
    await pg.wait_for_selector('#titulo-pagina', timeout=10000)
    await pg.wait_for_timeout(700)
    await pular_tour(pg)

async def kpi(pg, nome):
    return await pg.locator('.kpi', has=pg.locator('.kpi-rotulo', has_text=re.compile('^' + re.escape(nome) + '$'))).first.inner_text()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME) if CHROME else await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page()
        erros = []
        pg.on('pageerror', lambda e: erros.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and erros.append(m.text))
        await entrar(pg)

        # saldo do Início, para comparar
        await ir(pg, 'inicio')
        inicio_txt = await pg.inner_text('#conteudo')
        m = re.search(r'Saldo total[\s\S]{0,80}?(-?\s*R\$\s*-?[\d.]+,\d{2})', inicio_txt)
        saldo_inicio = valor(m.group(1)) if m else None

        ok('menu tem Financeiro', await pg.locator('[data-nav="financeiro"]').count() > 0)
        await pg.click('aside [data-nav="financeiro"]'); await pg.wait_for_timeout(1500)
        ok('título Financeiro', (await pg.inner_text('#titulo-pagina')).strip() == 'Financeiro')
        ok('8 indicadores', await pg.locator('#conteudo .kpi').count() >= 8, str(await pg.locator('#conteudo .kpi').count()))
        graficos = await pg.eval_on_selector_all('[data-grafico]', 'els => els.map(e => [e.dataset.grafico, !!e.querySelector("svg")])')
        ok('gráficos desenhados', all(s for _, s in graficos) and len(graficos) >= 7, str(graficos))
        await pg.screenshot(path=os.path.join(SAIDA, 'financeiro-computador.png'), full_page=True)

        # saldo bate com o Início (este mês: o fim real é hoje)
        await pg.click('[data-preset="mes"]'); await pg.wait_for_timeout(900)
        s = valor(await kpi(pg, 'Saldo nas contas'))
        ok('saldo igual ao do Início', saldo_inicio is not None and s is not None and abs(s - saldo_inicio) < 0.01, f'{s} x {saldo_inicio}')
        if await pg.locator('[data-arrendamento]').count():  # só com o módulo Resina ligado
            ok('arrendamento da Resina preenchido', '…' not in await pg.inner_text('[data-arrendamento]'), await pg.inner_text('[data-arrendamento]'))
        await pg.click('[data-preset="12m"]'); await pg.wait_for_timeout(900)

        # indicador vira métrica dos gráficos
        await pg.click('[data-metrica="a_pagar"]'); await pg.wait_for_timeout(700)
        ok('A pagar escolhido', await pg.get_attribute('[data-metrica="a_pagar"]', 'aria-pressed') == 'true')
        ok('título da quebra acompanha', 'A pagar por' in await pg.inner_text('#t-quebra'))
        await pg.click('[data-metrica="a_pagar"]'); await pg.wait_for_timeout(700)
        ok('tocar de novo volta para Pago', await pg.get_attribute('[data-metrica="pago"]', 'aria-pressed') == 'true')

        # filtro de contas muda o saldo
        antes = valor(await kpi(pg, 'Saldo nas contas'))
        await pg.click('[data-abrir-filtro="conta_id"]'); await pg.wait_for_timeout(300)
        nome_conta = (await pg.locator('dialog[open] fieldset label span').first.inner_text()).strip()
        await pg.locator('dialog[open] fieldset input').first.check()
        await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(900)
        ok('chip do filtro de conta', await pg.locator('[data-tirar="conta_id"]').count() == 1)
        depois = valor(await kpi(pg, 'Saldo nas contas'))
        ok('saldo muda com a conta', antes != depois, f'{antes} -> {depois} ({nome_conta})')
        await pg.click('[data-limpar]'); await pg.wait_for_timeout(900)
        ok('limpar filtros', await pg.locator('[data-tirar]').count() == 0 and valor(await kpi(pg, 'Saldo nas contas')) == antes)

        # quebra: clicar numa barra filtra
        await pg.click('[data-quebra="area"]'); await pg.wait_for_timeout(700)
        q = pg.locator('[data-grafico="quebra"]')
        await q.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
        bb = await q.bounding_box()
        for y in (0.12, 0.2, 0.25, 0.3, 0.4):  # a 1ª barra (a maior): a altura depende de quantas áreas há
            await pg.mouse.click(bb['x'] + bb['width'] * 0.35, bb['y'] + bb['height'] * y); await pg.wait_for_timeout(800)
            if await pg.locator('[data-tirar="area"]').count(): break
        ok('clicar na barra filtra a área', await pg.locator('[data-tirar="area"]').count() == 1)
        if await pg.locator('[data-limpar]').count(): await pg.click('[data-limpar]'); await pg.wait_for_timeout(900)

        # fluxo: tocar num mês abre só ele, Voltar desfaz
        g = pg.locator('[data-grafico="fluxo"]')
        await g.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
        bb = await g.bounding_box()
        await pg.mouse.click(bb['x'] + bb['width'] * 0.5, bb['y'] + bb['height'] * 0.6); await pg.wait_for_timeout(1000)
        ok('mês aberto pelo fluxo', await pg.locator('[data-voltar]').count() == 1 and await pg.get_attribute('[data-preset="personalizado"]', 'aria-pressed') == 'true')
        if await pg.locator('[data-voltar]').count(): await pg.click('[data-voltar]'); await pg.wait_for_timeout(900)
        ok('Voltar desfaz', await pg.get_attribute('[data-preset="12m"]', 'aria-pressed') == 'true')

        # prazo: tocar abre a lista
        g = pg.locator('[data-grafico="prazo"]')
        await g.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
        bb = await g.bounding_box()
        await pg.mouse.click(bb['x'] + bb['width'] * 0.24, bb['y'] + bb['height'] * 0.7); await pg.wait_for_timeout(600)
        ok('janela do prazo', await pg.locator('dialog[open]').count() == 1 and 'em aberto' in await pg.inner_text('dialog[open] h2'))
        await pg.screenshot(path=os.path.join(SAIDA, 'financeiro-prazo.png'))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)

        # tabela por conta e planilha
        await pg.select_option('[data-linhas]', 'conta_id'); await pg.wait_for_timeout(900)
        ok('tabela por conta', 'Conta' in await pg.inner_text('#t-matriz ~ div thead, section:has(#t-matriz) thead'))
        async with pg.expect_download() as d:
            await pg.click('[data-csv]')
        ok('baixa a planilha', (await d.value).suggested_filename.startswith('financeiro-conta'))
        await pg.select_option('[data-linhas]', 'mes'); await pg.wait_for_timeout(700)

        # filtro Caixa ou Resina
        # (só aparece quando a Resina já lançou algo no Caixa: filtro com um valor só fica escondido)
        if await pg.locator('[data-abrir-filtro="sistema"]').count():
            await pg.click('[data-abrir-filtro="sistema"]'); await pg.wait_for_timeout(300)
            await pg.locator('dialog[open] label', has_text='Resina').locator('input').check()
            await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(900)
            rec = valor(await kpi(pg, 'Recebido'))
            ok('só Resina: recebido > 0', rec is not None and rec > 0, str(rec))
            await pg.click('[data-limpar]'); await pg.wait_for_timeout(700)
        elif await pg.locator('#t-resina').count():
            ok('sem Resina no Caixa: aviso no quadro da Resina', 'Nada da Resina no Caixa' in await pg.inner_text('section:has(#t-resina)'))

        # fórmulas
        await pg.click('[data-formulas]'); await pg.wait_for_timeout(300)
        ok('fórmulas DAX', 'CALCULATE' in await pg.inner_text('dialog[open]'))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)

        # escuro
        await pg.evaluate("document.documentElement.classList.add('dark')"); await ir(pg, 'financeiro'); await pg.wait_for_timeout(1200)
        await pg.screenshot(path=os.path.join(SAIDA, 'financeiro-escuro.png'), full_page=True)
        await pg.evaluate("document.documentElement.classList.remove('dark')")

        # celular
        await pg.set_viewport_size({'width': 390, 'height': 844}); await ir(pg, 'financeiro'); await pg.wait_for_timeout(1500)
        larg = await pg.evaluate('[document.documentElement.scrollWidth, innerWidth]')
        ok('celular sem rolagem para o lado', larg[0] <= larg[1], str(larg))
        await pg.screenshot(path=os.path.join(SAIDA, 'financeiro-celular.png'), full_page=True)
        await ir(pg, 'inicio')
        ok('celular: link no Início', await pg.locator('a[href="#financeiro"]').count() > 0)

        # as outras duas telas de painel abrem sem erro
        await pg.set_viewport_size({'width': 1280, 'height': 900})
        await ir(pg, 'analise'); await pg.wait_for_timeout(1500)
        ok('Análise abre com gráficos', await pg.locator('[data-grafico] svg').count() >= 4)
        await ir(pg, 'painel'); await pg.wait_for_timeout(1500)
        ok('Painel da Resina abre', (await pg.inner_text('#titulo-pagina')).strip() == 'Painel')
        ok('sem erros no console', not erros, '; '.join(erros[:3]))
        await b.close()
    for r in R: print(*r)
    f = sum(1 for r in R if r[0] != 'PASS')
    print(f'{len(R) - f} passaram, {f} falharam')

asyncio.run(main())
