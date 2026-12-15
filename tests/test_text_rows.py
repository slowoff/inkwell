# 2.12.1: rows follow the text size (Rafael: "when i lower text size it stays having the same amount of rows and the gap
# between em just grow"): whole box, one paragraph, loose first row, old boxes, single answer line, undo, reload.
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('INKWELL_PORT', '8766')
URL = f'http://localhost:{PORT}/'
fails = []
def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: fails.append(what)
H = "id => document.querySelector(`[data-id=\"${id}\"]`).offsetHeight"
IN = "id => document.querySelector(`[data-id=\"${id}\"]`).innerHTML"
EDIT = "([id, px]) => { startEditing(id); TSize.apply(px); }"
SEL = """([id, a, b]) => { const el = document.querySelector(`[data-id="${id}"]`); startEditing(id); TSize.restore(el, [a, b]); }"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1180, 'height': 820})
        await ctx.route('**/*.supabase.co/**', lambda r: r.abort())
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(URL)
        await page.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=30000)
        await page.wait_for_timeout(2500)
        await page.wait_for_function('window.__inkwell && window.__inkwell.cur', timeout=15000)
        await page.evaluate("async () => { await __inkwell.newPage(); __inkwell.setTool('text'); }"); await page.wait_for_timeout(400)
        st = await page.evaluate("(() => { const r = document.getElementById('stage').getBoundingClientRect(); return [r.left, r.top]; })()")
        # typed with the keyboard, real size menu
        await page.mouse.click(st[0] + 200, st[1] + 120); await page.wait_for_timeout(300)
        for i in range(5):
            await page.keyboard.type(f'Row number {i}')
            if i < 4: await page.keyboard.press('Enter')
        tid = await page.evaluate("editing.id")
        async def pick(px):
            await page.click('#fmtBar [data-act="tsize"]'); await page.wait_for_timeout(150)
            await page.click(f'#tsizeList [data-px="{px}"]'); await page.wait_for_timeout(150)
        for px in (17, 10, 28, 12, 10):
            await pick(px)
            h = await page.evaluate(H, tid)
            check(abs(h - (5 * px * 1.55 + 4)) < 2, f'size {px}: 5 rows are {h} px high')
        await page.keyboard.press('Enter'); await page.keyboard.type('next')
        h = await page.evaluate(H, tid)
        check(abs(h - (6 * 15.5 + 4)) < 2, f'typing on keeps the size and the row height ({h})')
        check(await page.evaluate("document.getElementById('tsizeVal').textContent") == '10', 'button still shows 10')
        await page.evaluate("finishEditing()")
        # more words fit on a row: a long text needs fewer rows
        long = 'some words that wrap onto the next row ' * 12
        add = "([id, y, html, x]) => __inkwell.addItems([Object.assign({t: 'x', id, x: 20, y, w: 300, fs: 1, html}, x || {})])"
        await page.evaluate(add, ['long', 300, f'<p>{long}</p>', None]); h0 = await page.evaluate(H, 'long')
        await page.evaluate(EDIT, ['long', 10]); h1 = await page.evaluate(H, 'long')
        check(h1 < h0 * 0.45, f'long text gets shorter ({h0} -> {h1})')
        await page.evaluate("finishEditing()"); await page.evaluate("__inkwell.undo()"); await page.wait_for_timeout(150)
        check(await page.evaluate(H, 'long') == h0, 'undo brings the old rows back')
        await page.evaluate("__inkwell.redo()"); await page.wait_for_timeout(150)
        check(await page.evaluate(H, 'long') == h1, 'redo too')
        # a box written before this fix: not touched until its size is picked again (also the same size)
        old = ''.join(f'<p><span style="font-size: 10px;">Old {i}</span></p>' for i in range(4))
        await page.evaluate(add, ['old', 500, old, None]); h0 = await page.evaluate(H, 'old')
        await page.evaluate("() => { startEditing('old'); finishEditing(); }")
        check(await page.evaluate("__inkwell.cur.items.get('old').html") == old, 'old box unchanged by opening it')
        await page.evaluate(EDIT, ['old', 10]); h1 = await page.evaluate(H, 'old'); await page.evaluate("finishEditing()")
        check(h0 > 100 and abs(h1 - 66) < 2, f'old box: picking the size closes the gaps ({h0} -> {h1})')
        # some paragraphs only: first (loose) row, then a middle one; the others keep theirs
        await page.evaluate(add, ['part', 620, 'First row<p>Second row</p><p>Third <b>row</b></p><h1>Head</h1>', None]); h0 = await page.evaluate(H, 'part')
        await page.evaluate(SEL, ['part', 0, 9]); await page.evaluate("TSize.apply(10)"); h1 = await page.evaluate(H, 'part')
        check(abs(h0 - h1 - 7 * 1.55) < 1.5, f'loose first row alone gets lower ({h0} -> {h1}) {await page.evaluate(IN, "part")}')
        await page.evaluate(SEL, ['part', 19, 28]); await page.evaluate("TSize.apply(10)"); h2 = await page.evaluate(H, 'part')
        check(abs(h1 - h2 - 7 * 1.55) < 1.5, f'third row alone gets lower ({h1} -> {h2}) {await page.evaluate(IN, "part")}')
        check(await page.evaluate("getSelection().toString().trim()") == 'Third row', 'selection kept')
        # one word back up inside a small paragraph, then the whole box
        await page.evaluate(SEL, ['part', 19, 24]); await page.evaluate("TSize.apply(20)")
        sz = await page.evaluate("[...document.querySelector('[data-id=part]').querySelectorAll('b')].map(n => getComputedStyle(n).fontSize)[0]")
        check(sz == '10px', f'resizing one word leaves the rest of the paragraph ({sz})')
        await page.evaluate("() => { finishEditing(); }"); await page.evaluate(EDIT, ['part', 12])
        h3 = await page.evaluate(H, 'part'); sizes = await page.evaluate("[...document.querySelectorAll('[data-id=part] *')].map(n => Math.round(parseFloat(getComputedStyle(n).fontSize)))")
        check(set(sizes) == {12} and h3 < 4 * 12 * 1.55 + 6, f'whole box afterwards: all 12 ({sizes}, {h3})')
        await page.evaluate("finishEditing()")
        # table cell: wrapped rows follow the size
        await page.evaluate(add, ['cell', 760, '<p>one two three four five six seven eight nine ten eleven twelve thirteen</p>', {'w': 200, 'lh': 60, 'ch': 60, 'fs0': 1}])
        await page.evaluate(EDIT, ['cell', 10]); c = await page.evaluate("(() => { const i = cur.items.get('cell'); return [i.fs * 17, i.lh]; })()")
        check(c[0] <= 10.1 and c[1] < 14, f'table cell: size {c[0]:.1f}, rows {c[1]}')
        await page.evaluate("finishEditing()")
        # answer lines (fake line finder): one single line -> rows closer, first row stays on it; ruled lines -> stay
        await page.evaluate("() => { window._sn = null; snapLineAt = () => window._sn; }")
        for rep in (False, True):
            r = await page.evaluate("""rep => { const id = 'ln' + rep, F = 17, lh = 40, y = 900 - baselineOf(F, lh);
              __inkwell.addItems([{t: 'x', id, x: 20, y, w: 300, fs: 1, lh, html: '<p>a</p><p>b</p><p>c</p>'}]);
              window._sn = {x1: 20, x2: 320, y: 905, d: 40, rep, f: 0, yb: 0};
              startEditing(id); TSize.apply(10); finishEditing(); const i = cur.items.get(id);
              return [i.lh, i.y + baselineOf(i.fs * 17, i.lh), elMap.get(id).offsetHeight]; }""", rep)
            if rep: check(r[0] == 40 and abs(r[2] - 124) < 1, f'ruled lines: rows stay on them ({r})')
            else: check(abs(r[0] - 13.5) < 0.01 and abs(r[1] - 900) < 0.6 and r[2] < 46, f'single line: first row stays on it, the rest closer ({r})')
        # reload
        before = [await page.evaluate(H, i) for i in (tid, 'long', 'part')]
        await page.evaluate("async () => { await __inkwell.flushSaves(); }"); await page.wait_for_timeout(300)
        await page.reload(); await page.wait_for_timeout(3000)
        await page.wait_for_function('window.__inkwell && window.__inkwell.cur', timeout=15000)
        after = [await page.evaluate(H, i) for i in (tid, 'long', 'part')]
        check(before == after, f'same rows after a reload ({before}, {after})')
        check(not errs, f'no page errors {errs}')
        await b.close()
    print('FAILED' if fails else 'all ok'); raise SystemExit(1 if fails else 0)
asyncio.run(main())
