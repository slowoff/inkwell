# 2.11 (Rafael: "add parallel opening of pages … like in windows 10 where u can push it to one side and split it").
# Page tabs (strip above the page) and split view (two pages side by side, the other half is a picture of that page that
# becomes live when touched). app/07b-tabs.js.
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('INKWELL_PORT', '8766')
URL = f'http://localhost:{PORT}/'
fails = []
def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: fails.append(what)

async def boot(pg):
    await pg.goto(URL)
    await pg.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=30000); await pg.wait_for_timeout(2500)
    await pg.wait_for_function('!!(window.__inkwell && window.__inkwellBooted && window.__inkwell.cur)', timeout=15000)
    await pg.evaluate('__inkwell.PageTabs.ready')

async def mkpage(pg, title, x, y):
    # a new page with a title and one thick stroke at world (x, y)
    await pg.evaluate(f"""async () => {{ const W = __inkwell; await W.newPage(); W.cam.z = 1; W.cam.ox = 0; W.cam.oy = 0;
      const p = []; for(let i = 0; i <= 20; i++) p.push({x} + i * 4, {y}, 0.6);
      W.addItems([{{t: 's', id: 's' + Math.random().toString(36).slice(2), c: '#000000', w: 10, p}}]);
      const t = document.getElementById('title'); t.value = {title!r}; t.dispatchEvent(new Event('input', {{bubbles: true}}));
      await W.flushSaves(); W.invalidate(1, 1, 1); }}""")
    await pg.wait_for_timeout(900)
    return await pg.evaluate('__inkwell.cur.id')

RECTS = """(() => { const r = id => { const e = document.getElementById(id); if(!e || e.hidden) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  return {stage: r('stage'), pane: r('splitPane'), strip: r('tabStrip')}; })()"""

# alpha of the pane picture's ink layer at a stage point (CSS px)
INK_AT = """([x, y]) => { const c = document.querySelector('#spView .pane-snap canvas.sn-ink'); if(!c) return -1;
  const k = c.width / parseFloat(c.style.width); let m = 0;
  const d = c.getContext('2d').getImageData(Math.round(x * k) - 3, Math.round(y * k) - 3, 7, 7).data;
  for(let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; }"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True)
        await ctx.route('**/*.supabase.co/**', lambda r: r.abort())
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await boot(pg)
        A = await mkpage(pg, 'Alpha', 120, 120)
        B = await mkpage(pg, 'Bravo', 200, 300)
        C = await mkpage(pg, 'Charlie', 150, 200)
        T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(T == [C], f'opening pages from the list replaces the one tab, like a browser ({len(T)} tabs)')
        check(await pg.is_hidden('#tabStrip'), 'no strip with one tab')

        # new tab
        await pg.evaluate(f"__inkwell.PageTabs.newTab({A!r})"); await pg.wait_for_timeout(500)
        T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(T == [C, A] and await pg.evaluate('__inkwell.cur.id') == A, f'Open in new tab adds a tab after the active one {T}')
        check(await pg.is_visible('#tabStrip'), 'strip shows with two tabs')
        r = await pg.evaluate(RECTS)
        check(r['strip'] and r['strip'][3] <= r['stage'][1] + 0.5 and abs(r['strip'][0] - r['stage'][0]) < 1 and abs(r['strip'][2] - r['stage'][2]) < 1, f'strip sits above the page, same width {r}')
        names = await pg.evaluate("[...document.querySelectorAll('#tabStrip .tab-go span')].map(s => s.textContent)")
        check(names == ['Charlie', 'Alpha'], f'tabs show the page titles {names}')
        await pg.click(f'#tabStrip [data-tab="{C}"] .tab-go'); await pg.wait_for_timeout(500)
        check(await pg.evaluate('__inkwell.cur.id') == C, 'tapping a tab shows that page')
        check(await pg.evaluate("document.querySelector('#tabStrip .tab-it.on').dataset.tab") == C, 'active tab marked')

        # split view: Bravo on the right
        await pg.evaluate(f"__inkwell.PageTabs.place({B!r}, 'R')"); await pg.wait_for_timeout(700)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(st == {'L': C, 'R': B, 'act': 'R'} and await pg.evaluate('__inkwell.cur.id') == B, f'split: Bravo live on the right, Charlie on the left {st}')
        r = await pg.evaluate(RECTS)
        check(r['pane'] and abs(r['pane'][2] - r['stage'][0]) < 1.5 and abs((r['pane'][2] - r['pane'][0]) - (r['stage'][2] - r['stage'][0])) < 2, f'pane on the left, both halves the same width {r}')
        check(abs(r['pane'][1] - r['stage'][1]) < 1 and abs(r['pane'][3] - r['stage'][3]) < 1, 'pane as tall as the page')
        check(await pg.evaluate("document.querySelector('#spView .pane-snap') && __inkwell.PageTabs.snap.id") == C, 'left half shows a picture of Charlie')
        a = await pg.evaluate(INK_AT, [150 + 40, 200]); e0 = await pg.evaluate(INK_AT, [500, 600])
        check(a > 200 and e0 < 10, f"Charlie's stroke is in the picture ({a}), empty paper stays empty ({e0})")
        check(await pg.evaluate("document.getElementById('spName').textContent") == 'Charlie', 'pane names its page')
        check(await pg.evaluate(f"!!document.querySelector('#tabStrip [data-tab=\"{C}\"] .tab-side')"), 'tab of the other half has the side mark')

        # pointer positions on the moved stage: a pen stroke lands where it is drawn
        await pg.evaluate("__inkwell.setTool('pen')")
        sr = r['stage']; x0, y0 = sr[0] + 100, sr[1] + 400
        n0 = await pg.evaluate('__inkwell.cur.items.size')
        await pg.mouse.move(x0, y0); await pg.mouse.down()
        for i in range(1, 9): await pg.mouse.move(x0 + 10 * i, y0)
        await pg.mouse.up(); await pg.wait_for_timeout(300)
        bb = await pg.evaluate("""(() => { const it = [...__inkwell.cur.items.values()].pop(), c = __inkwell.cam; let x = 1e9; for(let i = 0; i < it.p.length; i += 3) x = Math.min(x, it.p[i]); return [x * c.z + c.ox, it.p[1] * c.z + c.oy, __inkwell.cur.items.size]; })()""")
        check(bb[2] == n0 + 1 and abs(bb[0] - 100) < 4 and abs(bb[1] - 400) < 4, f'stroke on the right half lands under the pen ({bb[0]:.1f}, {bb[1]:.1f})')

        # touch the left half: Charlie becomes live there, Bravo becomes the picture on the right
        await pg.evaluate("""() => { const el = document.getElementById('splitPane'), b = el.getBoundingClientRect();
          el.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 3, pointerType: 'pen', isPrimary: true, clientX: b.left + 200, clientY: b.top + 300, bubbles: true, cancelable: true})); }""")
        await pg.wait_for_timeout(800)
        st = await pg.evaluate('__inkwell.PageTabs.st'); r = await pg.evaluate(RECTS)
        check(await pg.evaluate('__inkwell.cur.id') == C and st['act'] == 'L', f'touching the other half makes it live {st}')
        check(r['pane'] and abs(r['pane'][0] - r['stage'][2]) < 1.5, 'the page area moved to the left, the picture to the right')
        check(await pg.evaluate('__inkwell.PageTabs.snap.id') == B, 'right half now shows Bravo')
        a = await pg.evaluate(INK_AT, [200 + 40, 300])
        check(a > 200, f"Bravo's stroke in its picture ({a})")
        check(await pg.evaluate("document.querySelectorAll('.sp-cover').length") == 0, 'cover used while switching is gone')

        # a page in the list that is on the other half: becomes live instead of opening twice
        await pg.evaluate("__inkwell.setTool('pen')")
        await pg.click(f'#pageList [data-page="{B}"]'); await pg.wait_for_timeout(800)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(await pg.evaluate('__inkwell.cur.id') == B and st == {'L': C, 'R': B, 'act': 'R'}, f'picking the other half in the list switches halves {st}')
        # a different page from the list replaces the live half
        await pg.click(f'#pageList [data-page="{A}"]'); await pg.wait_for_timeout(800)
        st = await pg.evaluate('__inkwell.PageTabs.st'); T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(st == {'L': C, 'R': A, 'act': 'R'}, f'another page from the list goes into the live half {st}')
        check(set(T) == {A, C} or set(T) == {A, B, C}, f'tabs {T}')

        # restart: split view comes back
        await pg.evaluate("__inkwell.flushSaves()"); await pg.wait_for_timeout(700)
        await pg.reload()
        await pg.wait_for_function('!!(window.__inkwell && window.__inkwellBooted && window.__inkwell.cur)', timeout=15000)
        await pg.evaluate('__inkwell.PageTabs.ready'); await pg.wait_for_timeout(400)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(st == {'L': C, 'R': A, 'act': 'R'} and await pg.evaluate('__inkwell.cur.id') == A, f'split view restored after a restart {st}')
        check(await pg.evaluate('__inkwell.PageTabs.snap && __inkwell.PageTabs.snap.id') == C and await pg.is_visible('#splitPane'), 'other half shows its picture again')
        a = await pg.evaluate(INK_AT, [150 + 40, 200])
        check(a > 200, f"restored picture has Charlie's stroke ({a})")

        # close split view: one page, both stay as tabs
        await pg.click('#spClose'); await pg.wait_for_timeout(500)
        r = await pg.evaluate(RECTS); T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(await pg.evaluate('__inkwell.PageTabs.st') is None and r['pane'] is None, 'Close split view')
        check(abs(r['stage'][0] - r['strip'][0]) < 1 and abs(r['stage'][2] - r['strip'][2]) < 1, 'page takes the whole width again')
        check(C in T and A in T, 'both pages stay as tabs')

        # drag a page from the list onto the left edge (touch: hold, then drag)
        row = await pg.locator(f'#pageList [data-page="{B}"]').bounding_box()
        sx, sy = row['x'] + row['width'] / 2, row['y'] + row['height'] / 2
        st0 = r['stage']
        await pg.evaluate(f"""() => {{ const el = document.querySelector('#pageList [data-page="{B}"]');
          el.dispatchEvent(new PointerEvent('pointerdown', {{pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: {sx}, clientY: {sy}, bubbles: true}})); }}""")
        await pg.wait_for_timeout(500)
        tx, ty = st0[0] + 40, (st0[1] + st0[3]) / 2
        await pg.evaluate(f"""async () => {{ for(let i = 1; i <= 10; i++){{ dispatchEvent(new PointerEvent('pointermove', {{pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: {sx} + ({tx} - {sx}) * i / 10, clientY: {sy} + ({ty} - {sy}) * i / 10, bubbles: true, cancelable: true}})); await new Promise(r => setTimeout(r, 16)); }} }}""")
        zt = await pg.evaluate("document.getElementById('snapZone').hidden ? '' : document.getElementById('snapLabel').textContent")
        check(zt == 'Open on the left', f'left half lights up while dragging ({zt!r})')
        await pg.evaluate(f"dispatchEvent(new PointerEvent('pointerup', {{pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: {tx}, clientY: {ty}, bubbles: true}}))")
        await pg.wait_for_timeout(900)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(st == {'L': B, 'R': A, 'act': 'L'} and await pg.evaluate('__inkwell.cur.id') == B, f'page dropped on the left edge opens there {st}')
        check(await pg.is_hidden('#snapZone'), 'highlight gone after the drop')

        # hold a page without moving: open menu
        await pg.click('#spClose'); await pg.wait_for_timeout(400)
        await pg.evaluate(f"""() => {{ const el = document.querySelector('#pageList [data-page="{C}"]'), b = el.getBoundingClientRect();
          el.dispatchEvent(new PointerEvent('pointerdown', {{pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: b.left + 30, clientY: b.top + 10, bubbles: true}})); }}""")
        await pg.wait_for_timeout(550)
        await pg.evaluate(f"""() => {{ const el = document.querySelector('#pageList [data-page="{C}"]'), b = el.getBoundingClientRect();
          dispatchEvent(new PointerEvent('pointerup', {{pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: b.left + 30, clientY: b.top + 10, bubbles: true}})); }}""")
        await pg.wait_for_timeout(300)
        check(await pg.is_visible('#tabPop'), 'holding a page opens the Open menu')
        await pg.click('#tabPop [data-open="R"]'); await pg.wait_for_timeout(900)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(st and st['R'] == C and st['L'] == B and st['act'] == 'R', f'menu: On the right {st}')

        # tab drag with a mouse onto the left edge: Alpha replaces Bravo on the left, Alpha live
        tb = await pg.locator(f'#tabStrip [data-tab="{A}"] .tab-go').bounding_box()
        r = await pg.evaluate(RECTS)
        await pg.mouse.move(tb['x'] + 20, tb['y'] + tb['height'] / 2); await pg.mouse.down()
        lx = r['pane'][0] + 30
        for i in range(1, 11): await pg.mouse.move(tb['x'] + 20 + (lx - tb['x'] - 20) * i / 10, tb['y'] + 20 + 30 * i)
        zt = await pg.evaluate("document.getElementById('snapZone').hidden ? '' : document.getElementById('snapLabel').textContent")
        await pg.mouse.up(); await pg.wait_for_timeout(900)
        st = await pg.evaluate('__inkwell.PageTabs.st')
        check(zt == 'Open on the left' and st == {'L': A, 'R': C, 'act': 'L'}, f'tab dragged to the left edge goes there ({zt!r}, {st})')

        # close the live page's tab in split view: the other half takes over, split ends
        T0 = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        await pg.click(f'#tabStrip [data-tab="{A}"] .tab-x'); await pg.wait_for_timeout(900)
        T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(A not in T and await pg.evaluate('__inkwell.cur.id') == C and await pg.evaluate('__inkwell.PageTabs.st') is None, f'closing the live tab leaves the other page {T0} → {T}')

        # deleting a page that is in split view ends it
        await pg.evaluate(f"__inkwell.PageTabs.place({B!r}, 'L')"); await pg.wait_for_timeout(800)
        check(await pg.evaluate('!!__inkwell.PageTabs.st'), 'split again')
        await pg.evaluate(f"__inkwell.deletePage({C!r})"); await pg.wait_for_timeout(900)
        T = await pg.evaluate('__inkwell.PageTabs.list.slice()')
        check(await pg.evaluate('__inkwell.PageTabs.st') is None and C not in T, f'deleted page leaves split view and tabs {T}')

        # too narrow: no strip, no halves, no margins
        await pg.evaluate(f"__inkwell.PageTabs.newTab({A!r})"); await pg.wait_for_timeout(500)
        await pg.evaluate(f"__inkwell.PageTabs.place({B!r}, 'R')"); await pg.wait_for_timeout(800)
        await pg.set_viewport_size({'width': 640, 'height': 900}); await pg.wait_for_timeout(600)
        m = await pg.evaluate("[document.getElementById('main').dataset.tabs || '', document.getElementById('main').dataset.split || '', getComputedStyle(document.getElementById('stage')).marginTop]")
        check(await pg.is_hidden('#tabStrip') and await pg.is_hidden('#splitPane') and m == ['', '', '0px'], f'phone width: no strip, no split {m}')
        await pg.set_viewport_size({'width': 1180, 'height': 820}); await pg.wait_for_timeout(600)
        check(await pg.is_visible('#splitPane') and await pg.is_visible('#tabStrip'), 'back to iPad width: split view again')
        check(await pg.evaluate("TIP_TEXT.some(t => t[0] === '#spClose') && TIP_TEXT.some(t => t[0] === '.tab-x')"), 'hover tips for the new buttons')
        check(not errs, f'no page errors {errs}')
        await b.close()
    if fails: print('FAILED:', len(fails)); raise SystemExit(1)

asyncio.run(main())
