(() => {
  'use strict';

  const duration = 20;
  const handoff = 19;
  const seenKey = 'hainan.home-opening.seen.v1';
  const url = new URL(location.href);
  const forced = url.searchParams.get('intro') === '1';
  const directHome = !url.hash && [...url.searchParams.keys()].every(key => key === 'intro' || key.startsWith('utm_'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let seen = false;
  try { seen = sessionStorage.getItem(seenKey) === '1'; } catch {}
  const navigation = performance.getEntriesByType('navigation')[0];
  const reloading = navigation?.type === 'reload';
  const entering = !navigation || navigation.type === 'navigate';
  const externalEntry = entering && (!document.referrer || new URL(document.referrer).origin !== location.origin);
  const automatic = directHome && (forced || ((!seen || externalEntry || reloading) && !reduced.matches && !navigator.connection?.saveData));
  if (automatic) document.documentElement.dataset.openingPending = '';

  document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.getElementById('opening-film');
    const video = document.getElementById('opening-video');
    const host = document.getElementById('opening-adaptive');
    const replay = document.getElementById('opening-replay');
    const sound = document.getElementById('opening-sound');
    const skip = document.getElementById('opening-skip');
    const adaptive = window.HainanOpeningAdaptive;
    const recordedRatio = matchMedia('(min-aspect-ratio: 173/100) and (max-aspect-ratio: 183/100)');
    let run;

    function mute(media, muted) {
      media.muted = muted;
      sound.setAttribute('aria-pressed', String(!muted));
      sound.title = muted ? '打开音乐' : '关闭音乐';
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
      if (!state) return;
      const t = Math.max(0, (now - state.start) / 1000);
      if (t >= duration) { liveHome(); return; }

      // The original export contains a recording of an older homepage at its tail.
      // Blend the last clean harbor frame into the live page that's already underneath.
      if (t >= handoff) {
        dialog.dataset.handoff = '';
        const phase = (t - handoff) / (duration - handoff);
        dialog.style.opacity = String(1 - phase * phase * (3 - 2 * phase));
      }
      const showingRecording = state.recorded && recordedRatio.matches && state.media.readyState >= 2 && !state.media.paused &&
        Math.abs(state.media.currentTime - t) < .45 && state.media.currentTime < handoff + .05;
      if (t < handoff) dialog.toggleAttribute('data-recorded', showingRecording || !state.mounted);
      if (state.mounted && !dialog.hasAttribute('data-recorded')) adaptive.update(t);
      state.frame = requestAnimationFrame(draw);
    }

    async function startMedia(state) {
      const media = state.media;
      try {
        await media.play();
      } catch (error) {
        if (run !== state) return;
        mute(media, true);
        if (error.name === 'NotAllowedError' && state.recorded) {
          try { await media.play(); } catch { /* The scene timeline continues independently. */ }
        }
      }
    }

    function open(manual) {
      if (run || typeof dialog.showModal !== 'function') return;
      const recorded = recordedRatio.matches || !adaptive;
      const media = recorded ? video : new Audio();
      const state = {recorded, media, start: performance.now(), frame: 0, mounted: false,
        focus: manual ? replay : document.getElementById('title')};
      run = state;
      try { sessionStorage.setItem(seenKey, '1'); } catch {}
      dialog.showModal();
      dialog.focus({preventScroll: true});
      if (adaptive) {
        try { adaptive.mount(host); state.mounted = true; } catch { adaptive.destroy(); }
      }
      if (!state.mounted && !recorded) { liveHome(); return; }
      mute(media, false);
      media.addEventListener('playing', () => {
        if (run !== state) return;
        const elapsed = (performance.now() - state.start) / 1000;
        if (Number.isFinite(media.duration) && Math.abs(media.currentTime - elapsed) > .3) {
          media.currentTime = Math.min(elapsed, media.duration - .05);
        }
      }, {once: true});
      media.src = recorded ? 'opening-film.mp4' : 'opening-score.m4a';
      startMedia(state);
      draw(performance.now());
    }

    sound.addEventListener('click', () => {
      if (!run) return;
      const state = run;
      const media = state.media;
      mute(media, !media.muted);
      if (!media.muted) {
        const elapsed = (performance.now() - state.start) / 1000;
        if (Number.isFinite(media.duration)) media.currentTime = Math.min(elapsed, media.duration - .05);
        startMedia(state);
      }
    });
    skip.addEventListener('click', liveHome);
    replay.addEventListener('click', () => open(true));
    dialog.addEventListener('cancel', event => { event.preventDefault(); liveHome(); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    window.addEventListener('pagehide', liveHome);

    replay.hidden = false;
    if (forced && directHome) {
      url.searchParams.delete('intro');
      history.replaceState(history.state, '', url);
    }
    try {
      if (automatic && (reloading || document.body.dataset.page === '0')) open(false);
    } finally {
      delete document.documentElement.dataset.openingPending;
    }
  }, {once: true});
})();
