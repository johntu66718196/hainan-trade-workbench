'use strict';

// Run against a local build. Stub the assistant replies so a failed routing or
// a leaked order value fails deterministically without charging a model key.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
function browserDriver() {
  try { return require('playwright'); } catch {
    const path = execFileSync('python',['-c',
      'from pathlib import Path; import playwright; print(Path(playwright.__file__).parent / "driver" / "package")'],
    {encoding:'utf8'}).trim();
    return require(path);
  }
}
const base = (process.argv[2] || 'http://127.0.0.1:8765').replace(/\/$/,'') + '/';
const original = '这批活性炭的加工增值率还缺什么？';
const separate = '海南出口沉香从贸易到物流的全路径流程';
const hypothetical = '假设改为先复出口，跟刚才那条路线比呢？';
const resume = '那我这批呢？';
async function run(browser) {
  const contexts = [];
  async function visitor() {
    const context = await browser.newContext({locale:'zh-CN',reducedMotion:'reduce'});
    contexts.push(context);
    const page = await context.newPage(), turns = [], posted = [], errors = [];
    let offline = false;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')posted.push(r.postData()||'');});
    await page.route('**/api/assistant/turn',async route=>{
      const body=route.request().postDataJSON();
      turns.push(body);
      if(offline)return route.abort('internetdisconnected');
      let action=body.kind,topic='',answer='';
      if(action==='resolve'){
        action='order';
        const query=body.question.normalize('NFKC');
        if(query===separate.normalize('NFKC')){
          action='public'; topic='沉香出口'; answer='先确认沉香的物种和目的地，再排运输。';
        }else if(query===hypothetical.normalize('NFKC')){
          action='compare';topic='沉香复出口';answer='这是假设比较，还需要目的地和货源。';
        }
      }
      await route.fulfill({json:{ok:true,action,topic,answer,source:'公开咨询',links:[],receipt:{runId:'fixture-turn'}}});
    });
    await page.route('**/api/assist',r=>r.fulfill({json:{ok:true,mode:'partial',answer:'已按本栏核对填法，具体数值留在本机。'}}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const skip=page.locator('#opening-skip');
    if(await skip.isVisible())await skip.click();
    const field=page.locator('#companion-question');
    async function ask(question){
      if(!await field.isVisible())await page.locator('[data-companion-toggle]').click();
      const before=turns.length;
      await field.fill(question);
      await field.press('Enter');
      await page.waitForFunction(()=>!document.querySelector('.companion-turn:last-child [data-pending]') &&
        !!document.querySelector('.companion-turn:last-child .companion-answer')?.innerText);
      assert.equal(turns.length,before+1,question);
      return page.locator('.companion-turn .companion-answer').last().innerText();
    }
    return {page,ask,turns,posted,errors,goOffline:()=>{offline=true;}};
  }
  try {
    const a=await visitor(), page=a.page;
    await page.locator('#story').fill('进口活性炭原料，在海南加工成活性炭滤芯后卖往内地。');
    await page.locator('#story').press('Enter');
    const mainland=page.locator('[data-flow="mainland"]');
    if(await mainland.getAttribute('aria-pressed')!=='true')await mainland.click();
    const process=page.locator('[data-triage-process="unknown"]');
    if(await process.isVisible())await process.click();
    const productPanel=page.locator('details:not([open]):has([data-public="product"]) > summary');
    if(await productPanel.count())await productPanel.click();
    await page.locator('[data-public="product"]').fill('活性炭滤芯');
    await page.locator('[data-action="next"]').click();
    await page.locator('[data-value="imported"]').fill('356789');
    await page.locator('[data-value="imported"]').blur();
    const publicQuestions=await page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('hainan-trade-voyage-v20'));
      return ['进口料件只有单价和数量，运费也在报价里，这一栏怎么填？','报价里已经含了运费，还需要再填运费吗？']
        .map(q=>window.VoyageData.publicTurn(state,q).question);
    });
    assert(publicQuestions[0].includes('数量')&&publicQuestions[1].includes('运费'));
    await a.ask(original);
    assert.equal(a.turns.at(-1).orderProduct,'活性炭滤芯');
    assert.match(await a.ask(separate),/沉香/);
    assert.match(await a.ask(hypothetical),/假设比较/);
    assert.equal(a.turns.at(-1).topic,'沉香出口');
    assert.equal(a.turns.at(-1).orderProduct,undefined,'side-topic follow-ups carry only the public topic');
    assert.match(await a.ask(resume),/356,?789/);
    assert.equal(a.turns.at(-1).topic,'沉香复出口');
    assert.equal(await page.locator('[data-value="imported"]').inputValue(),'356789');
    await a.ask('请把进口料件改为 437891 元');
    assert.deepEqual(a.turns.at(-1),{scene:'journey',kind:'local'});
    assert.equal(await page.locator('[data-value="imported"]').inputValue(),'437891');
    await a.ask('我填的数量是 468921 件，怎么核对？');
    assert.deepEqual(a.turns.at(-1),{scene:'journey',kind:'local'});
    assert(!a.posted.some(value=>/356789|437891|468921/.test(value)),'private order leaked');
    await a.ask(separate);
    assert.equal(a.turns.at(-1).topic,undefined,'a finished side thread must not be resurrected');
    await page.locator('[data-document-mode="unit"]').click();
    const quantity=page.locator('[data-line-field="quantity"]').first();
    await quantity.fill('200');
    await quantity.focus();
    assert.match(await a.ask('这一页不知道怎么填'),/本批耗用数量.*200/);
    assert.match(await a.ask('刚才的解释和我的金额没有关系，你能回答这批实际用了多少吗'),/本批耗用数量填的是 200/);
    assert.match(await a.ask('我买了 1000 个，这批只用了 200 个，该填哪个？'),/填 200 个/);
    assert.deepEqual(a.turns.at(-1),{scene:'journey',kind:'local'});
    assert.match(await a.ask('运费改成 57 欧元会怎样？'),/假如.*57/);
    assert.match(await a.ask('请把这行运费改成 56 欧元'),/已将.*56/);
    assert.match(await a.ask('只把运费试成80欧元，别动我的单'),/假如.*80/);
    assert.equal(await page.locator('[data-line-field="freightAmount"]').inputValue(),'56');
    assert.match(await a.ask('货柜保险单是欧元，我填哪个币种'),/保险费.*欧元.*EUR/);
    assert(!a.posted.some(text=>/1000 个|57 欧元|56 欧元/.test(text)),'private quote details leaked');
    await page.locator('[data-action="direct-cny"]').click();
    await page.locator('[data-value="imported"]').fill('437891');
    await page.locator('[data-value="imported"]').blur();
    await a.ask(separate);
    const desk=await page.evaluate(()=>{
      const scope=window.HainanCompanion.scope();
      return window.HainanOrderNavigation.deskUrl('calc',scope.slice('order:'.length));
    });
    await page.goto(desk,{waitUntil:'domcontentloaded'});
    await a.ask(hypothetical);
    assert.equal(a.turns.at(-1).scene,'desk');
    assert.equal(a.turns.at(-1).topic,'沉香出口','same assessment on desk must keep side topic');
    await page.locator('.wb-order-title').waitFor();
    const back=await page.evaluate(()=>window.HainanOrderNavigation.journeyUrl(window.HainanCompanion.scope().slice(6)));
    await page.goto(back,{waitUntil:'domcontentloaded'});
    assert.match(await a.ask(resume),/437,?891/);
    assert.equal(a.turns.at(-1).topic,'沉香复出口');
    const b=await visitor();
    await b.ask(hypothetical);
    assert(!b.turns.at(-1).topic&&!b.turns.at(-1).orderProduct,'visitors must be isolated');
    await b.page.locator('#tariff-companion [data-companion-toggle]').click();
    await b.page.locator('.question-help-trigger:visible').first().click();
    await b.page.locator('.question-help-ask').click();
    await b.page.waitForFunction(()=>document.querySelector('.companion-turn:last-child .companion-answer')?.innerText.includes('先写你知道的部分'));
    assert.deepEqual(b.turns.at(-1),{scene:'journey',kind:'scene'});
    assert(!b.posted.some(t=>t.includes('业务描述从哪里写起')),'the field guide is already available in the browser');
    b.goOffline();
    assert.match(await b.ask('29.97%能四舍五入算30%吗？'),/29.97%低于 30%/);
    assert.deepEqual(b.turns.at(-1),{kind:'local',scene:'journey'});
    assert.match(await b.ask('境内采购的料件要计入吗？'),/境内买.*计入分母/);
    assert.match(await b.ask('我这批离30%还差多少钱？'),/缺.*进口料件|填入进口料件/);
    a.goOffline();
    assert.match(await a.ask(hypothetical),/未能取得|没有取得在线答复|暂未|暂时/);
    assert.equal(await page.locator('[data-value="imported"]').inputValue(),'437891');
    assert.deepEqual(a.errors.concat(b.errors),[]);
    console.log('PASS browser conversation, independent consultation, hypothetical comparison, return to order, browser isolation, field help, local-only numbers and offline status');
  } finally {await Promise.all(contexts.map(c=>c.close()));}
}
(async()=>{
  const browser=await browserDriver().chromium.launch({channel:'chrome'});
  try{await run(browser);}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
