"""QA das cargas do período na conta corrente: "Cargas por produtor" (total da resina, arrendamento, parte do produtor
e a % de cada um sobre o total da conta) e, com um produtor escolhido, as cargas dele, sempre respeitando o período De/Até.
Uso: python conta_corrente_cargas.py [pasta-de-saida] [endereço]   (padrão: build em http://localhost:8765/)"""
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

def textos_do_pdf(dados):
    """Os textos desenhados no PDF (o conteúdo não é comprimido: cada texto é "(...) Tj", com acentos em \\ooo)"""
    s = dados.decode('latin-1')
    out = []
    for m in re.finditer(r'\(((?:\\.|[^\\)])*)\) Tj', s):
        t = re.sub(r'\\([0-7]{3})', lambda x: chr(int(x.group(1), 8)), m.group(1))
        out.append(re.sub(r'\\(.)', r'\1', t).encode('latin-1').decode('cp1252'))
    return out

async def baixar_pdf(pg, nome):
    async with pg.expect_download() as d:
        await pg.click('[data-exportar-pdf]')
    dl = await d.value
    caminho = os.path.join(SAIDA, nome)
    await dl.save_as(caminho)
    return textos_do_pdf(open(caminho, 'rb').read())

async def main():
    hoje = datetime.date.today()
    ini = hoje.replace(day=1)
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
        # A: João 1200 kg × 5 = 6.000 (arr. 2.400, parte 3.600); Pedro 800 kg × 5 = 4.000 (arr. 2.000, parte 2.000)
        # B e C: João 1000 kg × 5 = 5.000 (arr. 2.000, parte 3.000) cada
        ok('carga A salva', 'registrada' in await nova_carga(pg, dA.isoformat(), 'A1', 2000, [('João', 6, 40), ('Pedro', 4, 50)]))
        ok('carga B salva', 'registrada' in await nova_carga(pg, dB.isoformat(), 'B2', 1000, [('João', 5, 40)]))
        ok('carga C salva', 'registrada' in await nova_carga(pg, dC.isoformat(), 'C3', 1000, [('João', 5, 40)]))
        await ir(pg, 'conta-corrente')

        # período com as 3 cargas: João 16.000 (80%), Pedro 4.000 (20%)
        await filtrar(pg, dA.isoformat(), dC.isoformat())
        sec = pg.locator('[data-cargas-periodo]')
        ok('quadro "Cargas por produtor" aparece', await sec.count() == 1 and 'Cargas por produtor' in await sec.inner_text())
        linhas = await sec.locator('table tbody tr').all_inner_texts()
        ok('uma linha por produtor, maior primeiro', len(linhas) == 2 and 'João' in linhas[0] and 'Pedro' in linhas[1], linhas)
        ok('João: 3 cargas, total 16.000, arr. 6.400, parte 9.600, 80%', all(s in linhas[0] for s in ['16.000,00', '6.400,00', '9.600,00', '80%']), linhas[:1])
        ok('Pedro: total 4.000, arr. 2.000, parte 2.000, 20%', all(s in linhas[1] for s in ['4.000,00', '2.000,00', '20%']), linhas[1:])
        rod = await sec.locator('tfoot').inner_text()
        ok('total: 3 cargas, 20.000, 8.400, 11.600, 100%', all(s in rod for s in ['20.000,00', '8.400,00', '11.600,00', '100%']), rod)
        mov = await pg.locator('[aria-labelledby=t-extrato] table tbody tr').count()
        ok('movimento continua igual (saldo anterior + 4 linhas)', mov == 5, mov)

        # PDF com todos os produtores: "Cargas por produtor" com total e %
        tx = await baixar_pdf(pg, 'cargas-todos.pdf')
        ok('PDF: título "Cargas por produtor"', any(t.startswith('Cargas por produtor') for t in tx), tx[:30])
        i = tx.index('João') if 'João' in tx else -1
        ok('PDF: linha do João com total, arrendamento, parte e 80%', i >= 0 and tx[i:i + 8] == ['João', '3', '16', '3.200', '16.000,00', '6.400,00', '9.600,00', '80%'], tx[i:i + 8])
        ok('PDF: linha do Pedro com 20%', '20%' in tx and 'Pedro' in tx)
        ok('PDF: total 20.000 e 100%', '20.000,00' in tx and '100%' in tx)
        ok('PDF: movimento continua lá', any(t.startswith('Movimento de') for t in tx))

        # tocar no nome do produtor escolhe ele
        await sec.locator('[data-ver-produtor]').first.click(); await pg.wait_for_timeout(700)
        ok('tocar no nome escolhe o produtor', await pg.locator('#cc-produtor option:checked').inner_text() == 'João')
        sec = pg.locator('[data-cargas-periodo]')
        txt = await sec.inner_text()
        ok('título "Cargas de João"', 'Cargas de João' in txt)
        ok('quadros: total, arrendamento e parte dele', all(s in txt for s in ['R$ 16.000,00', 'R$ 6.400,00', 'R$ 9.600,00']), txt[:400])
        ok('% dele sobre o total da conta', '80%' in await pg.inner_text('[data-pct-produtor]') and 'R$ 20.000,00' in await pg.inner_text('[data-pct-produtor]'))
        cs = await sec.locator('table tbody tr').all_inner_texts()
        ok('uma linha por carga dele, com % arr. e parte', len(cs) == 3 and '40%' in cs[0] and '3.600,00' in cs[0] and '3.000,00' in cs[1], cs)
        ok('período continua escolhido', await pg.input_value('#cc-de') == dA.isoformat())
        tx = await baixar_pdf(pg, 'cargas-joao.pdf')
        ok('PDF do João: "Cargas de João"', any(t.startswith('Cargas de João') for t in tx))
        ok('PDF do João: a % dele', any('João representa 80%' in t for t in tx), [t for t in tx if 'representa' in t])
        ok('PDF do João: uma linha por carga com % arr. e parte', all(x in tx for x in ['C-' + dA.strftime('%Y') + '-0001', '6.000,00', '40%', '3.600,00']) and 'Pedro' not in ' '.join(tx))
        ok('PDF do João: total 3 cargas', '3 cargas' in tx)

        # período só com a carga B: João é 100%
        await filtrar(pg, dB.isoformat(), dB.isoformat())
        ok('período menor: só a carga B, 100%', await pg.locator('[data-cargas-periodo] table tbody tr').count() == 1 and '100%' in await pg.inner_text('[data-pct-produtor]'))
        await pg.select_option('[data-produtor]', label='Pedro'); await pg.wait_for_timeout(600)
        ok('Pedro sem carga no período: avisa', 'Nenhuma carga de Pedro' in await pg.inner_text('[data-cargas-periodo]'))
        ok('sem carga em outra conta: sem aviso', await pg.locator('[data-aviso-cargas]').count() == 0)

        # carga do Pedro gravada na outra conta: a tela avisa e leva até ela
        await ir(pg, 'resina-cadastros')
        await adicionar(pg, 'resina_titulares', {'nome': 'Dona', 'documento': '123.456.789-00'})
        await ir(pg, 'carga'); await pg.wait_for_timeout(1500)
        await pg.fill('#c-data', dB.isoformat()); await pg.locator('#c-data').dispatch_event('change'); await pg.wait_for_timeout(300)
        v = await pg.evaluate("[...document.querySelectorAll('#c-titular option')].find(o => o.textContent.includes('Dona'))?.value")
        await pg.select_option('#c-titular', value=v)
        await pg.fill('#c-nota', 'D4'); await pg.fill('#c-peso-chegada', '500')
        await pg.click('[data-adicionar]'); await pg.wait_for_timeout(150)
        li = pg.locator('[data-item]').last
        await li.locator('select').select_option(label='Pedro'); await pg.wait_for_timeout(150)
        li = pg.locator('[data-item]').last
        await li.locator('[data-campo-item=tbs]').fill('3'); await li.locator('[data-campo-item=arrendamento]').fill('50')
        await pg.evaluate("document.getElementById('toasts').innerHTML=''")
        await pg.click('button[type=submit]'); await pg.wait_for_timeout(900)
        ok('carga do Pedro na conta Dona salva', 'registrada' in await ultimo_toast(pg))
        await ir(pg, 'conta-corrente')
        await pg.click('[data-conta]:has-text("Empresa")'); await pg.wait_for_timeout(500)
        await filtrar(pg, dB.isoformat(), dB.isoformat())
        await pg.select_option('[data-produtor]', label='Pedro'); await pg.wait_for_timeout(600)
        av = pg.locator('[data-aviso-cargas]')
        ok('aviso: a carga do Pedro está na conta Dona', await av.count() == 1 and 'Dona' in await av.inner_text() and '1 carga' in await av.inner_text(), await av.all_inner_texts())
        await av.locator('[data-ir-conta]').click(); await pg.wait_for_timeout(800)
        ok('botão leva para a conta Dona com o Pedro e o período', await pg.locator('[data-conta][aria-pressed=true]').inner_text() == 'Dona'
           and await pg.locator('#cc-produtor option:checked').inner_text() == 'Pedro' and await pg.input_value('#cc-de') == dB.isoformat())
        ok('lá aparecem as cargas do Pedro', 'Cargas de Pedro' in await pg.inner_text('[data-cargas-periodo]') and await pg.locator('[data-cargas-periodo] table tbody tr').count() == 1)
        await pg.screenshot(path=os.path.join(SAIDA, 'cargas-outra-conta.png'), full_page=True)
        await pg.click('[data-conta]:has-text("Empresa")'); await pg.wait_for_timeout(500)

        # celular
        await pg.select_option('[data-produtor]', value=''); await pg.wait_for_timeout(500)
        await filtrar(pg, dA.isoformat(), dC.isoformat())
        await pg.set_viewport_size({'width': 390, 'height': 844}); await pg.wait_for_timeout(400)
        largura = await pg.evaluate('document.documentElement.scrollWidth')
        ok('celular: sem rolagem lateral', largura <= 390, largura)
        ok('celular: cartões dos produtores', await pg.locator('[data-cargas-periodo] ul li [data-ver-produtor]').count() == 2)
        await pg.screenshot(path=os.path.join(SAIDA, 'cargas-celular.png'), full_page=True)
        await pg.locator('[data-cargas-periodo] ul [data-ver-produtor]').first.click(); await pg.wait_for_timeout(600)
        largura = await pg.evaluate('document.documentElement.scrollWidth')
        ok('celular com produtor: sem rolagem lateral', largura <= 390, largura)
        await pg.screenshot(path=os.path.join(SAIDA, 'cargas-produtor-celular.png'), full_page=True)
        await pg.set_viewport_size({'width': 1280, 'height': 900}); await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SAIDA, 'cargas-produtor-computador.png'), full_page=True)
        await pg.select_option('[data-produtor]', value=''); await pg.wait_for_timeout(500)
        await pg.screenshot(path=os.path.join(SAIDA, 'cargas-computador.png'), full_page=True)

        ok('sem erros no console', not erros, erros[:5])
        await b.close()
    for r in R: print(r[0], r[1], '' if r[0] == 'PASS' else r[2])
    print(f"{sum(r[0] == 'PASS' for r in R)} passaram, {sum(r[0] != 'PASS' for r in R)} falharam")

asyncio.run(main())
