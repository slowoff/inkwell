# 2.12 (Rafael: "make it so i can make the claude window wider"). The Claude window has a grip on both side edges:
# dragging changes the width, the other edge stays, it never leaves the screen and the width is kept after a restart.
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('INKWELL_PORT', '8766')
URL = f'http://localhost:{PORT}/'
SHOT = os.environ.get('SHOT')
fails = []
def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: fails.append(what)
BOX = "(() => { const r = document.getElementById('askPanel').getBoundingClientRect(); return {l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width}; })()"

async def ready(pg):
    await pg.wait_for_function('!!(window.__inkwell && window.__inkwellBooted && window.__inkwell.cur)', timeout=15000)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1180, 'height': 757}, has_touch=True)
        await ctx.route('**/*.supabase.co/**', lambda r: r.abort())
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL)
        await pg.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=30000); await pg.wait_for_timeout(2500)
        await ready(pg)
        box = lambda: pg.evaluate(BOX)
        async def drag(side, dx):
            g = await pg.locator(f'.ask-grip.{side}').bounding_box(); x, y = g['x'] + 11, g['y'] + g['height'] / 2
            await pg.mouse.move(x, y); await pg.mouse.down()
            for i in range(1, 11): await pg.mouse.move(x + dx * i / 10, y)
            await pg.mouse.up(); await pg.wait_for_timeout(100)

        await pg.evaluate("__inkwell.Ask.open()"); await pg.wait_for_timeout(250)
        a = await box(); check(abs(a['w'] - 430) < 1, f"standard width 430 ({a['w']})")
        n = await pg.evaluate("__inkwell.cur.items.size")
        await drag('l', -300); c = await box()
        check(abs(c['w'] - 730) < 2 and abs(c['r'] - a['r']) < 1 and abs(c['b'] - a['b']) < 1, f'left edge: 300 wider, right and bottom edge stay ({c})')
        check(await pg.evaluate("__inkwell.cur.items.size") == n, 'nothing drawn on the page')
        await pg.evaluate("""() => { const L = document.getElementById('askLog'); L.innerHTML = '<div class="am bot">' + renderMd('A long answer about vectors. '.repeat(40) + '\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\n```graph\\n{"x":[-5,5],"y":[-5,5],"lines":[{"f":"x^2"}]}\\n```') + '</div>'; }""")
        await pg.wait_for_timeout(100); c = await box()
        check(c['t'] >= 0 and c['b'] <= 757, f'long answer stays on screen ({c})')
        check(await pg.evaluate("document.querySelector('#askLog p').getBoundingClientRect().width") > 650, 'the text uses the width')
        if SHOT: await pg.screenshot(path=os.path.join(SHOT, 'ask_wide.png'))
        await drag('l', -2000); c = await box()
        check(c['l'] >= 4 and c['r'] <= 1180 and c['w'] <= 1156.5, f'stops at the screen edge ({c})')
        await drag('l', 2000); c = await box()
        check(abs(c['w'] - 430) < 1 and abs(c['r'] - a['r']) < 1, f'back to the standard width, not smaller ({c})')

        # move it, then the right edge
        h = await pg.locator('.ask-title').bounding_box(); x, y = h['x'] + 20, h['y'] + 8
        await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x - 300, y - 40, steps=5); await pg.mouse.move(x - 500, y - 60, steps=5); await pg.mouse.up()
        c = await box(); await drag('r', 200); d = await box()
        check(abs(d['w'] - 630) < 2 and abs(d['l'] - c['l']) < 1 and abs(d['t'] - c['t']) < 1, f'right edge: 200 wider, left and top edge stay ({c} -> {d})')

        # finger (real touch input)
        cdp = await ctx.new_cdp_session(pg); g = await pg.locator('.ask-grip.r').bounding_box(); gx, gy = g['x'] + 11, g['y'] + g['height'] / 2
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': gx, 'y': gy}]})
        for i in range(1, 6): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': gx + 20 * i, 'y': gy}]})
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(100)
        e = await box(); check(abs(e['w'] - d['w'] - 100) < 2, f"finger drag widens ({d['w']} -> {e['w']})")

        await pg.click('#askMin'); check(not await pg.is_visible('.ask-grip.l'), 'no grips while minimised'); await pg.click('#askMin')
        check(await pg.evaluate("TIP_TEXT.some(t => t[0] === '.ask-grip')"), 'hover tip for the grip')

        # kept after a restart, and fits a narrower screen
        await pg.reload(); await ready(pg); await pg.evaluate("__inkwell.Ask.open()"); await pg.wait_for_timeout(250)
        f = await box(); check(abs(f['w'] - e['w']) < 1 and abs(f['l'] - e['l']) < 1, f'same width and place after a restart ({f})')
        await pg.evaluate("__inkwell.Ask.close()"); await pg.set_viewport_size({'width': 700, 'height': 900}); await pg.wait_for_timeout(200)
        await pg.evaluate("__inkwell.Ask.open()"); await pg.wait_for_timeout(250)
        f = await box(); check(f['l'] >= 0 and f['r'] <= 700, f'fits a narrower screen ({f})')

        # toolbar on the right: the window sits beside it and a long answer grows upwards, not off the bottom
        await pg.set_viewport_size({'width': 1180, 'height': 757})
        await pg.evaluate("""() => { __inkwell.Ask.close(); localStorage.removeItem('inkwell.askPos'); localStorage.removeItem('inkwell.askW'); document.getElementById('askPanel').removeAttribute('style');
          __inkwell.prefs.barPos = 'right'; applyBarPos(); __inkwell.Ask.open();
          document.getElementById('askLog').innerHTML = '<div class="am bot">' + renderMd('A long answer about vectors. '.repeat(120)) + '</div>'; }""")
        await pg.wait_for_timeout(300); f = await box()
        tb = await pg.evaluate("document.getElementById('toolbar').getBoundingClientRect().left")
        check(f['b'] <= 757 and f['r'] <= tb, f'right toolbar: beside it and on screen ({f}, toolbar {tb})')
        check(not errs, f'no page errors {errs}')
        await b.close()
    if fails: print('FAILED:', len(fails)); raise SystemExit(1)
    print('ALL OK')

asyncio.run(main())
