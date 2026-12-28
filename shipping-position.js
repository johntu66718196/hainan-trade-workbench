/* 按北京时间解释用户提供的单次回报，不请求定位，不保留轨迹。 */
(() => {
  'use strict';
  const beijing = time => new Date(time+8*3600000).toISOString().slice(0,16);
  const number = value => {
    const decimal=value.trim().normalize('NFKC').replace(/^−/,'-');
    return /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(decimal) ? Number(decimal) : NaN;
  };
  function parse(values,now) {
    const lat=number(values.lat), lon=number(values.lon);
    if (!(Math.abs(lat)<=90)) return {field:'lat',error:'纬度应为 −90 至 90 之间的度数，请检查经纬度顺序。'};
    if (!(Math.abs(lon)<=180)) return {field:'lon',error:'经度应为 −180 至 180 之间的度数。'};
    const timestamp=Date.parse(values.when+':00+08:00');
    if(!Number.isFinite(timestamp)||beijing(timestamp)!==values.when) return {field:'when',error:'请按北京时间填写有效的回报日期和时间。'};
    if(timestamp>now)return {field:'when',error:'回报时间不能晚于当前北京时间。请核对时区。'};
    return {lat,lon,stamp:values.when.replace('T',' ')};
  }
  function mount(globe) {
    const get=name=>document.getElementById('ship-'+name);
    const dialog=get('position'), form=get('position-form'), mark=get('mark'), unmark=get('unmark');
    const message=get('position-error'), locate=get('locate');
    let marked=false, portPoint=null, timer=0;
    function forgetPort() {
      clearTimeout(timer);portPoint=null;
      get('globe').removeAttribute('data-port-source');
      get('port-card').hidden=true;
      get('history-card').hidden=false;
      document.getElementById('vessel-comparison').replaceChildren();
      for(const id of ['badge','ship','description','readout','scope','attribution'])
        document.getElementById('ports-'+id).replaceChildren();
      get('title').textContent='查洋浦进出港航线';
      get('globe').setAttribute('aria-label',routeLabel);
    }
    const routeLabel=get('globe').getAttribute('aria-label');
    function expire() {
      if(!portPoint)return;
      const left=portPoint.expires-Date.now();
      if(left<=0 || left>1800000) {
        reset();get('stamp').textContent='回报已过期或时间异常，已撤下。请重新核对船位。';
      } else {
        clearTimeout(timer);timer=setTimeout(expire,Math.min(left,30000));
      }
    }
    document.addEventListener('visibilitychange',expire);
    window.addEventListener('pageshow',expire);
    window.addEventListener('focus',expire);
    const clearError=()=>{
      message.textContent='';
      form.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
    };
    function reset() {
      forgetPort();
      marked=false;
      form.reset();clearError();
      get('stamp').textContent='';
      locate.textContent='怎么查船位？';
      get('caption').textContent='方向示意 · 非实时船位';
      get('play').hidden=false;
      unmark.hidden=true;
      get('globe').removeAttribute('aria-description');
      globe?.mark(null);
    }
    unmark.addEventListener('click',()=>{reset();get('play').focus({preventScroll:true});});
    locate.addEventListener('click',()=>{
      clearError();
      mark.disabled=!globe?.available();
      if(mark.disabled)message.textContent='地球尚未就绪。若海岸线载入失败，可先通过上方入口核对。';
      dialog.showModal();dialog.scrollTop=0;
    });
    get('look-close').addEventListener('click',()=>dialog.close());
    form.addEventListener('input',clearError);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      clearError();
      const value=parse(Object.fromEntries(new FormData(form)),Date.now());
      if(value.error) {
        const input=form.elements.namedItem(value.field);
        input.setAttribute('aria-invalid','true');message.textContent=value.error;
        input.focus();return;
      }
      if(!globe?.available()){message.textContent='地图未能载入，暂时无法标记位置。';return;}
      forgetPort();marked=true;
      locate.textContent='核对回报';
      get('play').hidden=true;unmark.hidden=false;
      get('caption').textContent='自填回报 · 非实时船位';
      const stamp=value.stamp+' 北京时间';
      get('stamp').textContent=stamp+'，纬度 '+value.lat+'°，经度 '+value.lon+'°。仅供核对。';
      get('globe').setAttribute('aria-description',get('stamp').textContent);
      globe.mark(value);
      dialog.close();
      unmark.focus({preventScroll:true});
      get('globe').scrollIntoView({block:'center'});
    });
    function showPort(point) {
      if(!globe?.available() || point.expires<=Date.now())return false;
      forgetPort();portPoint=point;marked=true;
      get('port-card').hidden=false;
      get('history-card').hidden=true;
      get('title').textContent=point.title;
      get('globe').setAttribute('aria-label',point.summary+' 可拖动或用方向键转动，按 Home 还原。');
      get('play').hidden=true;unmark.hidden=false;
      get('stamp').textContent=point.summary;
      get('globe').setAttribute('aria-description',point.summary);
      get('globe').dataset.portSource=point.source;
      globe.mark(point);expire();
      return true;
    }
    return {showPort, clearPort(){if(portPoint)reset();},
      clear:()=>{if(marked)reset();else{form.reset();clearError();}}};
  }
  window.HainanShippingPosition={mount,parse};
})();
