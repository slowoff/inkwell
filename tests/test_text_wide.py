# 2.10 (Rafael, iPad screenshot of a Claude answer: "make so i can make inserted text from claude wider").
# A selection that holds text has a width grip (#selWide) on its right edge. Dragging it changes only the width of the
# text boxes (font size stays), the text wraps again, things stacked below move with the new height, one undo step.
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('INKWELL_PORT', '8766')
URL = f'http://localhost:{PORT}/'
fails = []
def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: fails.append(what)

LONG = ' '.join(['Der Vertrag braucht die öffentliche Beurkundung.'] * 6)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True)
        await ctx.route('**/*.supabase.co/**', lambda r: r.abort())
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL)
        await pg.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=30000); await pg.wait_for_timeout(2500)
        await pg.wait_for_function('!!(window.__inkwell && window.__inkwellBooted && window.__inkwell.cur)', timeout=15000)
        # a Claude answer as Put on page makes it: stacked text boxes in one group, plus a stroke under them
        await pg.evaluate(f"""() => {{ const W = __inkwell; W.removeItems([...W.cur.items.keys()]); W.cam.z = 1; W.cam.ox = 0; W.cam.oy = 0;
          W.addItems([{{t: 'x', id: 'ta', x: 60, y: 60, w: 160, fs: 1, html: {LONG!r}, g: 'gq'}}]);
          const h = document.querySelector('[data-id=ta]').offsetHeight;
          W.addItems([{{t: 'x', id: 'tb', x: 60, y: 60 + h + 6, w: 160, fs: 1, html: 'Herr Meier ist nicht Eigentümer.', g: 'gq'}}]);
          W.invalidate(1, 1, 1); W.setTool('lasso'); W.selectIds(['ta']); }}""")
        await pg.wait_for_timeout(300)
        check(await pg.evaluate("__inkwell.sel.ids.length") == 2, 'tapping one box selects the whole answer group')
        check(await pg.is_visible('#selWide'), 'width grip shows on a selection with text')
        r0 = await pg.evaluate("""(() => { const q = id => { const it = __inkwell.cur.items.get(id), el = document.querySelector(`[data-id=${id}]`); return [it.x, it.y, it.w, it.fs, el.offsetHeight]; }; return [q('ta'), q('tb')]; })()""")
        bx = await pg.locator('#selWide').bounding_box()
        x0, y0 = bx['x'] + bx['width'] / 2, bx['y'] + bx['height'] / 2
        await pg.mouse.move(x0, y0); await pg.mouse.down()
        for i in range(1, 11): await pg.mouse.move(x0 + 20 * i, y0)
        await pg.mouse.up(); await pg.wait_for_timeout(300)
        r1 = await pg.evaluate("""(() => { const q = id => { const it = __inkwell.cur.items.get(id), el = document.querySelector(`[data-id=${id}]`); return [it.x, it.y, it.w, it.fs, el.offsetHeight]; }; return [q('ta'), q('tb')]; })()""")
        check(abs(r1[0][2] - (r0[0][2] + 200)) < 2 and abs(r1[1][2] - (r0[1][2] + 200)) < 2, f'both boxes 200 px wider ({r0[0][2]} → {r1[0][2]})')
        check(r1[0][3] == r0[0][3] and r1[1][3] == r0[1][3], 'font size unchanged')
        check(r1[0][0] == r0[0][0] and r1[0][1] == r0[0][1], 'top box stays where it was')
        check(r1[0][4] < r0[0][4], f'long text wraps into fewer lines ({r0[0][4]} → {r1[0][4]} px)')
        gap0 = r0[1][1] - (r0[0][1] + r0[0][4]); gap1 = r1[1][1] - (r1[0][1] + r1[0][4])
        check(abs(gap0 - gap1) < 1.5, f'box below moved up with it, same gap ({gap0:.1f} / {gap1:.1f})')
        check(await pg.evaluate("__inkwell.sel && __inkwell.sel.ids.length === 2"), 'still selected after the drag')

        await pg.evaluate("__inkwell.undo()"); await pg.wait_for_timeout(300)
        r2 = await pg.evaluate("[__inkwell.cur.items.get('ta').w, __inkwell.cur.items.get('tb').y]")
        check(abs(r2[0] - r0[0][2]) < 0.5 and abs(r2[1] - r0[1][1]) < 0.5, 'one Undo brings back width and place')

        # narrower, with a floor
        await pg.evaluate("__inkwell.selectIds(['tb'])"); await pg.wait_for_timeout(200)
        bx = await pg.locator('#selWide').bounding_box()
        x0, y0 = bx['x'] + bx['width'] / 2, bx['y'] + bx['height'] / 2
        await pg.mouse.move(x0, y0); await pg.mouse.down()
        for i in range(1, 11): await pg.mouse.move(x0 - 40 * i, y0)
        await pg.mouse.up(); await pg.wait_for_timeout(300)
        check(await pg.evaluate("__inkwell.cur.items.get('ta').w") == 60, 'narrower stops at 60 px')

        # touch drag on the grip
        await pg.evaluate("__inkwell.undo(); __inkwell.selectIds(['ta'])"); await pg.wait_for_timeout(300)
        bx = await pg.locator('#selWide').bounding_box()
        x0, y0 = bx['x'] + bx['width'] / 2, bx['y'] + bx['height'] / 2
        await pg.evaluate(f"""async () => {{ const el = document.getElementById('selWide');
          const ev = (t, x) => el.dispatchEvent(new PointerEvent(t, {{pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: {y0}, bubbles: true}}));
          ev('pointerdown', {x0}); for(let i = 1; i <= 5; i++){{ ev('pointermove', {x0} + 20 * i); await new Promise(r => setTimeout(r, 16)); }} ev('pointerup', {x0} + 100); }}""")
        await pg.wait_for_timeout(300)
        check(abs(await pg.evaluate("__inkwell.cur.items.get('ta').w") - (r0[0][2] + 100)) < 2, 'finger drag on the grip widens too')

        # no grip for ink only
        await pg.evaluate("""() => { const W = __inkwell, p = []; for(let i = 0; i <= 10; i++) p.push(400 + i * 10, 500, 0.5);
          W.addItems([{t: 's', id: 'sk', c: '#000000', w: 4, p}]); W.selectIds(['sk']); }""")
        await pg.wait_for_timeout(200)
        check(not await pg.is_visible('#selWide'), 'no width grip for ink only')
        check(await pg.evaluate("TIP_TEXT.some(t => t[0].includes('#selWide'))"), 'hover tip for the grip')
        check(not errs, f'no page errors {errs}')
        await b.close()
    if fails: print('FAILED:', len(fails)); raise SystemExit(1)
    print('ALL OK')

asyncio.run(main())
