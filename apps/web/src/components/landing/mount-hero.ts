/**
 * Behaviour of the hero object: replays the mechanism on the sample statement
 * (cut at %%EOF, the 8 rolls back to a 3, findings pin, the balance is re-added)
 * and lets the visitor drag the revision playhead. Returns a cleanup function.
 */
export function mountHero(root: HTMLElement, facts: { eof: [number, number]; size: number }): () => void {
  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wb = $('object'), rail = $('rail'), track = $('track'), ph = $('ph');
  const EOF = facts.eof, SIZE = facts.size;
  const disposers: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K | string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
    t.addEventListener(type, fn as EventListener, opts);
    disposers.push(() => t.removeEventListener(type, fn as EventListener, opts));
  };

  function buildRoll(el: HTMLElement, d: number) {
    const col = document.createElement('span');
    col.className = 'col';
    for (let k = 0; k < 10; k++) {
      const s = document.createElement('span');
      s.textContent = String(k);
      col.appendChild(s);
    }
    el.appendChild(col);
    el.dataset.v = String(d);
    col.style.transform = `translateY(${-d * 1.3}em)`;
  }
  function roll(el: HTMLElement, d: number) {
    el.dataset.v = String(d);
    (el.firstChild as HTMLElement).style.transform = `translateY(${-d * 1.3}em)`;
  }
  const cr0 = $('cr0'), cr1 = $('cr1'), sum0 = $('sum0');
  buildRoll(cr0, 8);
  buildRoll(cr1, 8);
  buildRoll(sum0, 9);

  let railH = 0;
  const frac = (b: number) => b / SIZE;
  let rev = 1;
  function placePh(r: number, instant?: boolean) {
    const y = r === 0 ? frac(EOF[0]) * railH : railH;
    if (instant) {
      ph.style.transition = 'none';
      ph.style.top = y + 'px';
      void ph.offsetWidth;
      ph.style.transition = '';
    } else ph.style.top = y + 'px';
  }
  function placeRail() {
    railH = track.getBoundingClientRect().height;
    const y0 = frac(EOF[0]) * railH, y1 = railH;
    $('s1').style.height = y0 + 'px';
    $('s2').style.height = y1 - y0 + 'px';
    $('upd').style.height = y1 - y0 + 'px';
    $('k0').style.top = y0 + 'px';
    $('k1').style.top = y1 - 1 + 'px';
    $('e0').style.top = y0 + 'px';
    $('e1').style.top = y1 + 'px';
    $('lab0').style.top = y0 / 2 + 'px';
    $('lab1').style.top = y0 + (y1 - y0) / 2 + 'px';
    placePh(rev, true);
  }

  const timers: number[] = [];
  const later = (t: number, fn: () => void) => timers.push(window.setTimeout(fn, t));
  function setRev(r: number, opts: { force?: boolean; fromDrag?: boolean; instant?: boolean } = {}) {
    if (r === rev && !opts.force) return;
    rev = r;
    wb.dataset.rev = String(r);
    rail.setAttribute('aria-valuenow', String(r));
    rail.setAttribute('aria-valuetext', 'revision ' + r);
    if (!opts.fromDrag) placePh(r, opts.instant);
    track.classList.toggle('dim', r === 0);
    $('e0').classList.toggle('at', r === 0);
    $('e1').classList.toggle('at', r === 1);
    $('revName').textContent = r === 0 ? 'Revision 0 of 2 · recovered' : 'Revision 1 of 2';
    $('revBytes').textContent = r === 0 ? `bytes 0–${EOF[0].toLocaleString('en-US')}` : `bytes 0–${EOF[1].toLocaleString('en-US')}`;
    const delay = opts.instant || opts.fromDrag ? 0 : 620;
    later(delay, () => {
      roll(cr0, r === 0 ? 3 : 8);
      $('credit').classList.toggle('flag', r === 0 || wb.classList.contains('f2'));
      if ($('redo').classList.contains('open')) reAdd(r);
    });
  }
  function reAdd(r: number) {
    roll(cr1, r === 0 ? 3 : 8);
    later(140, () => roll(sum0, r === 0 ? 4 : 9));
    const bad = r === 1;
    $('redo').classList.toggle('bad', bad);
    $('stOk').classList.toggle('on', !bad);
    $('stNo').classList.toggle('on', bad);
    if (!bad) $('redo').classList.remove('f3');
  }
  const fcount = $('fcount');
  function pin(n: number, onState: boolean) {
    wb.classList.toggle('f' + n, onState);
    $('fi' + n).classList.toggle('on', onState);
    if (n === 2) {
      $('chipF2').classList.toggle('on', onState);
      $('leadF2').classList.toggle('on', onState);
      $('credit').classList.toggle('flag', onState || rev === 0);
    }
    if (n === 3) $('redo').classList.toggle('f3', onState);
    fcount.textContent = [1, 2, 3, 4].filter((k) => wb.classList.contains('f' + k)).length + ' of 4';
  }
  function openRedo(o: boolean) {
    $('redo').classList.toggle('open', o);
    if (o) reAdd(rev);
  }

  let loop: number[] = [];
  let paused = false;
  let resumeT = 0;
  const at = (t: number, fn: () => void) => loop.push(window.setTimeout(fn, t));
  const clearLoop = () => {
    loop.forEach(clearTimeout);
    loop = [];
  };
  function reset() {
    [1, 2, 3, 4].forEach((n) => pin(n, false));
    openRedo(false);
    wb.classList.remove('ev');
    setRev(1, { instant: true, force: true });
  }
  function run() {
    clearLoop();
    if (paused) return;
    reset();
    at(700, () => pin(1, true));
    at(1500, () => setRev(0));
    at(2650, () => pin(2, true));
    at(3400, () => openRedo(true));
    at(4700, () => setRev(1));
    at(5700, () => pin(3, true));
    at(6400, () => pin(4, true));
    at(7100, () => wb.classList.add('ev'));
    at(10400, run);
  }
  function keyFrame() {
    [1, 2, 3, 4].forEach((n) => pin(n, true));
    setRev(1, { instant: true, force: true });
    openRedo(true);
    reAdd(1);
    $('redo').classList.add('f3');
    wb.classList.add('ev');
  }

  let dragging = false;
  function yToRev(clientY: number) {
    const r = track.getBoundingClientRect();
    const y = Math.max(frac(EOF[0]) * r.height, Math.min(r.height, clientY - r.top));
    ph.style.top = y + 'px';
    const mid = (frac(EOF[0]) * r.height + r.height) / 2;
    return y < mid ? 0 : 1;
  }
  const hold = () => {
    paused = true;
    clearLoop();
    clearTimeout(resumeT);
  };
  const release = () => {
    clearTimeout(resumeT);
    resumeT = window.setTimeout(() => {
      paused = false;
      run();
    }, 5000);
  };
  on(rail, 'pointerdown', (e: PointerEvent) => {
    hold();
    dragging = true;
    rail.classList.add('drag');
    rail.setPointerCapture(e.pointerId);
    if (!wb.classList.contains('f2')) {
      pin(1, true);
      pin(2, true);
      openRedo(true);
    }
    const r = yToRev(e.clientY);
    if (r !== rev) setRev(r, { fromDrag: true });
  });
  on(rail, 'pointermove', (e: PointerEvent) => {
    if (!dragging) return;
    const r = yToRev(e.clientY);
    if (r !== rev) setRev(r, { fromDrag: true });
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    rail.classList.remove('drag');
    placePh(rev);
    if (rev === 1) pin(3, true);
    release();
  };
  on(rail, 'pointerup', end);
  on(rail, 'pointercancel', end);
  on(rail, 'keydown', (e: KeyboardEvent) => {
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    hold();
    pin(1, true);
    pin(2, true);
    openRedo(true);
    setRev(e.key === 'ArrowUp' ? 0 : 1);
    if (rev === 1) later(700, () => pin(3, true));
    release();
  });
  on($('mrail'), 'pointerdown', (e: PointerEvent) => {
    const r = $('mtrack').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    hold();
    pin(1, true);
    pin(2, true);
    openRedo(true);
    setRev(x < 0.9 ? 0 : 1);
    if (rev === 1) later(700, () => pin(3, true));
    release();
  });

  const targets: Record<number, () => HTMLElement[]> = { 1: () => [$('upd')], 2: () => [$('credit')], 3: () => [$('bal')], 4: () => [$('lab1')] };
  root.querySelectorAll<HTMLElement>('.fi').forEach((fi) => {
    const n = Number(fi.dataset.f);
    on(fi, 'mouseenter', () => targets[n]!().forEach((el) => el.classList.add('hl')));
    on(fi, 'mouseleave', () => targets[n]!().forEach((el) => el.classList.remove('hl')));
  });

  let raf = 0;
  if (!reduce && matchMedia('(pointer:fine)').matches) {
    on(window, 'pointermove', (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = wb.getBoundingClientRect();
        const cx = (e.clientX - r.left) / r.width, cy = (e.clientY - r.top) / r.height;
        const nx = Math.max(-1, Math.min(1, cx * 2 - 1)), ny = Math.max(-1, Math.min(1, cy * 2 - 1));
        wb.style.setProperty('--ry', (nx * 1.6).toFixed(2) + 'deg');
        wb.style.setProperty('--rx', (-ny * 1.2).toFixed(2) + 'deg');
        wb.style.setProperty('--mx', (cx * 100).toFixed(1) + '%');
        wb.style.setProperty('--my', (cy * 100).toFixed(1) + '%');
      });
    });
  }

  const hero = $('hero'), copy = $('copy'), stage = $('stage');
  const nav = root.querySelector<HTMLElement>('.nav')!;
  function layout() {
    const vw = innerWidth, vh = innerHeight;
    if (vw <= 860) {
      copy.style.top = '';
      copy.style.transform = '';
      stage.style.top = '';
      hero.style.height = '';
      wb.style.removeProperty('--H');
      requestAnimationFrame(placeRail);
      return;
    }
    const navB = nav.offsetTop + nav.offsetHeight;
    const h = copy.offsetHeight;
    let top = vh * 0.39 - h / 2;
    top = Math.max(top, navB + 96);
    copy.style.transform = 'none';
    copy.style.top = top + 'px';
    const objTop = top + h + 34;
    const H = Math.max(318, Math.min(440, vh - objTop - 22));
    stage.style.top = objTop + 'px';
    wb.style.setProperty('--H', H + 'px');
    hero.style.height = Math.max(vh, objTop + H + 36) + 'px';
    requestAnimationFrame(placeRail);
  }
  let rt = 0;
  on(window, 'resize', () => {
    clearTimeout(rt);
    rt = window.setTimeout(layout, 60);
  });
  void (document.fonts ? document.fonts.ready : Promise.resolve()).then(layout);
  layout();
  if (reduce) keyFrame();
  else later(900, run);

  return () => {
    clearLoop();
    timers.forEach(clearTimeout);
    clearTimeout(resumeT);
    clearTimeout(rt);
    cancelAnimationFrame(raf);
    disposers.forEach((d) => d());
  };
}
