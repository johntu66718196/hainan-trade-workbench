(() => {
  'use strict';
  const url = new URL(location.href);
  window.HainanPortal = {
    standalone: url.searchParams.get('evolution') === '1',
    newJourney: url.searchParams.get('journey') === 'new',
    finishNew() {
      const current = new URL(location.href);
      current.searchParams.set('journey', '1');
      current.searchParams.delete('order');current.searchParams.delete('resume');
      history.replaceState(history.state, '', current);
    }
  };
  document.addEventListener('click', event => {
    const opener = event.target.closest('[data-trade-launch]');
    if (opener) window.HainanTradeLookup?.open({opener});
  });
})();
