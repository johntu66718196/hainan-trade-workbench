(() => {
  const dialog = document.getElementById('opening-film');
  const replay = document.getElementById('opening-replay');
  if (!dialog || typeof dialog.showModal !== 'function') return;

  const video = document.getElementById('opening-video');
  const sound = document.getElementById('opening-sound');
  const skip = document.getElementById('opening-skip');
  const play = document.getElementById('opening-play');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const seenKey = 'hainan.home-opening.seen.v1';
  let playAttempt = 0;
  let stallTimer;
  let returnFocus;

  function enterSite() {
    if (!dialog.open) return;
    ++playAttempt;
    clearTimeout(stallTimer);
    video.pause();
    dialog.close();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll: true});
  }

  function checkForStall() {
    clearTimeout(stallTimer);
    if (dialog.open && play.hidden) stallTimer = setTimeout(enterSite, 8500);
  }

  function setMuted(muted) {
    video.muted = muted;
    sound.setAttribute('aria-pressed', String(!muted));
    sound.title = muted ? '打开音乐' : '关闭音乐';
  }

  async function startPlayback() {
    const attempt = ++playAttempt;
    play.hidden = true;
    checkForStall();
    try {
      await video.play();
    } catch (error) {
      if (attempt !== playAttempt || !dialog.open) return;
      if (error.name !== 'NotAllowedError') {
        enterSite();
        return;
      }
      clearTimeout(stallTimer);
      play.hidden = false;
      if (document.activeElement === dialog) play.focus({preventScroll: true});
    }
  }

  function showOpening(manual) {
    if (dialog.open) return;
    returnFocus = manual ? replay : document.getElementById('title');
    try { sessionStorage.setItem(seenKey, '1'); } catch {}
    setMuted(false);
    video.poster = 'opening-film-poster.webp';
    video.src = 'opening-film.mp4';
    dialog.showModal();
    dialog.focus({preventScroll: true});
    startPlayback();
  }

  sound.addEventListener('click', () => {
    setMuted(!video.muted);
    if (video.paused) startPlayback();
  });
  skip.addEventListener('click', enterSite);
  play.addEventListener('click', startPlayback);
  replay.addEventListener('click', () => showOpening(true));
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    enterSite();
  });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  video.addEventListener('playing', () => clearTimeout(stallTimer));
  video.addEventListener('waiting', checkForStall);
  video.addEventListener('ended', () => {
    if (reducedMotion.matches || !dialog.animate) {
      enterSite();
      return;
    }
    const attempt = playAttempt;
    dialog.animate([{opacity: 1}, {opacity: 0}], {duration: 320, easing: 'ease-out'})
      .onfinish = () => { if (attempt === playAttempt) enterSite(); };
  });
  video.addEventListener('error', enterSite);
  window.addEventListener('pagehide', enterSite);

  replay.hidden = false;
  const url = new URL(location.href);
  const homepage = !url.hash && document.body.dataset.page === '0' &&
    [...url.searchParams.keys()].every(key => key === 'intro' || key.startsWith('utm_'));
  if (!homepage) return;
  const preview = url.searchParams.get('intro') === '1';
  if (preview) {
    url.searchParams.delete('intro');
    history.replaceState(history.state, '', url);
  }
  let seen = false;
  try { seen = sessionStorage.getItem(seenKey) === '1'; } catch {}
  if (preview || (!seen && !reducedMotion.matches && !navigator.connection?.saveData)) {
    showOpening(false);
  }
})();
