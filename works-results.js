import { RESULT_MOTION } from './works-match-config.js';
export function createResultsView({ choices, inner, stage, signal, relayout, openWork }) {
  const animations = new Set();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  async function play(el, frames, options) {
    const animation = el.animate(frames, options);
    animations.add(animation);
    try { await animation.finished; } catch { /* 离页时统一取消。 */ }
    animations.delete(animation);
  }
  signal.addEventListener('abort', () => { for (const a of animations) a.cancel(); }, { once: true });
  return {
    async clear() {
      const candidates = [...choices.querySelectorAll('[data-chip-id]')];
      const scale = inner.getBoundingClientRect().width / inner.offsetWidth;
      const distance = Math.max(stage.scrollHeight, stage.clientHeight) / scale + 300;
      await Promise.all(candidates.map(async (el, i) => {
        const transform = getComputedStyle(el).transform;
        const base = transform === 'none' ? '' : transform;
        if (!reduced.matches) await play(el, [
          { transform: `${base} translate(0,0) rotate(0deg)`, opacity: 1 },
          { transform: `${base} translate(${(i % 5 - 2) * 25}px,${distance}px) rotate(${(i % 7 - 3) * 6}deg)`, opacity: 0 },
        ], { duration: RESULT_MOTION.fallMs + (i % 3) * 60, delay: (i % 8) * RESULT_MOTION.staggerMs,
          easing: 'cubic-bezier(.4,0,.8,.4)', fill: 'forwards' });
        el.hidden = true;
      }));
      if (!signal.aborted) { choices.hidden = true; stage.dataset.clearedCount = String(candidates.length); }
    },
    async show(works) {
      if (signal.aborted) return;
      const region = document.createElement('section');
      region.id = 'work-results';
      region.setAttribute('aria-label', '匹配作品');
      region.tabIndex = -1;
      inner.append(region);
      const reveals = works.map((work, i) => {
        const card = document.createElement('a');
        card.className = 'work-result-paper';
        card.dataset.workId = work.id;
        card.href = work.href;
        card.draggable = false;
        card.textContent = work.title;
        card.addEventListener('click', event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const rect = card.getBoundingClientRect();
          void openWork?.(work, event.detail ? { x: event.clientX, y: event.clientY } : {
            x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
          });
        }, { signal });
        card.style.setProperty('--result-color', work.color);
        card.style.setProperty('--result-angle', `${i % 2 ? 1 : -1.2}deg`);
        region.append(card);
        return card;
      });
      const restart = document.createElement('button');
      restart.type = 'button';
      restart.className = 'works-restart';
      restart.textContent = '↻';
      restart.setAttribute('aria-label', '重新拼一句');
      restart.addEventListener('click', () => location.reload(), { signal });
      region.append(restart);
      relayout();
      region.scrollIntoView({ behavior: reduced.matches ? 'instant' : 'smooth', block: 'nearest' });
      region.focus({ preventScroll: true });
      await Promise.all(reveals.map((el, i) => reduced.matches ? Promise.resolve() : play(el, [
        { opacity: 0, translate: '0 22px' }, { opacity: 1, translate: '0 0' },
      ], { duration: RESULT_MOTION.revealMs, delay: i * 80, easing: 'ease-out', fill: 'both' })));
    },
  };
}
