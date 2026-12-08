"""QA do número da carga (C-2026-0006): dá para trocar pelo lápis ao lado do código.
- carga nova: escolher o número, salvar com ele; a próxima continua depois do maior;
- número repetido no mesmo ano: avisa e não deixa; número inválido avisa;
- carga já salva: trocar o número e salvar; mudar a data no mesmo ano mantém o número escolhido;
- celular: o lápis cabe e abre a janela.
Uso: python numero_carga.py [pasta-de-saida] [endereço]   (padrão: build em http://localhost:8765/)"""
import asyncio, sys, os, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comum import preparar, pular_tour
from insumos import ir, adicionar, limpar_toasts
from playwright.async_api import async_playwright
SAIDA = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
U = sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:8765/'
CHROME = next((c for c in [r'C:\Program Files\Google\Chrome\Application\chrome.exe', '/usr/bin/google-chrome'] if os.path.exists(c)), None)
R = []
def ok(n, c, x=''): R.append(('PASS' if c else 'FALHA', n, x))


async def nova_carga(pg, data='2026-10-20'):
    await ir(pg, 'carga'); await pg.wait_for_timeout(1200)
    await pg.fill('#c-data', data); await pg.locator('#c-data').dispatch_event('change'); await pg.wait_for_timeout(300)
    await pg.click('[data-adicionar]'); await pg.wait_for_timeout(150)
    await pg.locator('[data-item] select').last.select_option(label='Fernando'); await pg.wait_for_timeout(150)
    await pg.locator('[data-item] [data-campo-item=tbs]').last.fill('10')
    await pg.fill('#c-peso-chegada', '2000'); await pg.locator('#c-peso-chegada').evaluate('e => e.blur()'); await pg.wait_for_timeout(200)


async def mudar_numero(pg, n):
    await pg.click('[data-editar-numero]'); await pg.wait_for_timeout(300)
    await pg.fill('dialog[open] #nc-numero', str(n))
    await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(400)


async def salvar(pg):
    await limpar_toasts(pg)
    await pg.click('form[data-form-carga] button[type=submit]'); await pg.wait_for_timeout(600)
    while await pg.locator('dialog[open] [data-resposta=sim]').count():
        await pg.click('dialog[open] [data-resposta=sim]'); await pg.wait_for_timeout(600)
    await pg.wait_for_timeout(600)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--lang=pt-BR']) if CHROME else await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1280, 'height': 900}, locale='pt-BR')
        pg = await ctx.new_page()
        erros = []
        pg.on('pageerror', lambda e: erros.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and erros.append(m.text))
        await preparar(pg, U, exemplo=False); await pular_tour(pg)
        await ir(pg, 'ajustes')
        await pg.click('[data-secao=modulos] summary'); await pg.check('[data-modulo-resina]'); await pg.wait_for_timeout(800)
        await ir(pg, 'resina-cadastros')
        await adicionar(pg, 'resina_produtores', {'nome': 'Fernando', 'arrendamento': 45})
        await adicionar(pg, 'resina_precos', {'inicio': '2026-01-01', 'valor_kg': '500'})

        # 1ª carga: número automático
        await nova_carga(pg)
        ok('número automático na carga nova', await pg.inner_text('[data-codigo]') == 'C-2026-0001')
        ok('lápis ao lado do código', await pg.locator('[data-editar-numero]').is_visible())
        await salvar(pg)
        ok('salvou a 1ª', 'C-2026-0001' in await pg.inner_text('#conteudo'))

        # 2ª carga: escolher o número 6
        await nova_carga(pg)
        ok('a próxima é a 2', await pg.inner_text('[data-codigo]') == 'C-2026-0002')
        await pg.click('[data-editar-numero]'); await pg.wait_for_timeout(300)
        ok('janela abre com o número atual', await pg.input_value('dialog[open] #nc-numero') == '2')
        dica = await pg.inner_text('dialog[open] #nc-dica')
        ok('dica mostra o próximo livre', 'próximo número livre é 2' in dica, dica)
        await pg.fill('dialog[open] #nc-numero', 'abc'); await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(300)
        ok('texto: avisa', 'inteiro de 1 a 9999' in await pg.inner_text('dialog[open]'))
        await pg.fill('dialog[open] #nc-numero', '0'); await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(300)
        ok('zero: avisa', 'inteiro de 1 a 9999' in await pg.inner_text('dialog[open]'))
        await pg.fill('dialog[open] #nc-numero', '1'); await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(400)
        ok('número de outra carga: avisa', 'já é da carga de' in await pg.inner_text('dialog[open]'))
        await pg.fill('dialog[open] #nc-numero', '6'); await pg.click('dialog[open] button[type=submit]'); await pg.wait_for_timeout(400)
        ok('janela fecha', await pg.locator('dialog[open]').count() == 0)
        ok('código vira C-2026-0006', await pg.inner_text('[data-codigo]') == 'C-2026-0006')
        ok('selo "Número escolhido"', await pg.inner_text('[data-selo-numero]') == 'Número escolhido')
        await pg.fill('#c-data', '2026-10-25'); await pg.locator('#c-data').dispatch_event('change'); await pg.wait_for_timeout(400)
        ok('mudar a data no mesmo ano mantém o 6', await pg.inner_text('[data-codigo]') == 'C-2026-0006')
        await pg.screenshot(path=os.path.join(SAIDA, 'numero-carga.png'))
        await salvar(pg)
        lista = await pg.inner_text('#conteudo')
        ok('salvou com o número 6', 'C-2026-0006' in lista, lista[:300])

        # 3ª carga: continua depois do maior
        await nova_carga(pg)
        ok('a próxima continua depois do maior (7)', await pg.inner_text('[data-codigo]') == 'C-2026-0007')
        await mudar_numero(pg, 6)
        ok('nova com número já usado: avisa', 'já é da carga de' in await pg.inner_text('dialog[open]'))
        await pg.click('dialog[open] [data-fechar]'); await pg.wait_for_timeout(300)
        ok('fechar sem mudar mantém o 7', await pg.inner_text('[data-codigo]') == 'C-2026-0007')
        await salvar(pg)

        # carga já salva: trocar o número da 1ª para 3
        await ir(pg, 'cargas'); await pg.wait_for_timeout(800)
        await pg.locator('#conteudo a[href^="#carga/"]', has_text='C-2026-0001').first.click(); await pg.wait_for_timeout(1500)
        ok('reabrir a 1ª', await pg.inner_text('[data-codigo]') == 'C-2026-0001')
        await mudar_numero(pg, 3)
        ok('código vira C-2026-0003', await pg.inner_text('[data-codigo]') == 'C-2026-0003')
        await salvar(pg)
        lista = await pg.inner_text('#conteudo')
        ok('lista: 0003, 0006 e 0007, sem 0001', all(c in lista for c in ['C-2026-0003', 'C-2026-0006', 'C-2026-0007']) and 'C-2026-0001' not in lista, lista[:400])

        # reabrir e salvar sem mexer: número continua
        await pg.locator('#conteudo a[href^="#carga/"]', has_text='C-2026-0006').first.click(); await pg.wait_for_timeout(1500)
        ok('reabrir a 6 mostra 6', await pg.inner_text('[data-codigo]') == 'C-2026-0006')
        await salvar(pg)
        ok('salvar sem mexer mantém o 6', 'C-2026-0006' in await pg.inner_text('#conteudo'))

        # celular
        await pg.set_viewport_size({'width': 375, 'height': 800})
        await nova_carga(pg)
        ok('celular: lápis visível', await pg.locator('[data-editar-numero]').is_visible())
        await pg.click('[data-editar-numero]'); await pg.wait_for_timeout(300)
        larg = await pg.evaluate('document.documentElement.scrollWidth')
        ok('celular: sem rolagem para o lado', larg <= 375, larg)
        await pg.screenshot(path=os.path.join(SAIDA, 'numero-carga-celular.png'))
        ok('sem erros no console', not erros, erros[:3])
        await b.close()
    for r in R: print(*r)
    print(f"{sum(r[0] == 'PASS' for r in R)} passaram, {sum(r[0] != 'PASS' for r in R)} falharam")

asyncio.run(main())
