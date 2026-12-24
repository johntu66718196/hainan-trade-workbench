(() => {
  'use strict';
  const url = new URL(location.href);
  // 入口判定先于开场和业务脚本。营销参数不影响首页，业务直达优先于公开目录。
  const destinations = ['assessLead', 'bid', 'cases', 'classroom', 'coach', 'evolution', 'fromOrder',
    'hs', 'journey', 'lesson', 'lookup', 'order', 'procurement', 'resume', 'studio', 'trade', 'view'];
  const hasDestination = destinations.some(key => url.searchParams.has(key));
  const policyDirect = !hasDestination && url.searchParams.has('policy') && (!url.hash || url.hash === '#policy-title');
  const homepage = !hasDestination && !url.searchParams.has('policy') && !url.hash;
  if (policyDirect) document.documentElement.dataset.policyDirect = '';
  window.HainanPortal = {
    homepage, policyDirect,
    // 公开目录只需要知道本标签能否续办。无须读取订单簿或把编号塞进分享地址。
    get canContinue() {
      try { return sessionStorage.getItem('hainan-home-resume-v1') === '1'; }
      catch { return false; } // 浏览器未允许保存时仍可从“我的测算”选单。
    },
    rememberJourney(available) {
      try { sessionStorage.setItem('hainan-home-resume-v1',available ? '1' : '0'); }
      catch { /* 这个提示不影响业务数据的保存或读写。 */ }
    },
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
