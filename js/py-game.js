/* =====================================================================
   pygame 실행기 (게임 화면)
   - 코드에 import pygame 이 있으면 워커 대신 "격리된 칸(sandbox iframe)" 안에서 파이썬을 돌려요.
     pygame 은 그림판(canvas)이 있어야 해서 워커에서는 못 돌려요.
   - 브라우저는 while 반복이 쉬지 않으면 화면이 멈춰요. 그래서 실행 전에 코드를 살짝 바꿔요:
       clock.tick(60), pygame.display.flip()/update(), pygame.event.get(), time.sleep() …
     이 줄들에서 잠깐 쉬었다가(await) 이어 가게 해요. 줄 번호는 그대로예요.
   - 한글: 브라우저에는 "맑은 고딕" 같은 컴퓨터 글꼴이 없어서, fonts/NanumGothic-Regular.ttf 를 대신 써요.
   - [멈춤] = 이 칸을 통째로 없애요.
   ===================================================================== */
'use strict';

const PyGame = (() => {
  const IMPORT_RE = /^[ \t]*(?:import|from)[ \t]+pygame\b/m;
  const PIP_LINE = /^([ \t]*)[!%]?[ \t]*(?:python3?[ \t]+-m[ \t]+)?pip3?[ \t]+(install|uninstall|list|show)\b(.*)$/;
  const BUILT_IN = new Set(['pygame', 'pygame-ce', 'pygame_ce']);   // 이미 들어 있어서 설치할 필요가 없는 이름
  const FONT_URL = 'fonts/NanumGothic-Regular.ttf';
  let fontP = null;

  const isGame = (code) => IMPORT_RE.test(String(code || ''));

  // pip 줄은 pass 로 바꾸고(줄 번호 유지), 설치할 이름만 모아요
  function takePip(code) {
    const names = [];
    const out = String(code).split('\n').map((line) => {
      const m = line.match(PIP_LINE);
      if (!m) return line;
      if (m[2] === 'install') {
        m[3].replace(/(^|\s)#.*$/, '').trim().split(/\s+/).filter(Boolean).forEach((t) => {
          t = t.replace(/^['"]|['"]$/g, '');
          if (!t.startsWith('-') && !BUILT_IN.has(t.toLowerCase().split(/[<>=!~\[]/)[0])) names.push(t);
        });
      }
      return m[1] + 'pass';
    }).join('\n');
    return { code: out, names };
  }

  function loadFont() {
    if (!fontP) {
      fontP = fetch(FONT_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      fontP.then((b) => { if (!b) fontP = null; });
    }
    return fontP;
  }

  // ------------------------------------------------------------------
  // 게임 칸 안에서 도는 스크립트 (문자열로 바뀌어 iframe 에 들어가요. 바깥 변수는 못 써요)
  // ------------------------------------------------------------------
  function frameMain(IDX) {
    const $ = (id) => document.getElementById(id);
    const post = (m) => parent.postMessage(m, '*');
    const canvas = $('canvas'), tip = $('tip'), ask = $('ask');
    // 방향키·스페이스로 바깥 페이지가 움직이지 않게
    addEventListener('keydown', (e) => {
      if (e.target === $('askIn')) return;
      if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Tab'].includes(e.key)) e.preventDefault();
    }, true);
    addEventListener('pointerdown', () => { window.focus(); tip.hidden = true; }, true);
    addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => { const h = Math.ceil(document.documentElement.getBoundingClientRect().height); post({ t: 'size', h, cw: canvas.width, ch: canvas.height, ex: Math.max(0, Math.ceil(h - canvas.getBoundingClientRect().height)) }); }).observe(document.documentElement);

    function askInput(prompt) {
      return new Promise((resolve) => {
        $('askLabel').textContent = prompt || '입력';
        const i = $('askIn'); i.value = ''; ask.hidden = false; i.focus();
        // form 제출은 격리된 칸에서 막혀 있어서, Enter 키와 버튼 클릭으로 받아요
        const ok = () => { i.onkeydown = null; $('askOk').onclick = null; ask.hidden = true; resolve(i.value); window.focus(); };
        i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok(); } };
        $('askOk').onclick = ok;
      });
    }

    function loadScript(src) {
      return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('LOAD')); document.head.appendChild(s); });
    }

    async function run(d) {
      let py;
      try {
        post({ t: 'status', s: '게임 실행기 불러오는 중… (처음엔 조금 걸려요)' });
        await loadScript(IDX + 'pyodide.js');
        py = await loadPyodide({ indexURL: IDX });
        py.canvas.setCanvas2D(canvas);
        post({ t: 'status', s: 'pygame 불러오는 중…' });
        await py.loadPackage('pygame-ce', { messageCallback: () => {}, errorCallback: () => {} });
      } catch (e) {
        post({ t: 'err', s: '게임 실행기를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 실행해 주세요. (' + String(e && e.message || e).split('\n')[0].slice(0, 120) + ')\n' });
        post({ t: 'done', ok: false, name: 'Error' });
        return;
      }
      try {
        py.registerJsModule('_bridge', {
          write: (kind, s) => post({ t: kind === 'err' ? 'err' : kind === 'sys' ? 'sys' : 'out', s: String(s) }),
          ask_input: (p) => askInput(String(p || '')),
        });
        if (d.font) { py.FS.writeFile('/tmp/_ps_kfont.ttf', new Uint8Array(d.font)); }
        for (const f of d.files || []) {
          try {
            if (f.b64) { const s = atob(String(f.text)), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); py.FS.writeFile(String(f.name), u); }   // 그림
            else py.FS.writeFile(String(f.name), String(f.text));
          } catch (e) { /* 이름이 이상한 파일은 건너뛰어요 */ }
        }
        await py.runPythonAsync(d.prelude);
        if (!d.font) post({ t: 'sys', s: '한글 글꼴 파일(fonts/NanumGothic-Regular.ttf)을 찾지 못해서 한글이 네모로 보일 수 있어요.\n' });
        if (d.pip && d.pip.length) {
          post({ t: 'status', s: d.pip.join(', ') + ' 설치하는 중…' });
          try {
            await py.loadPackage('micropip', { messageCallback: () => {}, errorCallback: () => {} });
            const pipf = py.globals.get('_pg_pip');
            const arg = py.toPy(d.pip);
            try { await pipf(arg); } finally { pipf.destroy(); arg.destroy(); }
          } catch (e) { post({ t: 'err', s: 'pip를 쓸 수 없어요. 인터넷 연결을 확인해 주세요.\n' }); }
        }
        try { await py.loadPackagesFromImports(d.code, { messageCallback: () => {}, errorCallback: () => {} }); } catch (e) { /* 문법 오류면 아래 실행에서 안내해요 */ }
        post({ t: 'status', s: '게임 실행 중… (화면을 클릭하면 키보드로 조작해요)' });
        tip.hidden = false; window.focus();
        const f = py.globals.get('_pg_run');
        let r;
        try { r = await f(d.code); } finally { f.destroy(); }
        const info = r && r.toJs ? r.toJs() : r;
        if (r && r.destroy) r.destroy();
        tip.hidden = true;
        if (info) post({ t: 'done', ok: false, line: info[0], name: info[1], hint: info[2] });
        else post({ t: 'done', ok: true });
      } catch (e) {
        post({ t: 'err', s: String(e && e.message || e).split('\n').slice(-3).join('\n') + '\n' });
        post({ t: 'done', ok: false, name: 'Error' });
      }
    }

    let got = false;
    addEventListener('message', (e) => {
      if (e.source !== parent) return;
      const d = e.data || {};
      if (d.t === 'big') document.body.classList.toggle('big', !!d.on);     // 크게 보기: 그림판을 칸 너비에 맞춰 키워요
      else if (d.t === 'run' && !got) { got = true; run(d); }
    });
    post({ t: 'boot' });
  }

  const frameHTML = (indexURL) => '<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>'
    + 'html,body{margin:0;background:#0b1020;color:#aab4c8;font:13px/1.5 system-ui,-apple-system,"Malgun Gothic",sans-serif;overflow:hidden}'
    + '#wrap{display:flex;flex-direction:column;align-items:center;gap:6px;padding:0 0 6px}'
    + '#canvas{display:block;max-width:100%;height:auto;background:#000;outline:0;touch-action:none;image-rendering:auto}'
    + '.big #canvas{width:100%!important;height:auto!important}'
    + '#tip{margin:0;font-size:12px}'
    + '#ask{display:flex;gap:6px;align-items:center;width:100%;max-width:520px;padding:0 8px;box-sizing:border-box}'
    + '#ask input{flex:1;min-width:0;height:34px;border-radius:8px;border:1px solid #4a5675;background:#141b31;color:#fff;padding:0 10px;font:inherit;font-size:14px}'
    + '#ask button{height:34px;border-radius:8px;border:0;background:#3b82f6;color:#fff;padding:0 12px;font:inherit;font-weight:700}'
    + '[hidden]{display:none!important}'
    + '</style></head><body><div id="wrap">'
    + '<canvas id="canvas" width="640" height="80" tabindex="0" aria-label="게임 화면"></canvas>'
    + '<div id="ask" hidden><label id="askLabel" for="askIn"></label><input id="askIn" autocomplete="off"><button type="button" id="askOk">확인</button></div>'
    + '<p id="tip" hidden>화면을 한 번 클릭하면 키보드로 조작할 수 있어요</p>'
    + '</div><script>(' + frameMain.toString() + ')(' + JSON.stringify(indexURL).replace(/</g, '\\u003c') + ');</' + 'script></body></html>';

  // host: 게임 칸을 넣을 요소.  opt = { code, files, indexURL, onMsg(d) }
  function start(host, opt) {
    const bar = document.createElement('div');
    bar.className = 'con-game-bar';
    const label = document.createElement('span'); label.textContent = '🎮 게임 화면';
    const bigBtn = document.createElement('button'); bigBtn.type = 'button'; bigBtn.className = 'btn small'; bigBtn.textContent = '크게 보기';
    bar.append(label, bigBtn);
    const f = document.createElement('iframe');
    let ratio = 4 / 3, extra = 30;
    const fit = () => {     // 크게 보기: 화면에 꽉 차게, 비율은 그대로
      if (!host.classList.contains('big')) { f.style.width = ''; return; }
      f.style.width = Math.max(200, Math.floor(Math.min(innerWidth - 24, (innerHeight - 70 - extra) * ratio))) + 'px';
    };
    bigBtn.addEventListener('click', () => {
      const on = host.classList.toggle('big');
      bigBtn.textContent = on ? '작게 보기' : '크게 보기';
      f.contentWindow && f.contentWindow.postMessage({ t: 'big', on }, '*');
      fit(); f.focus();
    });
    addEventListener('resize', fit);
    f.className = 'con-game';
    f.title = '게임 화면';
    f.setAttribute('sandbox', 'allow-scripts');      // allow-same-origin 없음: 게임 코드가 로그인 정보를 읽을 수 없어요
    f.srcdoc = frameHTML(opt.indexURL);
    const pip = takePip(opt.code);
    let closed = false;
    const onMsg = async (e) => {
      if (closed || e.source !== f.contentWindow) return;
      const d = e.data || {};
      if (d.t === 'boot') {
        const font = await loadFont();
        if (closed) return;
        f.contentWindow.postMessage({ t: 'run', code: pip.code, pip: pip.names, prelude: PRELUDE, font: font ? font.slice(0) : null,
          files: (opt.files || []).map((x) => ({ name: String(x.name), text: String(x.text), b64: !!x.b64 })) }, '*');
      } else if (d.t === 'size') {
        const h = Math.max(60, Math.min(Number(d.h) || 0, 4000));
        f.style.height = h + 'px';
        if (d.cw > 0 && d.ch > 0) { ratio = d.cw / d.ch; extra = Number(d.ex) || 0; fit(); }
      } else if (['out', 'err', 'sys', 'status', 'done'].includes(d.t)) {
        opt.onMsg(d);
      }
    };
    addEventListener('message', onMsg);
    host.classList.remove('big');
    host.append(bar, f);
    return {
      frame: f,
      close() { closed = true; removeEventListener('message', onMsg); removeEventListener('resize', fit); host.classList.remove('big'); bar.remove(); f.remove(); },
      freeze() { closed = true; removeEventListener('message', onMsg); },   // 끝난 뒤: 마지막 화면은 남겨 둬요
    };
  }

  // ------------------------------------------------------------------
  // 게임 칸 안에서 먼저 실행하는 파이썬 (도우미 + 코드 바꾸기)
  // ------------------------------------------------------------------
  const PRELUDE = String.raw`
import sys, io, os, contextlib, ast, asyncio, inspect, builtins, traceback, linecache, time as _time
import _bridge
os.environ['PYGAME_HIDE_SUPPORT_PROMPT'] = '1'   # pygame 인사말 숨기기

class _Out(io.TextIOBase):
    def __init__(self, kind): self.kind = kind
    def writable(self): return True
    def write(self, s):
        s = str(s)
        if s: _bridge.write(self.kind, s)
        return len(s)
sys.stdout = _Out('out'); sys.stderr = _Out('err')

import pygame, pygame.font

# ---- 한글 글꼴: 컴퓨터 글꼴이 없으니 나눔고딕 파일을 대신 써요 ----
_KFONT = '/tmp/_ps_kfont.ttf' if os.path.exists('/tmp/_ps_kfont.ttf') else None
_RealFont = pygame.font.Font
if _KFONT:
    class _Font(_RealFont):
        def __init__(self, name=None, size=20, *a, **k):
            if name is None or (isinstance(name, str) and not os.path.exists(name)):
                name = _KFONT
            super().__init__(name, size, *a, **k)
    def _SysFont(name, size, bold=False, italic=False, *a, **k):
        f = _Font(_KFONT, int(size))
        try:
            f.set_bold(bool(bold)); f.set_italic(bool(italic))
        except Exception: pass
        return f
    pygame.font.Font = _Font
    pygame.font.SysFont = _SysFont
    pygame.font.match_font = lambda *a, **k: _KFONT
    pygame.font.get_default_font = lambda: _KFONT
    pygame.font.get_fonts = lambda: ['nanumgothic', 'malgungothic']

HINTS = {
    'NameError': '이름을 찾지 못했어요. 변수·함수 이름의 철자, 대소문자, 따옴표를 빠뜨리지 않았는지 확인해 보세요.',
    'SyntaxError': '파이썬 문법에 맞지 않는 곳이 있어요. 괄호·따옴표 짝, if/for/def 줄 끝의 콜론(:)을 확인해 보세요.',
    'IndentationError': '들여쓰기가 맞지 않아요. 같은 블록은 같은 칸(보통 스페이스 4칸)만큼 들여써야 해요.',
    'TypeError': '자료형이 맞지 않아요. 예: 글자 + 숫자는 안 돼요. int()나 str()로 바꿔 보세요.',
    'ValueError': '값이 알맞지 않아요. 함수에 넣은 값의 개수와 모양을 확인해 보세요.',
    'ZeroDivisionError': '0으로 나눌 수 없어요. 나누는 수가 0이 되는 경우를 if로 먼저 막아 보세요.',
    'IndexError': '리스트 범위를 벗어났어요. 번호는 0부터 시작하고, 마지막 번호는 len() - 1이에요.',
    'KeyError': '없는 키(이름)를 찾았어요. 딕셔너리의 키 철자를 확인해 보세요.',
    'AttributeError': '그 자료에는 그런 기능(메서드)이 없어요. 철자나 자료형을 확인해 보세요.',
    'FileNotFoundError': '파일을 찾지 못했어요. 그림은 편집기 위 [데이터]에 올린 뒤, 올린 이름 그대로 pygame.image.load("이름.png")로 불러와요. 소리 파일은 아직 쓸 수 없어요.',
    'ModuleNotFoundError': '그 모듈이 없어요. 코드 맨 위에 pip install 이름 한 줄을 적고 다시 실행해 보세요.',
}

async def _pg_pip(names):
    import micropip
    for n in names:
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                await micropip.install(n)
            _bridge.write('sys', n + ' 설치했어요\n')
        except BaseException:
            _bridge.write('err', n + ' 은(는) 설치하지 못했어요. 이름과 인터넷 연결을 확인해 주세요. (브라우저에서 설치할 수 없는 패키지일 수도 있어요)\n')

# ---- 쉬어 가는 곳: 브라우저가 화면을 그리고 키보드·마우스를 읽을 틈을 줘요 ----
_last_yield = [_time.perf_counter()]
_targets = {}

async def _breathe(force=False):
    now = _time.perf_counter()
    if force or now - _last_yield[0] > 0.012:
        await asyncio.sleep(0)
        _last_yield[0] = _time.perf_counter()

async def _pg_maybe(v):
    if inspect.isawaitable(v):
        return await v
    return v

async def _pg_tick(clock, *a, **k):
    if not isinstance(clock, pygame.time.Clock):
        return await _pg_maybe(clock.tick(*a, **k))        # 학생이 만든 tick() 메서드
    fps = a[0] if a else k.get('framerate', 0)
    now = _time.perf_counter()
    delay = 0.0
    if fps and fps > 0:
        target = _targets.get(id(clock), now) + 1.0 / fps
        if target < now - 0.25: target = now               # 많이 밀렸으면 따라잡지 않아요
        _targets[id(clock)] = target
        delay = target - now
    await asyncio.sleep(max(0.0, delay))
    _last_yield[0] = _time.perf_counter()
    return clock.tick()

async def _pg_flip(fn, *a, **k):
    r = fn(*a, **k)
    await _breathe()
    return r

async def _pg_event(fn, *a, **k):
    await _breathe()
    return fn(*a, **k)

async def _pg_evwait(fn, *a, **k):
    while True:
        e = pygame.event.poll()
        if e.type != pygame.NOEVENT: return e
        await asyncio.sleep(0.01)
        _last_yield[0] = _time.perf_counter()

async def _pg_wait(ms=0, *a):
    await asyncio.sleep(max(0.0, float(ms) / 1000.0))
    _last_yield[0] = _time.perf_counter()
    return int(ms)

async def _pg_sleep(sec=0):
    await asyncio.sleep(max(0.0, float(sec)))
    _last_yield[0] = _time.perf_counter()

async def _pg_input(prompt=''):
    prompt = '' if prompt is None else str(prompt)
    v = str(await _bridge.ask_input(prompt))
    sys.stdout.write(prompt + v + '\n')
    _last_yield[0] = _time.perf_counter()
    return v

async def _pg_new(cls, *a, **k):
    obj = cls.__new__(cls)
    init = getattr(obj, '_ps_ainit', None)
    if init is not None: await init(*a, **k)
    else: obj.__init__(*a, **k)
    return obj

async def _pg_init_of(sup, *a, **k):
    init = getattr(sup, '_ps_ainit', None)
    if init is not None: return await init(*a, **k)
    return sup.__init__(*a, **k)

_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef, ast.Module)

def _asyncify(tree):
    parent = {}
    for p in ast.walk(tree):
        for c in ast.iter_child_nodes(p):
            parent[c] = p
    def scope(n):
        p = parent.get(n)
        while p is not None and not isinstance(p, _SCOPES):
            p = parent.get(p)
        return p
    sleep_names = {'sleep'} if any(isinstance(n, ast.ImportFrom) and n.module == 'time' and any(a.name == 'sleep' and not a.asname for a in n.names) for n in ast.walk(tree)) else set()
    def point(c):
        f = c.func
        if isinstance(f, ast.Name):
            if f.id == 'input': return 'input'
            if f.id in sleep_names: return 'sleep'
            return None
        if not isinstance(f, ast.Attribute): return None
        a, v = f.attr, f.value
        vn = v.id if isinstance(v, ast.Name) else v.attr if isinstance(v, ast.Attribute) else None
        if a in ('tick', 'tick_busy_loop'): return 'tick'
        if a in ('flip', 'update') and vn == 'display': return 'flip'
        if a in ('get', 'poll', 'pump') and vn == 'event': return 'event'
        if a == 'wait' and vn == 'event': return 'evwait'
        if a in ('wait', 'delay') and vn == 'time' and isinstance(v, ast.Attribute): return 'wait'
        if a == 'sleep' and vn == 'time': return 'sleep'
        return None
    def callee(c):
        f = c.func
        return f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
    def own_yield(fn):
        for n in ast.walk(fn):
            if isinstance(n, (ast.Yield, ast.YieldFrom)) and scope(n) is fn: return True
        return False
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)]
    called = {id(c.func) for c in calls}
    input_vals = {n for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id == 'input' and isinstance(n.ctx, ast.Load) and id(n) not in called}
    if not any(point(c) for c in calls) and not input_vals:
        return tree
    adefs, names, init_classes = set(), set(), set()
    classes = [n for n in ast.walk(tree) if isinstance(n, ast.ClassDef)]
    changed = True
    while changed:
        changed = False
        for c in calls:
            if not (point(c) or callee(c) in names): continue
            sc = scope(c)
            if isinstance(sc, ast.Module) or sc in adefs or isinstance(sc, ast.AsyncFunctionDef): continue
            # 기다릴 수 없는 곳(lambda, 제너레이터, 특별한 메서드)은 그대로 둬요
            if isinstance(sc, (ast.Lambda, ast.ClassDef)) or own_yield(sc): continue
            if sc.name.startswith('__') and sc.name.endswith('__'):
                if sc.name != '__init__' or not isinstance(scope(sc), ast.ClassDef): continue
                cls = scope(sc)
                init_classes.add(cls.name); names.update((cls.name, '__init__'))
            adefs.add(sc); names.add(sc.name); changed = True
        for cd in classes:
            if cd.name in init_classes: continue
            own_init = any(isinstance(b, (ast.FunctionDef, ast.AsyncFunctionDef)) and b.name == '__init__' for b in cd.body)
            if not own_init and any(isinstance(bs, ast.Name) and bs.id in init_classes for bs in cd.bases):
                init_classes.add(cd.name); names.add(cd.name); changed = True
    known = set(dir(builtins))
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and n not in adefs: known.add(n.name)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            for a in n.names: known.add((a.asname or a.name).split('.')[0])
    known -= names
    def maybe_async(c):
        if not names and not input_vals: return False
        f = c.func
        if isinstance(f, ast.Name): return f.id not in known
        return isinstance(f, (ast.Subscript, ast.Call))
    def is_async_ctx(n):
        sc = scope(n)
        return isinstance(sc, (ast.Module, ast.AsyncFunctionDef)) or sc in adefs
    def wrap(c, fn, args, kws):
        call = ast.Call(func=ast.Name(id=fn, ctx=ast.Load()), args=args, keywords=kws)
        return ast.copy_location(ast.Await(value=ast.copy_location(call, c)), c)
    class T(ast.NodeTransformer):
        def visit_FunctionDef(self, node):
            self.generic_visit(node)
            if node in adefs:
                fields = {f: getattr(node, f) for f in node._fields}
                if node.name == '__init__': fields['name'] = '_ps_ainit'
                return ast.copy_location(ast.AsyncFunctionDef(**fields), node)
            return node
        def visit_Call(self, node):
            orig = node
            kind = point(orig)
            self.generic_visit(node)
            if not is_async_ctx(orig): return node
            f = node.func
            if kind == 'input': return wrap(orig, '_pg_input', node.args, node.keywords)
            if kind == 'sleep': return wrap(orig, '_pg_sleep', node.args, node.keywords)
            if kind == 'wait': return wrap(orig, '_pg_wait', node.args, node.keywords)
            if kind == 'tick': return wrap(orig, '_pg_tick', [f.value] + node.args, node.keywords)
            if kind == 'flip': return wrap(orig, '_pg_flip', [f] + node.args, node.keywords)
            if kind == 'event': return wrap(orig, '_pg_event', [f] + node.args, node.keywords)
            if kind == 'evwait': return wrap(orig, '_pg_evwait', [f] + node.args, node.keywords)
            if isinstance(f, ast.Name) and f.id in init_classes:
                return wrap(orig, '_pg_new', [ast.Name(id=f.id, ctx=ast.Load())] + node.args, node.keywords)
            if init_classes and isinstance(f, ast.Attribute) and f.attr == '__init__':
                return wrap(orig, '_pg_init_of', [f.value] + node.args, node.keywords)
            if callee(orig) in names or maybe_async(orig): return wrap(orig, '_pg_maybe', [node], [])
            return node
        def visit_Name(self, node):
            if node in input_vals: return ast.copy_location(ast.Name(id='_pg_input', ctx=ast.Load()), node)
            return node
        def visit_GeneratorExp(self, node):
            self.generic_visit(node)
            if any(isinstance(n, ast.Await) for n in ast.walk(node)):
                return ast.copy_location(ast.ListComp(elt=node.elt, generators=node.generators), node)
            return node
    tree = T().visit(tree)
    ast.fix_missing_locations(tree)
    return tree

def _report(e):
    te = traceback.TracebackException.from_exception(e)
    te.stack = traceback.StackSummary.from_list([f for f in te.stack if f.filename == 'main.py'])
    sys.stderr.write(''.join(te.format()))
    line = None
    if isinstance(e, SyntaxError) and e.filename == 'main.py': line = e.lineno
    elif te.stack: line = te.stack[-1].lineno
    name = type(e).__name__
    hint = HINTS.get(name, '')
    if name == 'error': hint = 'pygame 오류예요. 이 기능은 브라우저 게임 화면에서 쓸 수 없는 것일 수 있어요.'
    return [line, name, hint]

def _no_input(*a, **k):
    raise RuntimeError('이 자리의 input()은 게임 화면에서 쓸 수 없어요. 함수 밖이나 보통 함수 안에서 써 주세요.')

# 반환: None 이면 잘 끝남, 리스트면 [줄 번호, 오류 이름, 도움말]
async def _pg_run(src):
    linecache.cache['main.py'] = (len(src), None, src.splitlines(True), 'main.py')
    try:
        tree = _asyncify(ast.parse(src, 'main.py'))
    except SyntaxError as e:
        return _report(e)
    builtins.input = _no_input
    g = {'__name__': '__main__', '__builtins__': builtins,
         '_pg_tick': _pg_tick, '_pg_flip': _pg_flip, '_pg_event': _pg_event, '_pg_evwait': _pg_evwait, '_pg_wait': _pg_wait,
         '_pg_sleep': _pg_sleep, '_pg_input': _pg_input, '_pg_maybe': _pg_maybe, '_pg_new': _pg_new, '_pg_init_of': _pg_init_of}
    try:
        code = compile(tree, 'main.py', 'exec', flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        r = eval(code, g)
        if inspect.iscoroutine(r):
            await r
    except SystemExit:
        pass
    except BaseException as e:
        return _report(e)
    return None
`;

  return { isGame, start, takePip };
})();
