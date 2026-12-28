import { paperSound } from './paper-sound.js';
// No screenshot service: two frozen DOM copies share exactly the same tear geometry.
// A single top-level controller loads real pages in one replaceable, same-origin frame.
(() => {
  if (window.PaperNavigation) return;
  const owner = window.parent !== window && window.parent.PaperNavigation;
  let pointer = { x: innerWidth / 2, y: innerHeight / 3 };
  document.addEventListener('click', event => {
    if (event.detail) pointer = { x: event.clientX, y: event.clientY };
  }, true);
  const controller = owner || createController();
  window.PaperNavigation = {
    navigate(href, point = pointer) {
      return controller.navigate(new URL(href, document.baseURI).href, point);
    },
    navigateAfterLoad(href, point = pointer, beforeTear) {
      return controller.navigate(new URL(href, document.baseURI).href, point, true, {
        waitForPage: true, beforeTear,
      });
    },
    direct(href, beforeReveal) {
      return controller.direct(new URL(href, document.baseURI).href, beforeReveal);
    },
    get busy() { return controller.busy; },
  };
  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-tear-href]');
    if (!trigger || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = trigger.getBoundingClientRect();
    window.PaperNavigation.navigate(trigger.dataset.tearHref, event.detail ? pointer : {
      x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
    });
  }, true);
  document.addEventListener('keydown', event => {
    const trigger = event.target.closest?.('[data-tear-href]');
    if (trigger && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      trigger.click();
    }
  });
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute('download') ||
        (link.target && link.target !== '_self') || link.hasAttribute('data-no-tear')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
    if (url.pathname === location.pathname && url.search === location.search) return;
    event.preventDefault();
    window.PaperNavigation.navigate(url.href, event.detail ? pointer : {
      x: link.getBoundingClientRect().left + link.offsetWidth / 2,
      y: link.getBoundingClientRect().top + link.offsetHeight / 2,
    });
  });

  function createController() {
    let activeFrame = null;
    let busy = false;
    let currentURL = location.href;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const style = document.createElement('style');
    style.textContent = `
      .page-tear-frame{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;border:0!important;margin:0!important;z-index:2147483644!important;background:#ece6da}
      .page-tear-overlay{position:fixed!important;inset:0!important;z-index:2147483646!important;overflow:hidden;isolation:isolate;pointer-events:auto;cursor:progress}
      .page-tear-half{position:absolute;inset:0;transform-origin:50% 35%;will-change:transform}
      .page-tear-paper,.page-tear-image{position:absolute;inset:0;overflow:hidden}
      .page-tear-paper{background:#fffdf7}
      .page-tear-rim{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;clip-path:inset(0 0 100% 0)}
      .page-tear-status{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:10px 16px;border-radius:3px;background:#fffdf7;color:#30231f;font:14px/1.4 system-ui;box-shadow:0 4px 18px #0003;z-index:2147483647}
    `;
    document.head.append(style);
    history.replaceState({ ...history.state, paperURL: currentURL }, '', currentURL);
    addEventListener('popstate', () => {
      const target = location.href;
      if (busy) { history.replaceState({ paperURL: currentURL }, '', currentURL); return; }
      void navigate(target, { x: innerWidth / 2, y: innerHeight / 3 }, false);
    });
    return { navigate, direct: (href, beforeReveal) =>
      navigate(href, pointer, true, { direct: true, beforeReveal }), get busy() { return busy; } };

    async function navigate(href, point, push = true, options = {}) {
      const target = new URL(href, currentURL);
      if (busy || target.href === currentURL) return false;
      if (target.origin !== location.origin || !/^https?:$/.test(target.protocol)) {
        location.assign(target.href); return false;
      }
      paperSound.unlock();
      busy = true;
      document.querySelectorAll('.page-tear-status').forEach(el => el.remove());
      const source = activeFrame?.contentDocument || document;
      const oldFrame = activeFrame;
      const oldChildren = [...document.body.children];
      let overlay, incoming, notice, timer;
      const snapshotFonts = [];
      const restoreInert = source.body.inert;
      try {
        const beginTear = () => {
          // Snapshot fonts render in this document, even when the source lives in an iframe.
          if (!options.direct && !reducedMotion.matches && source !== document) {
            for (const face of source.fonts) {
              if (face.status === 'loaded' && !document.fonts.has(face)) {
                document.fonts.add(face);
                snapshotFonts.push(face);
              }
            }
          }
          overlay = options.direct || reducedMotion.matches ? null : makeOverlay(source, point);
          source.body.inert = true;
          if (overlay) document.body.append(overlay);
        };
        if (!options.waitForPage) beginTear();
        incoming = document.createElement('iframe');
        if (options.direct) {
          incoming.name = 'paper-direct-pending';
          incoming.style.background = '#2f1816';
        }
        incoming.className = 'page-tear-frame';
        incoming.title = '页面内容';
        incoming.style.setProperty('visibility', 'hidden', 'important');
        incoming.inert = true;
        // Register load before navigation; replace avoids adding iframe history entries.
        const loaded = new Promise((resolve, reject) => {
          incoming.addEventListener('load', () => {
            try {
              if (incoming.contentWindow.location.href !== 'about:blank') resolve();
            } catch { reject(new Error('页面加载失败或跳转到站外')); }
          });
          incoming.addEventListener('error', () => reject(new Error('页面加载失败')), { once: true });
        });
        document.body.append(incoming);
        incoming.contentWindow.location.replace(target.href);
        const prepared = (async () => {
          await loaded;
          const nextDoc = incoming.contentDocument;
          if (!nextDoc?.body || !nextDoc.defaultView.PaperNavigation) throw new Error('目标页面未就绪');
          // Decode visible images; lazy images below the fold never hold navigation open.
          await Promise.all([nextDoc.fonts.ready, ...[...nextDoc.images]
            .filter(img => img.loading !== 'lazy' || img.getBoundingClientRect().top < innerHeight)
            .map(img => img.decode().catch(() => {}))]);
        })();
        const withDeadline = Promise.race([prepared, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('页面加载超时')), 20000);
        })]);
        if (options.waitForPage) {
          // A result click keeps its live, enlarged eye orbiting during preload.
          // Stop the eye and capture the source only after the destination is ready.
          await withDeadline;
          await options.beforeTear?.();
          beginTear();
          if (overlay) {
            await drawSeam(overlay, 0, .5);
            await drawSeam(overlay, .5, 1);
          }
        } else {
          // Loading and tearing proceed together; wait at the middle if needed.
          const rip = overlay ? drawSeam(overlay, 0, .5) : Promise.resolve();
          await withDeadline;
          await rip;
        }
        clearTimeout(timer);
        incoming.title = incoming.contentDocument.title || '页面内容';
        if (options.beforeReveal) await options.beforeReveal(incoming.contentDocument);
        incoming.style.removeProperty('visibility');
        await nextPaint();
        if (overlay) {
          await drawSeam(overlay, .5, 1);
          await flyApart(overlay);
        }
        activeFrame = incoming;
        incoming.inert = false;
        document.title = incoming.contentDocument.title;
        currentURL = target.href;
        if (push) history.pushState({ paperURL: currentURL }, '', currentURL);
        else history.replaceState({ paperURL: currentURL }, '', currentURL);
        if (oldFrame) oldFrame.remove();
        else oldChildren.forEach(child => child.remove());
        incoming.contentWindow.focus();
        incoming.contentDocument.body.setAttribute('tabindex', '-1');
        const scrollTarget = incoming.contentDocument.querySelector('[data-page-scroll]') || incoming.contentDocument.body;
        scrollTarget.setAttribute('tabindex', '-1');
        scrollTarget.focus({ preventScroll: true });
        incoming.contentWindow.dispatchEvent(new Event('page-navigation-ready'));
        return true;
      } catch (error) {
        incoming?.remove();
        source.body.inert = restoreInert;
        if (!push) history.replaceState({ paperURL: currentURL }, '', currentURL);
        source.defaultView.__wLocked = false;
        console.warn('[page-tear]', error);
        notice?.remove();
        notice = document.createElement('div');
        notice.className = 'page-tear-status';
        notice.setAttribute('role', 'alert');
        notice.textContent = '下一页暂时无法打开，请重试。';
        document.body.append(notice);
        setTimeout(() => notice.remove(), 4000);
        return false;
      } finally {
        clearTimeout(timer);
        overlay?.remove();
        snapshotFonts.forEach(face => document.fonts.delete(face));
        // The controller's shell must remain interactive when its original body was frozen.
        document.body.inert = false;
        busy = false;
      }
    }

    function makeOverlay(source, point) {
      const w = innerWidth, h = innerHeight;
      const x = Math.max(24, Math.min(w - 24, point.x));
      // Shared deep irregular bites and fine torn teeth on the two matching halves.
      const anchors = [];
      for (let y = -30; y < h + 70; y += 28 + Math.random() * 48) {
        const drift = Math.sin((y - point.y) / 145) * 14;
        const bite = Math.random() < .4 ? (Math.random() < .5 ? -1 : 1) * (18 + Math.random() * 24) : 0;
        anchors.push([Math.max(8, Math.min(w - 8, x + drift + (Math.random() - .5) * 24 + bite)), y]);
      }
      anchors.push([x + (Math.random() - .5) * 18, h + 100]);
      const spine = [];
      for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i], b = anchors[i + 1];
        const steps = Math.max(2, Math.ceil((b[1] - a[1]) / (5 + Math.random() * 6)));
        for (let j = 0; j < steps; j++) {
          const t = j / steps;
          spine.push([a[0] + (b[0] - a[0]) * t + (Math.random() - .5) * 8, a[1] + (b[1] - a[1]) * t]);
        }
      }
      spine.push(anchors.at(-1));
      const polygon = (side, points = spine) => {
        const edge = points.map(([px, py]) => `${px}px ${py}px`);
        return `polygon(${side === 'left' ? ['0px -100px', ...edge, `0px ${h + 120}px`] :
          [`${w}px -100px`, `${w}px ${h + 120}px`, ...edge.reverse()]})`;
      };
      const overlay = document.createElement('div');
      overlay.className = 'page-tear-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      const frozen = freezePage(source);
      for (const side of ['left', 'right']) {
        const sign = side === 'left' ? -1 : 1;
        const peeled = spine.map(([px, py]) => [
          px + sign * (2 + Math.random() ** 1.8 * 16 + (Math.sin(py / 39) + 1) * 2), py,
        ]);
        const half = document.createElement('div');
        half.className = 'page-tear-half';
        half.dataset.side = side;
        const paper = document.createElement('div');
        paper.className = 'page-tear-paper';
        paper.style.clipPath = polygon(side);
        const image = document.createElement('div');
        image.className = 'page-tear-image';
        image.style.clipPath = polygon(side);
        image.dataset.openClip = polygon(side, peeled);
        // Only the upper half has peeled back while loading. Taper the opening
        // into the middle so the untouched lower half stays visibly joined.
        image.dataset.halfClip = polygon(side, spine.map(([px, py], i) => {
          const amount = Math.max(0, Math.min(1, (h * .5 - py) / 40));
          return [px + (peeled[i][0] - px) * amount, py];
        }));
        const shadow = image.attachShadow({ mode: 'open' });
        const copy = frozen.cloneNode(true);
        // cloneNode does not copy canvas backing stores.
        frozen.querySelectorAll('canvas').forEach((canvas, i) => {
          if (canvas.width && canvas.height) copy.querySelectorAll('canvas')[i].getContext('2d').drawImage(canvas, 0, 0);
        });
        shadow.append(copy);
        half.append(paper, image, makePaperRim(spine, peeled, sign, w, h));
        overlay.append(half);
      }
      // Restore nested scroll positions once the snapshot is connected to the document.
      requestAnimationFrame(() => overlay.querySelectorAll('.page-tear-image').forEach(image => {
        image.shadowRoot.querySelectorAll('[data-frozen-scroll]').forEach(el => {
          const [left, top] = el.dataset.frozenScroll.split(',').map(Number);
          el.scrollTo(left, top);
        });
      }));
      return overlay;
    }

    function makePaperRim(spine, peeled, sign, w, h) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.classList.add('page-tear-rim');
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      const path = (points, color, className) => {
        const patch = document.createElementNS(ns, 'path');
        patch.setAttribute('d', points.map(([x,y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + 'Z');
        patch.setAttribute('fill', color);
        if (className) patch.classList.add(className);
        svg.append(patch);
      };
      // One continuous paper-colored ribbon: uneven geometry without colored facets
      // or antialiased seams between separate little paper patches.
      path([...spine, ...peeled.toReversed()], '#fffdf7', 'page-tear-ply');
      for (let i = 1; i < spine.length - 1; i++) {
        const [x,y] = spine[i];
        for (let f = 0; f < (Math.random() < .3 ? 3 : 1); f++) {
          const length = 2 + Math.random() ** 1.5 * 12;
          const dy = (Math.random() - .5) * 13;
          const fiber = document.createElementNS(ns, 'path');
          fiber.classList.add('page-tear-fiber');
          fiber.setAttribute('d', `M${x + sign * 2},${y}q${-sign * length * .6},${dy * .2} ${-sign * length},${dy}`);
          fiber.setAttribute('fill', 'none');
          fiber.setAttribute('stroke', '#fffdf7');
          fiber.setAttribute('stroke-width', `${.3 + Math.random() * .7}`);
          fiber.setAttribute('opacity', `${.3 + Math.random() * .5}`);
          svg.append(fiber);
        }
      }
      return svg;
    }

    function freezePage(source) {
      const win = source.defaultView;
      const root = document.createElement('div');
      const clone = source.documentElement.cloneNode(true);
      const originals = [source.documentElement, ...source.documentElement.querySelectorAll('*')];
      const copies = [clone, ...clone.querySelectorAll('*')];
      originals.forEach((original, i) => {
        const copy = copies[i];
        if (!(original instanceof win.Element)) return;
        const cs = win.getComputedStyle(original);
        for (const prop of cs) copy.style?.setProperty(prop, cs.getPropertyValue(prop));
        copy.style?.setProperty('animation', 'none', 'important');
        copy.style?.setProperty('transition', 'none', 'important');
        copy.removeAttribute('autofocus');
        for (const attr of [...copy.attributes]) if (attr.name.startsWith('on')) copy.removeAttribute(attr.name);
        if (original.tagName === 'CANVAS' || original.tagName === 'VIDEO') {
          const canvas = document.createElement('canvas');
          canvas.width = original.width || original.videoWidth || original.clientWidth;
          canvas.height = original.height || original.videoHeight || original.clientHeight;
          canvas.style.cssText = copy.style.cssText;
          try { canvas.getContext('2d').drawImage(original, 0, 0, canvas.width, canvas.height); } catch {}
          copy.replaceWith(canvas);
        } else if (original.tagName === 'IMG') {
          copy.removeAttribute('srcset');
          copy.src = original.currentSrc || original.src;
        } else if (original.tagName === 'INPUT') copy.setAttribute('value', original.value);
        else if (original.tagName === 'TEXTAREA') copy.textContent = original.value;
        if (original.scrollTop || original.scrollLeft) {
          copy.dataset.frozenScroll = `${original.scrollLeft},${original.scrollTop}`;
        }
      });
      // Preserve author CSS for pseudo elements and font faces, but never run cloned scripts.
      clone.querySelectorAll('script,iframe,audio,base,.page-tear-frame,.page-tear-overlay,.page-tear-status').forEach(el => el.remove());
      clone.querySelectorAll('link[href]').forEach(link => link.href = new URL(link.getAttribute('href'), source.baseURI).href);
      const freeze = document.createElement('style');
      freeze.textContent = `
        *,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scrollbar-width:none!important}
        *::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}
      `;
      root.style.cssText = `position:absolute;inset:0;overflow:hidden;pointer-events:none;width:${innerWidth}px;height:${innerHeight}px`;
      clone.style.setProperty('width', `${innerWidth}px`);
      clone.style.setProperty('height', `${innerHeight}px`);
      // A snapshot is a clipped viewport, not another visible scrollable document.
      // overflow:hidden still allows restoring scrollTo() on long-page snapshots.
      clone.style.setProperty('overflow', 'hidden', 'important');
      clone.style.setProperty('scrollbar-width', 'none', 'important');
      clone.dataset.frozenScroll = `${win.scrollX},${win.scrollY}`;
      root.append(freeze, clone);
      return root;
    }

    async function drawSeam(overlay, from, to) {
      const clip = progress => `inset(-20px -24px ${progress === 1 ? '-20px' : `${(1 - progress) * 100}%`} -24px)`;
      overlay.dataset.tearState = from === 0 ? 'tearing' : 'finishing';
      void paperSound.play({ duration: .24 });
      await Promise.all([...overlay.querySelectorAll('.page-tear-rim')].map(async rim => {
        const animation = rim.animate([
          { clipPath: clip(from) }, { clipPath: clip(to) },
        ], { duration: 240, easing: 'cubic-bezier(.36,0,.25,1)', fill: 'forwards' });
        try {
          await animation.finished;
          rim.style.clipPath = clip(to);
        } finally { animation.cancel(); }
      }));
      overlay.querySelectorAll('.page-tear-image').forEach(image => {
        image.style.clipPath = to === 1 ? image.dataset.openClip : image.dataset.halfClip;
      });
      overlay.dataset.tearState = to === .5 ? 'waiting' : 'torn';
    }

    async function flyApart(overlay) {
      await Promise.all([...overlay.querySelectorAll('.page-tear-half')].map(half => {
        const sign = half.dataset.side === 'left' ? -1 : 1;
        // Shadows belong to the departing sheets, not the still-joined white seam.
        half.style.filter = 'drop-shadow(0 12px 18px #0004)';
        return half.animate([
          { transform: 'translate(0,0) rotate(0deg)' },
          { transform: `translate(${sign * 18}px,2px) rotate(${sign * 1.3}deg)`, offset: .16 },
          { transform: `translate(${sign * (innerWidth + innerHeight * .35)}px,${innerHeight * .12}px) rotate(${sign * (12 + Math.random() * 5)}deg)` },
        ], { duration: 850, easing: 'cubic-bezier(.55,.02,.3,1)', fill: 'forwards' }).finished;
      }));
    }
  }
})();
