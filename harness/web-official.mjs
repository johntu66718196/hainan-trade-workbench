// 给 DSH 的 web_search / web_fetch 接一个只读政府官网的提供方。
// 模型自己决定搜什么、读哪一页；这里只管三件事：只放行官方网站、限定每轮次数、记下实际读过的页面。
const BASE = 'https://api.deepseek.com/v1/tools';
// 与 policy_store.OFFICIAL 保持一致。
export const OFFICIAL = ['gov.cn', 'gov.hk', 'gov.sg', 'gov.ae', 'singlewindow.cn', 'singlewindow.hn.cn'];
const BLOCKED = /^(?:\s|<[^>]+>)*(?:403\s+forbidden|404\s+not found|access denied|just a moment|访问被拒绝|页面不存在|网站访问验证)/i;

export function official(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const host = u.hostname.toLowerCase();
  return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.port === '' &&
    OFFICIAL.some(suffix => host === suffix || host.endsWith('.' + suffix));
}

/**
 * @param {{key:string, searches?:number, fetches?:number, maxChars?:number, timeoutMs?:number, windowMs?:number, post?:Function}} options
 * @returns {{plugin:object, pages:Array<{id:string,url:string,title:string,body:string}>}} pages 按读取顺序编号 W1、W2……
 */
export function officialWeb({key, searches = 2, fetches = 3, maxChars = 12000, timeoutMs = 15000, windowMs = 50000, post = request}) {
  const pages = [], titles = new Map();
  // 只有成功的搜索和读取才算次数；失败的也有上限，免得一直重试。
  let searched = 0, fetched = 0, attempts = 0;
  // 联网只在开头这段时间里可用，之后模型必须根据已有资料作答，整次作答留在服务器的时限内。
  const closes = Date.now() + windowMs;
  const call = async (path, body, signal) => {
    const left = closes - Date.now();
    if (left < 2000) throw Error('联网查询的时间已用完，请根据已有资料直接作答。');
    if (++attempts > searches + fetches + 2) throw Error('联网查询次数已用完，请根据已有资料直接作答。');
    const limit = AbortSignal.timeout(Math.min(timeoutMs, left));
    return post(path, body, key, signal ? AbortSignal.any([signal, limit]) : limit);
  };
  const plugin = {
    name: 'official-web',
    inject: ['web'],
    apply(ctx) {
      ctx.web.registerSearchProvider({
        id: 'official-search', available: () => Boolean(key),
        async search(req, signal) {
          if (searched >= searches) throw Error(`本轮最多搜索 ${searches} 次，请根据已有结果回答。`);
          const data = await call('/search', {query: String(req.query).slice(0, 128), count: 8, need_content: false}, signal);
          if (!data || !Array.isArray(data.results)) throw Error('搜索服务返回的结果暂时无法读取。');
          searched += 1;
          // 只把政府网站的结果交给模型；其余网站不出现，也就无从读取。
          const sources = data.results.filter(hit => hit && typeof hit.url === 'string' && official(hit.url))
            .slice(0, req.maxResults || 6).map(hit => {
              const title = typeof hit.title === 'string' ? hit.title.trim().slice(0, 120) : '';
              if (/[㐀-鿿]/.test(title) && !/https?:|www\./i.test(title)) titles.set(hit.url, title);
              return {url: hit.url, ...(title ? {title} : {}),
                ...(typeof hit.snippet === 'string' && hit.snippet ? {snippet: hit.snippet} : {}),
                ...(typeof hit.summary === 'string' && hit.summary ? {summary: hit.summary} : {}),
                ...(typeof hit.date === 'string' && hit.date ? {publishedAt: hit.date} : {})};
            });
          return {sources, truncated: false};
        },
      });
      ctx.web.registerFetchProvider({
        id: 'official-fetch', available: () => Boolean(key),
        async fetch(req, signal) {
          if (!official(req.url)) throw Error('只能读取政府官方网站的页面。');
          let page = pages.find(row => row.url === req.url);
          if (!page && fetched >= fetches) throw Error(`本轮最多读取 ${fetches} 个页面，请根据已读内容回答。`);
          if (!page) {
            const data = await call('/fetch', {url: req.url}, signal);
            // 网页里自己写的“资料编号”一律去掉，编号只由这里给。
            const content = (data && typeof data.content === 'string' ? data.content : '').replace(/【\s*资料编号[^】]*】/g, '');
            if (content.trim().length < 80 || BLOCKED.test(content)) throw Error('这个页面暂时读不到正文。');
            fetched += 1;
            page = {id: 'W' + (pages.length + 1), url: req.url, title: titles.get(req.url) || firstLine(content),
              body: cut(content, maxChars), truncated: content.length > maxChars};
            pages.push(page);
          }
          return {url: req.url, statusCode: 200, truncated: page.truncated,
            body: {kind: 'text', content: `【资料编号 ${page.id}】\n` + page.body}};
        },
      });
    },
  };
  return {plugin, pages};
}

// 截断时不留下半个字符（代理对）。
function cut(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

// 页面标题：优先用像文件名的一行（公告、通知、办法……），跳过网址、导航之类没有中文的行。
function firstLine(content) {
  const lines = content.split('\n').map(text => text.replace(/^[#\s*>-]+/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim())
    .filter(text => text.length >= 4 && /[㐀-鿿]/.test(text) && !/https?:|www\./i.test(text));
  const line = lines.find(text => /公告|通知|办法|规定|决定|条例|意见|目录|令/.test(text) && text.length <= 80) || lines[0] || '政府网站页面';
  return line.slice(0, 120);
}

async function request(path, body, key, signal) {
  const response = await fetch(BASE + path, {method: 'POST', signal,
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key}, body: JSON.stringify(body)});
  if (!response.ok) throw Error(`联网资料服务暂不可用（HTTP ${response.status}）。`);
  const text = await response.text();
  if (text.length > 1_000_000) throw Error('页面过长，请换一个更具体的页面。');
  return JSON.parse(text);
}
