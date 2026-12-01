# 2.9.2: a finger on the page must not start iOS's long-press text selection (it cancelled the pan and showed the
# Copy / Paste bar). Finger touchstart on the page is default-prevented; buttons, fields, menus, the text box being
# typed in and the Pencil (Scribble) are not. selectstart is blocked on the page outside editable text.
# Real finger pan (CDP touch) still moves the page, and a finger tap on a text box still opens it for typing.
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('INKWELL_PORT', '8766')
URL = f'http://localhost:{PORT}/'
fails = []
def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: fails.append(what)

async def boot(page):
    await page.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=30000)
    await page.wait_for_timeout(2500)
    await page.wait_for_function('window.__inkwell && window.__inkwell.cur', timeout=15000)

TS = """([sel, kind]) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
  const r = el.getBoundingClientRect(), x = r.left + Math.min(20, r.width / 2), y = r.top + Math.min(20, r.height / 2);
  const t = new Touch({identifier: 7, target: el, clientX: x, clientY: y});
  Object.defineProperty(t, 'touchType', {value: kind});   // Chromium has no touchType (iPad Safari does)
  const ev = new TouchEvent('touchstart', {touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true});
  el.dispatchEvent(ev); return ev.defaultPrevented; }"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True)
        await ctx.route('**/*.supabase.co/**', lambda r: r.abort())
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(URL); await boot(page)
        await page.evaluate("async () => { await __inkwell.newPage(); __inkwell.setTool('pen'); }")
        await page.wait_for_timeout(300)

        check(await page.evaluate(TS, ['#live', 'direct']), 'finger on the page: default prevented')
        check(not await page.evaluate(TS, ['#live', 'stylus']), 'Pencil on the page: left alone (Scribble)')
        check(not await page.evaluate(TS, ['#rulerSnap', 'direct']), 'finger on a button in the stage: left alone')
        check(not await page.evaluate(TS, ['#fx', 'direct']), 'finger on a field in a popover: left alone')

        sel = await page.evaluate("""() => { const ev = new Event('selectstart', {bubbles: true, cancelable: true});
          document.getElementById('worldFront').dispatchEvent(ev); return ev.defaultPrevented; }""")
        check(sel, 'selectstart on the page is blocked')
        sel2 = await page.evaluate("""() => { const ev = new Event('selectstart', {bubbles: true, cancelable: true});
          document.body.dispatchEvent(ev); return ev.defaultPrevented; }""")
        check(not sel2, 'selectstart outside the page is left alone')

        # real finger pan through CDP
        st = await page.evaluate("(() => { const b = document.getElementById('stage').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()")
        cdp = await ctx.new_cdp_session(page)
        x0, y0 = st[0] + st[2] / 2, st[1] + st[3] / 2
        ox0 = await page.evaluate("__inkwell.cam.ox")
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
        for i in range(1, 16):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 - i * 8, 'y': y0}]})
            await page.wait_for_timeout(16)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        await page.wait_for_timeout(200)
        ox1 = await page.evaluate("__inkwell.cam.ox")
        check(abs((ox1 - ox0) + 120) < 2, f'finger pan moves the page sideways ({ox1 - ox0:.1f} px, want -120)')
        # (2.9.2) a sideways pan of 120 px slides the layers without copying/repainting them (side margin 30 %)
        m = await page.evaluate("({mx: __inkwell.layerOff[0], w: document.getElementById('stage').clientWidth})")
        check(m['mx'] >= 0.29 * m['w'], f"side margin is ~30 % of the stage ({m['mx']} of {m['w']})")
        mv0 = await page.evaluate("__inkwell.inkAt.moves")
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
        for i in range(1, 16):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + i * 8, 'y': y0}]})
            await page.wait_for_timeout(16)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        await page.wait_for_timeout(300)
        mv1 = await page.evaluate("__inkwell.inkAt.moves")
        check(mv1 == mv0, f'120 px sideways pan needs no layer copy ({mv1 - mv0} copies)')

        # finger tap on a text box still opens it for typing
        await page.evaluate("""() => { const c = __inkwell.cam, w = (300 - c.ox) / c.z, h = (200 - c.oy) / c.z;
          __inkwell.addItems([{t: 'x', id: 'tx1', x: w, y: h, w: 200, fs: 1, html: 'Hello there'}]); }""")
        await page.wait_for_timeout(300)
        bx = await page.evaluate("(() => { const e = document.querySelector('.it[data-id=\"tx1\"]'); const r = e.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()")
        await page.touchscreen.tap(bx[0], bx[1])
        await page.wait_for_timeout(400)
        ed = await page.evaluate("(() => { const e = document.querySelector('.it[data-id=\"tx1\"]'); return e.isContentEditable && document.activeElement === e; })()")
        check(ed, 'finger tap on a text box opens it for typing')
        check(not errs, 'no page errors ' + '; '.join(errs))
        await b.close()
    print('PASS' if not fails else f'FAILED {len(fails)}')
    raise SystemExit(1 if fails else 0)

asyncio.run(main())
