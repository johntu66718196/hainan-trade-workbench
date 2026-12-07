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
    const pilot=dialog.querySelector('.opening-pilot');
    let run, pilotTimer;
    function hidePilot() {
      clearTimeout(pilotTimer);
      pilot.hidden=true;
    }

    function showSound(state, status) {
      state.sound = status;
      const audible = status === 'audible';
      const label = audible ? '关闭声音' : status === 'unavailable' ? '重试声音' : '开启声音';
      sound.dataset.sound = status;
      soundLabel.textContent = label;
      sound.setAttribute('aria-pressed', String(audible));
      sound.setAttribute('aria-label', label);
      sound.title = label;
    }

    function releaseMedia(media) {
      if (!media) return;
      media.onplaying = media.ontimeupdate = media.onerror = media.onpause = null;
      media.onwaiting = media.onended = null;
      media.pause();
      media.removeAttribute('src');
      media.load();
    }

    function elapsed(state, now = performance.now()) {
      if (state.followMedia) return Math.max(state.elapsed, state.media.currentTime);
      return state.elapsed + (state.startedAt === null ? 0 : Math.max(0, now - state.startedAt) / 1000);
    }

    function releaseClock(state, now = performance.now()) {
      if (!state.followMedia) return;
      state.elapsed = elapsed(state);
      state.startedAt = now;
      state.followMedia = false;
      state.allowNetworkSeek = false;
    }

    function containsTime(ranges, time) {
      for (let n = 0; n < ranges.length; n++) {
        if (time >= ranges.start(n) && time <= ranges.end(n)) return true;
      }
      return false;
    }

    function syncMedia(state) {
      const {media} = state;
      if (state.followMedia || !media || media.paused || media.seeking || media.readyState < 3 ||
          !Number.isFinite(media.duration)) return;
      const target = Math.max(0, Math.min(elapsed(state), media.duration - .02));
      if (state.seekPending || Math.abs(media.currentTime - target) < .35) {
        // Decoding a seek can itself take noticeable time. Let the recovered
        // stream lead; never seek it repeatedly to chase that decoding time.
        state.elapsed = target;
        state.followMedia = true;
        state.seekPending = false;
        state.mediaStamp = media.currentTime;
        state.lastAdvance = performance.now();
        return;
      }
      if (!containsTime(media.seekable, target) ||
          (!state.allowNetworkSeek && !containsTime(media.buffered, target))) return;
      state.seekPending = true;
      media.currentTime = target;
    }

    function liveHome() {
      if (!run) return;
      const {media, focus, frame, mounted} = run;
      run = null;
      cancelAnimationFrame(frame);
      releaseMedia(media);
      if (mounted) adaptive.destroy();
      hidePilot();
      dialog.close();
      dialog.style.removeProperty('opacity');
      delete dialog.dataset.handoff;
      delete dialog.dataset.recorded;
      if (focus?.isConnected) focus.focus({preventScroll: true});
    }

    function draw(now) {
      const state = run;
      if (!state || state.startedAt === null || document.hidden) return;
      if (state.followMedia) {
        if (state.media.currentTime !== state.mediaStamp) {
          state.mediaStamp = state.media.currentTime;
          state.lastAdvance = now;
        } else if (now - state.lastAdvance > 500) {
          // Firefox can reach the end of its buffered data without a waiting event.
          releaseClock(state, state.lastAdvance);
        }
      }
      const t = elapsed(state, now);
      if (t >= duration) { liveHome(); return; }

      // The original export ends on an older homepage. Its last clean harbor
      // frame fades into the live page already behind the dialog.
      if (t >= handoff) {
        dialog.dataset.handoff = '';
        const phase = (t - handoff) / (duration - handoff);
        dialog.style.opacity = String(1 - phase * phase * (3 - 2 * phase));
      } else {
        const showingRecording = state.recorded && recordedRatio.matches && !state.media.seeking && state.media.readyState >= 2 &&
          !state.media.paused && Math.abs(state.media.currentTime - t) < .45 && state.media.currentTime < handoff + .05;
        dialog.toggleAttribute('data-recorded', showingRecording || !state.mounted);
      }
      if (state.mounted && !dialog.hasAttribute('data-recorded')) adaptive.update(t);
      state.frame = requestAnimationFrame(draw);
    }

    function nextSource(state) {
      const previous = state.media;
      releaseClock(state);
      state.attempt++;
      state.media = null;
      releaseMedia(previous);
      const source = state.sources[++state.sourceIndex];
      state.recorded = source === 'opening-film.mp4';
      state.seekPending = false;
      if (!source) {
        showSound(state, 'unavailable');
        return;
      }

      const media = state.recorded ? video : new Audio();
      state.media = media;
      media.muted = state.sound === 'blocked' || state.sound === 'muted';
      if (!media.muted) showSound(state, 'starting');
      media.onplaying = () => {
        if (run !== state || media !== state.media || state.startedAt === null) return;
        syncMedia(state);
        if (!media.muted && !media.paused) showSound(state, 'audible');
      };
      media.ontimeupdate = () => {
        if (run === state && state.media === media && !media.paused && state.startedAt !== null) syncMedia(state);
      };
      media.onwaiting = media.onended = () => {
        if (run === state && state.media === media && state.startedAt !== null) releaseClock(state);
      };
      media.onerror = () => {
        if (run === state && state.media === media) nextSource(state);
      };
      media.onpause = () => {
        if (run !== state || state.media !== media || state.startedAt === null || !media.paused) return;
        releaseClock(state);
        if (!document.hidden && !media.ended && state.sound === 'audible') {
          media.muted = true;
          showSound(state, 'blocked');
        }
      };
      media.src = source;
      if (state.startedAt !== null && (state.recorded || !media.muted)) playMedia(state);
    }

    async function playMedia(state) {
      const media = state.media;
      if (!media || state.startedAt === null) return;
      const attempt = ++state.attempt;
      state.allowNetworkSeek = true;
      syncMedia(state);
      try {
        await media.play();
        if (run === state && state.attempt === attempt && !media.paused && !media.muted) {
          showSound(state, 'audible');
        }
      } catch (error) {
        if (run !== state || state.attempt !== attempt || document.hidden) return;
        if (error.name === 'NotAllowedError') {
          if (!media.muted) {
            media.muted = true;
            showSound(state, 'blocked');
            if (state.recorded) playMedia(state);
          }
        } else if (error.name === 'NotSupportedError' || media.error) {
          nextSource(state);
        }
      }
    }

    function suspend() {
      const state = run;
      if (!state || state.startedAt === null) return;
      state.elapsed = elapsed(state);
      state.followMedia = false;
      state.startedAt = null;
      state.attempt++;
      cancelAnimationFrame(state.frame);
      state.media?.pause();
    }

    function resume() {
      const state = run;
      if (!state || state.startedAt !== null || document.hidden) return;
      state.startedAt = performance.now();
      state.seekPending = false;
      if (state.media && (state.recorded || !state.media.muted)) playMedia(state);
      draw(state.startedAt);
    }

    function open(manual) {
      if (run || typeof dialog.showModal !== 'function') return;
      const recorded = recordedRatio.matches || !adaptive;
      const sources = recorded ? ['opening-film.mp4', 'opening-score.m4a', 'opening-film-score.mp3'] :
        ['opening-score.m4a', 'opening-film-score.mp3'];
      const state = {recorded, sources, sourceIndex: -1, media: null, sound: 'starting',
        elapsed: 0, startedAt: null, frame: 0, attempt: 0, mounted: false,
        focus: manual ? replay : document.getElementById('title')};
      run = state;
      dialog.showModal();
      dialog.focus({preventScroll: true});
      if (adaptive) {
        try { adaptive.mount(host); state.mounted = true; } catch { adaptive.destroy(); }
      }
      if (!state.mounted && !recorded) { liveHome(); return; }

      nextSource(state);
      resume();
    }

    function enableSound(state) {
      showSound(state, 'starting');
      if (!state.media) {
        state.sourceIndex = -1;
        nextSource(state);
      } else {
        state.media.muted = false;
        playMedia(state);
      }
    }

    sound.addEventListener('click', () => {
      if (!run) return;
      if (run.sound === 'audible') {
        run.attempt++;
        run.media.muted = true;
        showSound(run, 'muted');
      } else enableSound(run);
    });
    dialog.addEventListener('click', event => {
      if (!run || event.button!==0 || event.target.closest('button')) return;
      pilot.hidden=false;
      clearTimeout(pilotTimer);
      pilotTimer=setTimeout(hidePilot,2800);
      if (['starting','blocked'].includes(run.sound)) enableSound(run);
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
