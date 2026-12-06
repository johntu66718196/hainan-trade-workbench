(() => {
  'use strict';

  const duration = 20;
  const handoff = 19;
  const url = new URL(location.href);
  // A shared link may carry arbitrary campaign parameters. Only the site's own
  // destinations take precedence over the homepage opening.
  const destinations = ['assessLead', 'bid', 'cases', 'classroom', 'coach', 'evolution', 'fromOrder',
    'hs', 'journey', 'lesson', 'lookup', 'order', 'procurement', 'resume', 'studio', 'trade'];
  function isHomepage(address) {
    return !address.hash && !destinations.some(key => address.searchParams.has(key));
  }
  const directHome = isHomepage(url);
  if (directHome) document.documentElement.dataset.openingPending = '';

  document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.getElementById('opening-film');
    const video = document.getElementById('opening-video');
    const host = document.getElementById('opening-adaptive');
    const replay = document.getElementById('opening-replay');
    const sound = document.getElementById('opening-sound');
    const skip = document.getElementById('opening-skip');
    const adaptive = window.HainanOpeningAdaptive;
    const recordedRatio = matchMedia('(min-aspect-ratio: 173/100) and (max-aspect-ratio: 183/100)');
    const soundLabel = document.createElement('span');
    soundLabel.className = 'opening-sound-label';
    soundLabel.textContent = '开启声音';
    sound.append(soundLabel);
    let run;

    function setSound(state, muted, blocked = false) {
      state.media.muted = muted;
      state.soundBlocked = blocked;
      sound.setAttribute('aria-pressed', String(!muted));
      sound.setAttribute('aria-label', muted ? '开启声音' : '关闭声音');
      sound.title = muted ? '开启声音' : '关闭声音';
    }

    function elapsed(state, now = performance.now()) {
      return state.elapsed + (state.startedAt === null ? 0 : Math.max(0, now - state.startedAt) / 1000);
    }

    function syncMedia(state) {
      const {media} = state;
      const t = elapsed(state);
      if (Number.isFinite(media.duration) && Math.abs(media.currentTime - t) > .22) {
        media.currentTime = Math.max(0, Math.min(t, media.duration - .02));
      }
    }

    function liveHome() {
      if (!run) return;
      const {media, focus, frame, mounted} = run;
      run = null;
      cancelAnimationFrame(frame);
      media.pause();
      media.removeAttribute('src');
      media.load();
      if (mounted) adaptive.destroy();
      dialog.close();
      dialog.style.removeProperty('opacity');
      delete dialog.dataset.handoff;
      delete dialog.dataset.recorded;
      if (focus?.isConnected) focus.focus({preventScroll: true});
    }

    function draw(now) {
      const state = run;
      if (!state || state.startedAt === null || document.hidden) return;
      const t = elapsed(state, now);
      if (t >= duration) { liveHome(); return; }

      // The original export ends on an older homepage. Its last clean harbor
      // frame fades into the live page already behind the dialog.
      if (t >= handoff) {
        dialog.dataset.handoff = '';
        const phase = (t - handoff) / (duration - handoff);
        dialog.style.opacity = String(1 - phase * phase * (3 - 2 * phase));
      } else {
        const showingRecording = state.recorded && recordedRatio.matches && state.media.readyState >= 2 &&
          !state.media.paused && Math.abs(state.media.currentTime - t) < .45 && state.media.currentTime < handoff + .05;
        dialog.toggleAttribute('data-recorded', showingRecording || !state.mounted);
      }
      if (state.mounted && !dialog.hasAttribute('data-recorded')) adaptive.update(t);
      state.frame = requestAnimationFrame(draw);
    }

    async function playMedia(state) {
      if (state.startedAt === null) return;
      const attempt = ++state.attempt;
      syncMedia(state);
      try {
        await state.media.play();
      } catch (error) {
        if (run !== state || state.attempt !== attempt || document.hidden) return;
        if (error.name === 'NotAllowedError' && !state.media.muted) {
          setSound(state, true, true);
          if (state.recorded) {
            try { await state.media.play(); } catch { /* The illustrated timeline still plays. */ }
          }
        }
      }
    }

    function suspend() {
      const state = run;
      if (!state || state.startedAt === null) return;
      state.elapsed = elapsed(state);
      state.startedAt = null;
      state.attempt++;
      cancelAnimationFrame(state.frame);
      state.media.pause();
    }

    function resume() {
      const state = run;
      if (!state || state.startedAt !== null || document.hidden) return;
      state.startedAt = performance.now();
      if (state.recorded || !state.media.muted) playMedia(state);
      draw(state.startedAt);
    }

    function open(manual) {
      if (run || typeof dialog.showModal !== 'function') return;
      const recorded = recordedRatio.matches || !adaptive;
      const media = recorded ? video : new Audio();
      const state = {recorded, media, elapsed: 0, startedAt: null, frame: 0, attempt: 0, mounted: false,
        soundBlocked: false, focus: manual ? replay : document.getElementById('title')};
      run = state;
      dialog.showModal();
      dialog.focus({preventScroll: true});
      if (adaptive) {
        try { adaptive.mount(host); state.mounted = true; } catch { adaptive.destroy(); }
      }
      if (!state.mounted && !recorded) { liveHome(); return; }

      setSound(state, false);
      media.addEventListener('playing', () => {
        if (run === state && state.startedAt !== null) syncMedia(state);
      }, {once: true});
      media.src = recorded ? 'opening-film.mp4' : 'opening-score.m4a';
      resume();
    }

    function enableSound(state) {
      setSound(state, false);
      playMedia(state);
    }

    sound.addEventListener('click', () => {
      if (!run) return;
      if (run.media.muted) enableSound(run);
      else {
        run.attempt++;
        setSound(run, true);
      }
    });
    dialog.addEventListener('click', event => {
      if (run?.soundBlocked && !event.target.closest('button')) enableSound(run);
    });
    skip.addEventListener('click', liveHome);
    replay.addEventListener('click', () => open(true));
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') event.preventDefault();
      event.stopPropagation();
    });
    document.addEventListener('visibilitychange', () => document.hidden ? suspend() : resume());
    document.addEventListener('freeze', suspend);
    document.addEventListener('resume', resume);
    window.addEventListener('pagehide', liveHome);
    window.addEventListener('pageshow', event => {
      if (event.persisted && isHomepage(new URL(location.href))) open(false);
    });

    replay.hidden = false;
    if (directHome && url.searchParams.get('intro') === '1') {
      url.searchParams.delete('intro');
      history.replaceState(history.state, '', url);
    }
    try {
      if (directHome) open(false);
    } finally {
      delete document.documentElement.dataset.openingPending;
    }
  }, {once: true});
})();
