import { matchWorks, triggersMatch } from './works-matcher.js';
import { createEyeMotion } from './works-eye-motion.js';
import { createResultsView } from './works-results.js';

export function createMatchingFlow({ stage, eye, choices, track, inner, signal, relayout, announce, lock, compute = matchWorks }) {
  const motion = createEyeMotion(eye, { signal });
  const view = createResultsView({ choices, inner, stage, signal, relayout, openWork });
  let state = 'editing', generation = 0;
  function setState(value) { state = value; stage.dataset.matchState = value; }
  function openWork(work, point) {
    if (state !== 'results' || signal.aborted || !window.PaperNavigation) return;
    const run = ++generation;
    setState('opening');
    stage.setAttribute('aria-busy', 'true');
    const orbit = motion.start();
    void window.PaperNavigation.navigateAfterLoad(work.href, point, async () => {
      await orbit;
      await motion.stop();
    }).then(async opened => {
      if (opened || signal.aborted || run !== generation) return;
      await orbit;
      await motion.stop();
      if (signal.aborted || run !== generation) return;
      motion.resume();
      setState('results');
      stage.setAttribute('aria-busy', 'false');
    });
  }
  setState('editing');
  signal.addEventListener('abort', () => { generation++; }, { once: true });
  return {
    get editing() { return state === 'editing' && !signal.aborted; },
    placed(chip, sentence) {
      if (state !== 'editing' || signal.aborted || !triggersMatch(chip)) return;
      const run = ++generation;
      // 同步锁定。后续异步计算或动画都不能让第二个标点再次触发。
      setState('matching'); lock(); track.inert = true; choices.inert = true;
      stage.setAttribute('aria-busy', 'true');
      announce('正在为这句话寻找作品。');
      const snapshot = sentence.map(item => ({ ...item }));
      const minimum = motion.start();
      const calculated = Promise.resolve().then(() => compute(snapshot)).catch(() => matchWorks(snapshot));
      void (async () => {
        const [match] = await Promise.all([calculated, minimum]);
        if (signal.aborted || run !== generation) return;
        setState('clearing');
        await view.clear();
        if (signal.aborted || run !== generation) return;
        await motion.stop();
        if (signal.aborted || run !== generation) return;
        motion.resume();
        setState('results'); stage.setAttribute('aria-busy', 'false');
        await view.show(match.results);
        if (!signal.aborted) announce(`找到 ${match.results.length} 件作品。点击作品名称纸片查看。`);
      })();
    },
  };
}
