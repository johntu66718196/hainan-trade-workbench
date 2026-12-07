// GitHub Pages has no application server. Keep visitors’ questions and order data
// in their browser; the application already handles an unavailable online service.
(() => {
  'use strict';
  const root = new URL('./', document.currentScript.src);
  const api = new URL('api/', root).href;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
    if (!url.href.startsWith(api)) return nativeFetch(input, options);
    const method = (options?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET' && url.pathname === new URL('leads', api).pathname) {
      return nativeFetch(new URL('pages-leads.json', root), {signal: options?.signal});
    }
    return Promise.resolve(new Response(JSON.stringify({ok:false, error:'此功能需要在线服务。请打开页面上方的“在线问答与实时查询”。'}), {
      status: 503, headers: {'Content-Type':'application/json; charset=utf-8'}
    }));
  };
})();
