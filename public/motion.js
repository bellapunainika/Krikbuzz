(() => {
  const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const g = () => window.gsap || null;
  const reduced = () => mql.matches || !g();

  let confettiFn = null;
  function getConfetti() {
    if (confettiFn || !window.confetti) return confettiFn;
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return null;
    // useWorker: false keeps canvas-confetti 100% CSP-safe (no blob: worker needed).
    confettiFn = window.confetti.create(canvas, { resize: true, useWorker: false });
    return confettiFn;
  }

  let ballTl = null;
  let scoreTween = null;
  let panelTween = null;
  let pendingSwap = null;
  let prevRuns = null;
  let prevWkts = null;
  let prevOverKey = null;
  let prevOverCount = 0;

  const COLORS_SIX = ['#fbbf24', '#fde047', '#f59e0b', '#f8fafc', '#34d399'];
  const COLORS_FOUR = ['#38bdf8', '#7dd3fc', '#0284c7', '#f8fafc'];
  const COLORS_WICKET = ['#fb7185', '#f43f5e', '#e11d48', '#fecdd3'];
  const COLORS_COIN = ['#fbbf24', '#fde047', '#34d399', '#38bdf8'];

  function resetStumps() {
    const stumps = document.getElementById('stumps');
    const gsap = g();
    if (!stumps || !gsap) return;
    stumps.hidden = true;
    gsap.set(stumps.querySelectorAll('.stump, .bail'), { x: 0, y: 0, rotation: 0, opacity: 1 });
  }

  function cancelBall() {
    if (ballTl) {
      ballTl.kill();
      ballTl = null;
    }
    if (pendingSwap) {
      const fn = pendingSwap;
      pendingSwap = null;
      fn();
    }
    const gsap = g();
    if (!gsap) return;
    const stage = document.getElementById('stage');
    const callout = document.getElementById('callout');
    const flash = document.getElementById('wicket-flash');
    const ballEl = document.getElementById('delivery-ball');
    const striker = document.getElementById('striker');
    const result = document.getElementById('result');
    if (stage) gsap.set(stage, { x: 0, y: 0 });
    if (callout) { callout.hidden = true; gsap.set(callout, { scale: 1, x: 0, y: 0, opacity: 0, rotation: 0 }); }
    if (flash) gsap.set(flash, { opacity: 0 });
    if (ballEl) gsap.set(ballEl, { opacity: 0, x: 0, y: 0, scale: 1 });
    if (striker) gsap.set(striker, { x: 0, opacity: 1, scale: 1 });
    if (result) gsap.set(result, { scale: 1, opacity: 1 });
    resetStumps();
  }

  function fireConfetti(kind) {
    if (reduced()) return;
    const c = getConfetti();
    if (!c) return;
    if (kind === 'six') {
      c({ particleCount: 70, spread: 80, startVelocity: 46, origin: { x: 0.5, y: 0.42 }, colors: COLORS_SIX, ticks: 170 });
      setTimeout(() => {
        if (reduced()) return;
        c({ particleCount: 40, angle: 60, spread: 58, origin: { x: 0.08, y: 0.58 }, colors: COLORS_SIX, ticks: 150 });
        c({ particleCount: 40, angle: 120, spread: 58, origin: { x: 0.92, y: 0.58 }, colors: COLORS_SIX, ticks: 150 });
      }, 160);
    } else if (kind === 'four') {
      c({ particleCount: 46, spread: 68, startVelocity: 38, origin: { x: 0.5, y: 0.44 }, colors: COLORS_FOUR, ticks: 140 });
    } else if (kind === 'wicket') {
      c({ particleCount: 28, spread: 55, startVelocity: 30, origin: { x: 0.5, y: 0.42 }, colors: COLORS_WICKET, ticks: 110 });
    } else if (kind === 'coin') {
      c({ particleCount: 34, spread: 64, startVelocity: 32, origin: { x: 0.72, y: 0.35 }, colors: COLORS_COIN, ticks: 130 });
    }
  }

  function rollScore(runs, wickets, animate) {
    const el = document.getElementById('score');
    if (!el) return;
    if (scoreTween) { scoreTween.kill(); scoreTween = null; }
    if (!animate || reduced() || prevRuns === null || prevWkts === null || (runs === prevRuns && wickets === prevWkts)) {
      el.textContent = `${runs}/${wickets}`;
      prevRuns = runs;
      prevWkts = wickets;
      return;
    }
    // Keep exact new score immediately for screen readers via aria-label while animating digits visually.
    el.setAttribute('aria-label', `${runs} for ${wickets}`);
    const obj = { r: prevRuns, w: prevWkts };
    const gsap = g();
    gsap.fromTo(el, { y: -8, opacity: 0.75 }, { y: 0, opacity: 1, duration: 0.32, ease: 'power2.out' });
    scoreTween = gsap.to(obj, {
      r: runs,
      w: wickets,
      duration: 0.42,
      ease: 'power2.out',
      onUpdate: () => {
        el.textContent = `${Math.round(obj.r)}/${Math.round(obj.w)}`;
      },
      onComplete: () => {
        el.textContent = `${runs}/${wickets}`;
        scoreTween = null;
      },
    });
    prevRuns = runs;
    prevWkts = wickets;
  }

  function popOverBall(overKey, count, animate) {
    const over = document.getElementById('over');
    if (!over) return;
    const isNew = prevOverKey !== null && (overKey !== prevOverKey ? count > 0 : count > prevOverCount);
    prevOverKey = overKey;
    prevOverCount = count;
    if (!animate || !isNew || reduced()) return;
    const lastPill = over.lastElementChild;
    if (!lastPill) return;
    g().fromTo(lastPill,
      { scale: 0.25, opacity: 0 },
      { scale: 1, opacity: 1, duration: 0.4, ease: 'back.out(2.2)' });
  }

  function playBall(ball, { batterChanged, applyFaces }) {
    cancelBall();
    if (reduced()) {
      applyFaces();
      return;
    }
    const gsap = g();
    const stage = document.getElementById('stage');
    const duel = stage?.querySelector('.duel');
    const bowler = document.getElementById('attack');
    const striker = document.getElementById('striker');
    const ballEl = document.getElementById('delivery-ball');
    const result = document.getElementById('result');
    const callout = document.getElementById('callout');
    const flash = document.getElementById('wicket-flash');
    const stumps = document.getElementById('stumps');

    const tl = gsap.timeline({
      onComplete: () => {
        if (ballTl === tl) ballTl = null;
      },
    });
    ballTl = tl;

    // 4. Ball travels from bowler (#attack) to batter (#striker) along a parabolic arc.
    if (duel && bowler && striker && ballEl) {
      const dRect = duel.getBoundingClientRect();
      const bRect = bowler.getBoundingClientRect();
      const sRect = striker.getBoundingClientRect();
      const startX = (bRect.left + bRect.width / 2) - (dRect.left + dRect.width / 2);
      const startY = (bRect.top + bRect.height / 2) - (dRect.top + dRect.height / 2);
      const endX = (sRect.left + sRect.width / 2) - (dRect.left + dRect.width / 2);
      const endY = (sRect.top + sRect.height / 2) - (dRect.top + dRect.height / 2);
      const midX = (startX + endX) / 2;
      const midY = Math.min(startY, endY) - Math.min(48, Math.max(24, dRect.height * 0.24));

      gsap.set(ballEl, { x: startX, y: startY, scale: 0.72, opacity: 1 });
      tl.to(ballEl, { x: midX, y: midY, scale: 1.05, duration: 0.2, ease: 'power1.out' }, 0)
        .to(ballEl, { x: endX, y: endY, scale: 0.92, duration: 0.2, ease: 'power1.in' }, 0.2)
        .to(ballEl, {
          x: ball.runs >= 4 ? endX - 65 : endX - 18,
          y: ball.runs === 6 ? endY - 95 : endY - 12,
          scale: ball.runs === 6 ? 0.55 : 0.75,
          opacity: 0,
          duration: ball.runs >= 4 ? 0.28 : 0.16,
          ease: 'power2.out',
        }, 0.4);
    }

    // Pop the center result badge right as the delivery arrives.
    if (result) {
      tl.fromTo(result,
        { scale: 1.38, opacity: 0.78 },
        { scale: 1, opacity: 1, duration: 0.36, ease: 'back.out(2.1)' }, 0.34);
    }

    // 1. SIX and FOUR: large kinetic text + confetti.
    if ((ball.runs === 6 || ball.runs === 4) && callout) {
      const isSix = ball.runs === 6;
      callout.textContent = isSix ? 'SIX!' : 'FOUR!';
      callout.dataset.kind = isSix ? 'six' : 'four';
      callout.hidden = false;
      tl.fromTo(callout,
        { scale: 0.35, opacity: 0, rotation: isSix ? -9 : -5, y: 18 },
        { scale: 1.08, opacity: 1, rotation: 0, y: 0, duration: 0.28, ease: 'back.out(2.4)' }, 0.34)
        .to(callout, { scale: 1, duration: 0.12 }, 0.62)
        .to(callout, { scale: 1.24, opacity: 0, y: -20, duration: 0.32, ease: 'power2.in' }, isSix ? 1.15 : 0.95)
        .set(callout, { hidden: true });
      tl.call(() => fireConfetti(isSix ? 'six' : 'four'), null, 0.36);
      if (isSix && stage) {
        tl.to(stage, { x: -4, duration: 0.045 }, 0.36)
          .to(stage, { x: 4, duration: 0.045 })
          .to(stage, { x: -2, duration: 0.045 })
          .to(stage, { x: 0, duration: 0.05 });
      }
    }

    // 2. Wicket: stumps shatter, red flash, batter card slides out & new batter slides in.
    if (ball.wicket) {
      if (callout) {
        callout.textContent = 'WICKET!';
        callout.dataset.kind = 'wicket';
        callout.hidden = false;
        tl.fromTo(callout,
          { scale: 0.45, opacity: 0, y: 14 },
          { scale: 1.05, opacity: 1, y: 0, duration: 0.24, ease: 'back.out(2)' }, 0.34)
          .to(callout, { scale: 1.18, opacity: 0, y: -14, duration: 0.32, ease: 'power2.in' }, 1.15)
          .set(callout, { hidden: true });
      }
      if (flash) {
        tl.fromTo(flash, { opacity: 0 }, { opacity: 0.62, duration: 0.12, ease: 'power2.out' }, 0.34)
          .to(flash, { opacity: 0.18, duration: 0.16 }, 0.46)
          .to(flash, { opacity: 0.48, duration: 0.1 }, 0.62)
          .to(flash, { opacity: 0, duration: 0.45, ease: 'power2.out' }, 0.72);
      }
      if (stumps) {
        stumps.hidden = false;
        const [s1, s2, s3] = stumps.querySelectorAll('.stump');
        const [b1, b2] = stumps.querySelectorAll('.bail');
        gsap.set(stumps.querySelectorAll('.stump, .bail'), { x: 0, y: 0, rotation: 0, opacity: 1 });
        if (s1) tl.to(s1, { x: -26, y: -10, rotation: -38, opacity: 0, duration: 0.65, ease: 'power2.out' }, 0.36);
        if (s2) tl.to(s2, { x: 4, y: -22, rotation: 16, opacity: 0, duration: 0.62, ease: 'power2.out' }, 0.36);
        if (s3) tl.to(s3, { x: 28, y: -8, rotation: 42, opacity: 0, duration: 0.68, ease: 'power2.out' }, 0.36);
        if (b1) tl.to(b1, { x: -34, y: -38, rotation: -140, opacity: 0, duration: 0.7, ease: 'power2.out' }, 0.35);
        if (b2) tl.to(b2, { x: 36, y: -42, rotation: 155, opacity: 0, duration: 0.72, ease: 'power2.out' }, 0.35);
        tl.call(resetStumps, null, 1.12);
      }
      if (stage) {
        tl.to(stage, { x: -6, duration: 0.045 }, 0.35)
          .to(stage, { x: 6, duration: 0.045 })
          .to(stage, { x: -4, duration: 0.045 })
          .to(stage, { x: 3, duration: 0.045 })
          .to(stage, { x: 0, duration: 0.05 });
      }
      tl.call(() => fireConfetti('wicket'), null, 0.36);
      if (batterChanged && striker) {
        pendingSwap = applyFaces;
        tl.to(striker, { x: -38, opacity: 0, scale: 0.88, duration: 0.28, ease: 'power2.in' }, 0.42)
          .call(() => {
            if (pendingSwap) { const fn = pendingSwap; pendingSwap = null; fn(); }
          })
          .fromTo(striker, { x: 38, opacity: 0, scale: 0.9 }, { x: 0, opacity: 1, scale: 1, duration: 0.34, ease: 'power2.out' });
      } else {
        applyFaces();
      }
    } else {
      applyFaces();
    }
  }

  // 6. Leaderboard FLIP row sliding + points count-up.
  function captureLeaders() {
    const pos = new Map();
    const pts = new Map();
    document.querySelectorAll('#leaders li[data-uid]').forEach(li => {
      pos.set(li.dataset.uid, li.getBoundingClientRect().top);
      pts.set(li.dataset.uid, Number(li.dataset.pts || 0));
    });
    return { pos, pts };
  }

  function animateLeaders(prev) {
    if (reduced() || !prev || !prev.pos.size) return;
    const gsap = g();
    document.querySelectorAll('#leaders li[data-uid]').forEach(li => {
      const uid = li.dataset.uid;
      const oldTop = prev.pos.get(uid);
      if (oldTop !== undefined) {
        const dy = oldTop - li.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) {
          gsap.fromTo(li, { y: dy }, { y: 0, duration: 0.48, ease: 'power3.out' });
        }
      } else {
        gsap.fromTo(li, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.32, ease: 'power2.out' });
      }
      const oldPts = prev.pts.get(uid) ?? 0;
      const targetPts = Number(li.dataset.pts || 0);
      const ptsEl = li.querySelector('.leader-pts');
      if (ptsEl && targetPts !== oldPts) {
        const obj = { v: oldPts };
        gsap.to(obj, {
          v: targetPts,
          duration: 0.55,
          ease: 'power2.out',
          onUpdate: () => { ptsEl.textContent = `${Math.round(obj.v)} pts`; },
          onComplete: () => { ptsEl.textContent = `${targetPts} pts`; },
        });
      }
    });
  }

  // 7. Pulse bars grow in from midline (green upward, red downward).
  function animatePulseBars() {
    if (reduced()) return;
    const bars = [...document.querySelectorAll('#bars button')];
    if (!bars.length) return;
    const gsap = g();
    bars.forEach((bar, i) => {
      const isLow = bar.classList.contains('low');
      gsap.fromTo(bar,
        { scaleY: 0, opacity: 0.35, transformOrigin: isLow ? 'top center' : 'bottom center' },
        { scaleY: 1, opacity: 1, duration: 0.42, delay: Math.min(i * 0.032, 0.55), ease: 'power2.out' });
    });
  }

  // 8. Smooth panel transitions & live chat pop-ins.
  function enterPanel(section) {
    if (!section || reduced()) return;
    if (panelTween) panelTween.kill();
    panelTween = g().fromTo(section,
      { opacity: 0, y: 12 },
      { opacity: 1, y: 0, duration: 0.26, ease: 'power2.out', clearProps: 'transform' });
  }

  function popIn(node) {
    if (!node || reduced()) return;
    g().fromTo(node,
      { opacity: 0, y: 10, scale: 0.95 },
      { opacity: 1, y: 0, scale: 1, duration: 0.26, ease: 'back.out(1.6)', clearProps: 'transform' });
  }

  // 9. Desktop-only subtle 3D card tilt via gsap.quickTo (disabled on touch & reduced motion).
  function bindTilt() {
    if (!finePointer.matches) return;
    const gsap = g();
    if (!gsap) return;
    const targets = document.querySelectorAll('#stage, .trio-card');
    targets.forEach(card => {
      gsap.set(card, { transformPerspective: 900 });
      const rx = gsap.quickTo(card, 'rotationX', { duration: 0.35, ease: 'power2.out' });
      const ry = gsap.quickTo(card, 'rotationY', { duration: 0.35, ease: 'power2.out' });
      card.addEventListener('pointermove', e => {
        if (reduced() || e.pointerType !== 'mouse') return;
        const rect = card.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width - 0.5;
        const py = (e.clientY - rect.top) / rect.height - 0.5;
        ry(px * 4.5);
        rx(-py * 4.5);
      });
      card.addEventListener('pointerleave', () => {
        rx(0);
        ry(0);
      });
    });
  }

  mql.addEventListener?.('change', () => {
    if (mql.matches) cancelBall();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindTilt, { once: true });
  } else {
    bindTilt();
  }

  window.Motion = {
    playBall,
    cancelBall,
    rollScore,
    popOverBall,
    captureLeaders,
    animateLeaders,
    animatePulseBars,
    enterPanel,
    popIn,
    fireConfetti,
    reduced,
  };
})();
