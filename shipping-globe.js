/* Orthographic projection. The moving marker follows a schematic line, never AIS. */
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const tau = Math.PI * 2;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const layer = () => document.createElement('canvas');

  function paintCoast(data) {
    if (!data?.rings?.length || data.scale !== 1000) throw Error('coast format');
    const coast = layer();
    const w = coast.width = 4096, h = coast.height = 2048;
    const ctx = coast.getContext('2d', {willReadFrequently:true});
    ctx.fillStyle='#000';
    ctx.fillRect(0,0,w,h);
    ctx.beginPath();
    for (const ring of data.rings) {
      for (let i=0; i<ring.length; i+=2) {
        const x = (ring[i]/data.scale+180)*w/360;
        const y = (90-ring[i+1]/data.scale)*h/180;
        if (i) ctx.lineTo(x,y);
        else ctx.moveTo(x,y);
      }
      ctx.closePath();
    }
    ctx.fillStyle='#fff';
    ctx.fill('evenodd');
    ctx.strokeStyle='#00f';
    ctx.lineWidth=1.35;
    ctx.stroke();
    const source=ctx.getImageData(0,0,w,h).data;
    const mask=new Uint8Array(w*h);
    for (let i=0; i<mask.length; i++) mask[i] = source[i*4+2]-source[i*4]>32 ? 2 : source[i*4]>118 ? 1 : 0;
    return {w,h,mask};
  }

  function connect(points,ports) {
    const nodes=[], stops=[];
    let total=0;
    for (const name of points) {
      const port=typeof name==='string' ? ports[name] : null;
      const [reportedLon,lat]=port ? port.slice(1) : name;
      // Unwrap longitude at the date line so the Pacific arc stays over the Pacific.
      const lon=nodes.length?reportedLon+360*Math.round((nodes.at(-1).lon-reportedLon)/360):reportedLon;
      if (nodes.length) {
        const prev=nodes.at(-1);
        const distance=Math.hypot((lon-prev.lon)*Math.cos((lat+prev.lat)*rad/2),lat-prev.lat);
        const count=Math.ceil(distance/0.42);
        for (let i=1; i<count; i++) nodes.push({
          lon:prev.lon+(lon-prev.lon)*i/count,lat:prev.lat+(lat-prev.lat)*i/count,
          distance:total+distance*i/count
        });
        total+=distance;
      }
      const node={lon,lat,distance:total};
      nodes.push(node);
      if (port) stops.push({...node,key:name,label:port[0]});
    }
    return {nodes,stops,total};
  }

  function mount(data) {
    const el = id => document.getElementById('ship-'+id);
    const canvas=el('globe'), context=canvas.getContext('2d');
    if (!context) throw Error('canvas unavailable');
    const base=layer(), b=base.getContext('2d'), shading=layer(), skin=shading.getContext('2d');
    const paths=new Map(data.routes.map(r=>[r.id,connect(r.way,data.ports)]));
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    let playing=!motion.matches, visible=true, ready=false;
    let coast, selected, width, height, x0, y0, radius, scale, lon, lat, zoom;
    let report=null, labelBounds=[];
    let longitude, cosLat, sinLat, position=0, previous=0, frame=0, rotating=0, mouse;
    const play=el('play');

    function project(x,y) {
      const diff=x*rad-longitude, cosY=Math.cos(y*rad), sinY=Math.sin(y*rad);
      const near=cosY*Math.cos(diff);
      return [x0+radius*cosY*Math.sin(diff),y0-radius*(cosLat*sinY-sinLat*near),sinLat*sinY+cosLat*near];
    }

    // Rasterize only when the camera changes. The animation reuses the last full frame.
    function ocean(fast) {
      const resolution=fast ? Math.min(0.72,390/height) : Math.min(scale,1240/height);
      const sizeX=shading.width=Math.ceil(width*resolution);
      const sizeY=shading.height=Math.ceil(height*resolution);
      const pixels=skin.createImageData(sizeX,sizeY), rgba=pixels.data;
      for (let j=0;j<sizeY;j++) {
        const y=(y0-(j+.5)/resolution)/radius;
        if (Math.abs(y)>=1) continue;
        const half=Math.sqrt(1-y*y);
        const left=Math.max(0,Math.floor((x0-half*radius)*resolution));
        const right=Math.min(sizeX,Math.ceil((x0+half*radius)*resolution));
        for (let i=left;i<right;i++) {
          const x=((i+.5)/resolution-x0)/radius, sq=1-x*x-y*y;
          if (sq<0) continue;
          const z=Math.sqrt(sq), edge=(1-z)**3;
          let m=0, grain=0;
          if (coast) {
            const phi=Math.asin(clamp(z*sinLat+y*cosLat,-1,1));
            const lambda=longitude+Math.atan2(x,z*cosLat-y*sinLat);
            const px=((Math.floor((lambda/tau+.5)*coast.w)%coast.w)+coast.w)%coast.w;
            const py=clamp(Math.floor((.5-phi/Math.PI)*coast.h),0,coast.h-1);
            m=coast.mask[py*coast.w+px];
            grain=((Math.imul(px,3779)^Math.imul(py,977))&7)-4;
          }
          const sun=clamp(z*.60+y*.46-x*.46+.21,.08,1);
          const u=4*(j*sizeX+i);
          if (m===2) {
            rgba[u]=56+sun*68;
            rgba[u+1]=113+sun*88;
            rgba[u+2]=112+sun*83;
          } else if (m===1) {
            rgba[u]=18+sun*41+grain;
            rgba[u+1]=45+sun*88+grain;
            rgba[u+2]=59+sun*76+grain;
          } else {
            const gloss=clamp((z*.76+y*.47-x*.45-.76)/.24,0,1)**3;
            rgba[u]=5+sun*7+gloss*5;
            rgba[u+1]=22+sun*41+gloss*16;
            rgba[u+2]=42+sun*44+gloss*24;
          }
          rgba[u]+=edge*41;rgba[u+1]+=edge*100;rgba[u+2]+=edge*119;rgba[u+3]=255;
        }
      }
      skin.putImageData(pixels,0,0);
      b.drawImage(shading,0,0,sizeX,sizeY,0,0,width,height);
    }

    function graticule() {
      function line(n, alongLat) {
        let connected=false;
        for(let p=-180;p<=180;p+=2) {
          const [x,y,z]=alongLat ? project(p,n) : project(n,p/2);
          if(z<.012) {connected=false;continue;}
          if (connected) b.lineTo(x,y);
          else b.moveTo(x,y);
          connected=true;
        }
      }
      b.beginPath();
      const spacing=zoom>2.5?5:15;
      for (let n=-180;n<180;n+=spacing) line(n,false);
      for (let n=-90+spacing;n<90;n+=spacing) line(n,true);
      b.strokeStyle='#b1e4e62c';b.lineWidth=.75;b.stroke();
    }

    function routeStroke(route,active) {
      const path=paths.get(route.id);
      let drawing=false, onRail=!!route.railTo;
      const transfer=path.stops.find(p=>p.key==='qinzhou');
      // 南向演练只有洋浦到港记录。其后的国际段没有交接和装船凭证。
      const pendingFrom=route.story&&route.railTo?path.stops.find(p=>p.key==='yangpu'):null;
      let pending=false;
      function stroke() {
        b.setLineDash(pending?[2,5]:onRail?[4,3]:[]);
        b.strokeStyle=pending?'#a7d7d6ab':active?(onRail?'#e4f9ff':'#ffcf84'):'#8bded890';
        b.lineWidth=active?2.5:1.1;
        b.lineCap='round'; b.stroke();
      }
      b.save();
      if (active) { b.shadowBlur=6; b.shadowColor='#ffd39c73'; }
      b.beginPath();
      for (const p of path.nodes) {
        const [x,y,z]=project(p.lon,p.lat);
        if (z<=0){drawing=false;continue;}
        if(drawing) b.lineTo(x,y);
        else b.moveTo(x,y);
        drawing=true;
        if (transfer && p.distance===transfer.distance) {
          stroke();b.beginPath();b.moveTo(x,y);onRail=!onRail;
        }
        if(pendingFrom&&p.distance===pendingFrom.distance){
          stroke();b.beginPath();b.moveTo(x,y);pending=true;
        }
      }
      stroke();
      if(!active) {
        b.fillStyle='#a0e1d9';
        for (const p of path.stops) {
          const [x,y,z]=project(p.lon,p.lat);
          if(z>0) {b.beginPath();b.arc(x,y,2.35,0,tau);b.fill();}
        }
      }
      b.restore();
    }

    function labels() {
      const points=paths.get(selected.id).stops.map(p=>({...p,xy:project(p.lon,p.lat)}));
      const fontSize=width<460?13:15;
      const outside=points.some(({xy:[x,y,z]})=>z<0||x<0||x>width||y<0||y>height);
      const caption=selected.story?(outside?'虚构回放 · 复位看全线':'虚构回报 · '+selected.story.place):
        outside?'复位看全线 · 非实时船位':selected.combined?'组合示意 · 非实时船位':'方向示意 · 非实时船位';
      if(el('caption').textContent!==caption)el('caption').textContent=caption;
      const boxes=[];
      // Reserve a separate upper lane for the northern call when two ports share a dot at this scale.
      const nearOtherPort=(p)=>points.some(q=>p!==q && q.xy[2]>0 && p.xy[1]<q.xy[1]
        && Math.hypot(p.xy[0]-q.xy[0],p.xy[1]-q.xy[1])<5 && q.key!=='yangpu');
      labelBounds=[];
      const collides=box=>boxes.some(a=>a[2]+2>box[0] && box[2]+2>a[0] && a[3]+3>box[1] && box[3]+3>a[1]);
      b.font='600 '+fontSize+'px "Microsoft YaHei",sans-serif';
      b.textBaseline='middle';
      for (const [index,p] of points.entries()) {
        const [x,y,z]=p.xy;
        if (z<0 || x<0 || x>width || y<0 || y>height) continue;
        const origin=p.key===(selected.story?.point||'yangpu');
        if(origin&&selected.story){
          b.beginPath();b.arc(x,y,10,0,tau);b.strokeStyle='#fff1ba';b.lineWidth=2;b.stroke();
        }
        b.beginPath();b.arc(x,y,origin?5:3.6,0,tau);
        b.fillStyle=origin?'#ffcb76':'#fff6da';b.fill();
        b.lineWidth=1.5;b.strokeStyle='#3e351b';b.stroke();
        // 组合视图优先标起讫和两个交接港，密集经停点只保留圆点和右侧文字。
        if(selected.combined&&!origin&&!['qinzhou','yangpu'].includes(p.key)&&index>0&&index<points.length-1)continue;
        const w=b.measureText(p.label).width+14,h=fontSize+10;
        const candidates=origin?[[14,-h-6],[14,8],[-w-14,-h-5]]:[[-w-14,-h-7],[14,8],[-w-14,8],[14,-h-10]];
        if(!origin && nearOtherPort(p))candidates.unshift([14,-h-54],[-w-16,-h-54],[-w/2,-h-78]);
        candidates.push([-w/2,-h-26],[-w/2,25],[10,-h-42],[-w-10,36]);
        // Closely spaced calls (e.g. Shanghai and Ningbo) need an extra label lane.
        for(const gap of [37,65,93]) {
          for(const dx of [-w-20,18,-w/2])candidates.push([dx,-h-gap],[dx,gap]);
        }
        const best=candidates.map(([dx,dy])=>{
          const l=clamp(x+dx,2,width-w-2),t=clamp(y+dy,4,height-h-4);
          return [l,t,l+w,t+h];
        }).find(box=>!collides(box) && !points.some(({xy:[a,c,d]})=>d>0&&a>box[0]-4&&a<box[2]+4&&c>box[1]-4&&c<box[3]+4));
        if(!best)continue;
        boxes.push(best);
        labelBounds.push(best);
        const [l,t,r,bt]=best;
        b.beginPath();b.moveTo(x,y);b.lineTo(clamp(x,l+3,r-3),clamp(y,t+3,bt-3));b.strokeStyle='#ffdda8cf';b.lineWidth=1;b.stroke();
        b.fillStyle=origin?'#fbd39a':'#092634ee';b.beginPath();b.roundRect(l,t,w,h,4);b.fill();
        b.fillStyle=origin?'#0d2c37':'#f5f7eb';b.fillText(p.label,l+7,t+h/2+.6);
      }
    }

    function backdrop(fast=false) {
      if(!selected||!width||!ready)return;
      radius=Math.min(width*.462,height*.463)*zoom;
      x0=width*.5;y0=height*.51;
      longitude=lon*rad;cosLat=Math.cos(lat*rad);sinLat=Math.sin(lat*rad);
      b.clearRect(0,0,width,height);
      if (zoom<=1.5) {
        const glow=b.createRadialGradient(x0,y0,radius*.95,x0,y0,radius*1.17);
        glow.addColorStop(0,'#69dce86b');glow.addColorStop(.34,'#36bce21f');glow.addColorStop(1,'#41b5cd00');
        b.fillStyle=glow;b.fillRect(0,0,width,height);
      }
      b.save();b.beginPath();b.arc(x0,y0,radius,0,tau);b.clip();
      ocean(fast);graticule();
      if (!report && selected.mode==='sea') {
        for(const route of data.routes) if(route!==selected && route.group===selected.group)routeStroke(route,false);
      }
      if (!report)routeStroke(selected,true);
      b.restore();
      b.beginPath();b.arc(x0,y0,radius,0,tau);b.strokeStyle='#97eaffb3';b.lineWidth=1;b.stroke();
      if (report) {
        const [x,y,z]=project(report.lon,report.lat);
        const onScreen=z>0 && x>=4 && x<width-4 && y>=4 && y<height-4;
        el('caption').textContent=onScreen?(report.caption||'自填回报 · 非实时船位'):(report.caption?'港区标记在画面外，请复位':'标记在画面外，请复位');
        if (onScreen) {
          b.beginPath();b.arc(x,y,13,0,tau);b.lineWidth=2;b.strokeStyle='#ffe597';b.stroke();
          b.beginPath();b.fillStyle='#ffe597';b.strokeStyle='#393521';
          if (Number.isFinite(report.course)) {
            // Project a short course vector so it still points correctly after rotating the globe.
            const angle=report.course*rad;
            const [vx,vy]=project(report.lon+.01*Math.sin(angle)/Math.cos(report.lat*rad),report.lat+.01*Math.cos(angle));
            b.save();b.translate(x,y);b.rotate(Math.atan2(vy-y,vx-x));
            b.moveTo(10,0);b.lineTo(-7,-6);b.lineTo(-4,0);b.lineTo(-7,6);b.closePath();b.restore();
          } else b.arc(x,y,5,0,tau);
          b.fill();b.stroke();
          const left=clamp(x-78,3,width-159), top=clamp(y>61?y-60:y+16,0,height-46);
          b.fillStyle='#082431f2';b.beginPath();b.roundRect(left,top,156,42,4);b.fill();
          b.textBaseline='middle';b.textAlign='center';b.fillStyle='#fff6db';b.font='13px sans-serif';
          b.fillText(report.label||'自填 · 北京时间',left+78,top+12,149);b.fillText(report.stamp,left+78,top+30,149);b.textAlign='start';
        }
      } else labels();
      el('plus').disabled=zoom>=8;el('minus').disabled=zoom<=.8;
      draw();
    }

    // Sweep the other service directions as short lines, never as vessel markers.
    function sweep(path,fraction) {
      let i=0, previousPos=null;
      const {nodes,total}=path;
      context.lineWidth=1.8;
      for(let j=0;j<=10;j++) {
        const d=(fraction-(10-j)*.008)*total;
        if (d<0)continue;
        while(i<nodes.length-2 && nodes[i+1].distance<d)i++;
        const a=nodes[i],c=nodes[i+1];
        const t=(d-a.distance)/(c.distance-a.distance||1);
        const pos=project(a.lon+(c.lon-a.lon)*t,a.lat+(c.lat-a.lat)*t);
        const [x,y,z]=pos;
        if(z<=0 || labelBounds.some(([l,b,r,e])=>x>=l-2&&x<=r+2&&y>=b-2&&y<=e+2)) {
          previousPos=null;continue;
        }
        if(previousPos) {
          context.strokeStyle='rgba(160,246,232,'+(j*.075)+')';
          context.beginPath();context.moveTo(previousPos[0],previousPos[1]);context.lineTo(x,y);context.stroke();
        }
        previousPos=pos;
      }
    }

    function draw() {
      if (!selected||!ready||!width)return;
      context.clearRect(0,0,width,height);
      context.drawImage(base,0,0,width,height);
      if (report||selected.story)return;
      if(selected.mode==='sea' && playing) {
        context.save();
        let order=0;
        for(const candidate of data.routes) {
          if(candidate.group!==selected.group || candidate===selected)continue;
          sweep(paths.get(candidate.id),(position+.21*(++order))%1);
        }
        context.restore();
      }
      const route=paths.get(selected.id), nodes=route.nodes, d=position*route.total;
      let next=1;
      while(next<nodes.length-1&&nodes[next].distance<d)next++;
      const from=nodes[next-1],to=nodes[next];
      const part=(d-from.distance)/(to.distance-from.distance||1);
      const [x,y,z]=project(from.lon+part*(to.lon-from.lon),from.lat+part*(to.lat-from.lat));
      if (z<=0)return;
      const a=project(from.lon,from.lat),e=project(to.lon,to.lat);
      context.save();
      context.translate(x,y);context.rotate(Math.atan2(e[1]-a[1],e[0]-a[0]));
      context.shadowColor='#ffbb56';context.shadowBlur=12;
      context.beginPath();context.moveTo(9,0);context.lineTo(-6,-5);context.lineTo(-3,0);context.lineTo(-6,5);context.closePath();
      context.lineWidth=2;context.strokeStyle='#653914';context.stroke();context.fillStyle='#fff6d8';context.fill();
      context.restore();
      // Port captions always win over the moving arrow.
      for(const [l,t,r,bt] of labelBounds) {
        if (x<l-22||x>r+22||y<t-22||y>bt+22)continue;
        const w=r-l,h=bt-t;
        context.drawImage(base,l*scale,t*scale,w*scale,h*scale,l,t,w,h);
      }
    }

    function tick(now) {
      frame=0;
      if (!playing || !ready || !visible || document.hidden || report || selected?.story)return;
      if (!previous || now-previous>=32) {
        if (previous)position=(position+Math.min(80,now-previous)/18000)%1;
        previous=now;
        draw();
      }
      frame=requestAnimationFrame(tick);
    }
    function schedule() {
      cancelAnimationFrame(frame);previous=0;
      if(playing && ready && visible && !document.hidden && !report && !selected?.story)frame=requestAnimationFrame(tick);
    }
    function setPlaying(next) {
      playing=next;
      play.textContent=playing?'暂停演示':'播放演示';
      play.setAttribute('aria-pressed',String(playing));schedule();
    }
    function recenter() {
      [lon,lat]=report?[report.lon,report.lat]:selected.center;
      zoom=report?(report.source?7:1):selected.zoom;
      backdrop();
    }
    function resize() {
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      width=w;height=h;scale=Math.min(devicePixelRatio||1,2);
      for(const layer of [canvas,base]) {layer.width=Math.round(w*scale);layer.height=Math.round(h*scale);}
      b.setTransform(scale,0,0,scale,0,0);context.setTransform(scale,0,0,scale,0,0);
      backdrop();
    }
    function orient(dx,dy) {
      lon=((lon+dx+540)%360)-180;lat=clamp(lat+dy,-85,85);
      if(!rotating)rotating=requestAnimationFrame(()=>{rotating=0;backdrop(!!mouse);});
    }
    function scaleBy(factor) {zoom=clamp(zoom*factor,.8,8);backdrop();}
    canvas.addEventListener('pointerdown',event=>{
      if(!event.isPrimary||event.button!==0)return;
      canvas.setPointerCapture(event.pointerId);
      mouse={id:event.pointerId,x:event.clientX,y:event.clientY};
    });
    canvas.addEventListener('pointermove',event=>{
      if(!mouse||mouse.id!==event.pointerId||!radius)return;
      orient((mouse.x-event.clientX)*60/radius,(event.clientY-mouse.y)*60/radius);
      mouse.x=event.clientX; mouse.y=event.clientY;
    });
    canvas.addEventListener('lostpointercapture',()=>{mouse=null;backdrop();});
    canvas.addEventListener('keydown',event=>{
      const keys={ArrowLeft:()=>orient(-10/zoom,0),ArrowRight:()=>orient(10/zoom,0),
        ArrowUp:()=>orient(0,10/zoom),ArrowDown:()=>orient(0,-10/zoom),Home:recenter,
        '+':()=>scaleBy(1.4),'-':()=>scaleBy(1/1.4)};
      if(Object.hasOwn(keys,event.key)){event.preventDefault();keys[event.key]();}
    });
    play.addEventListener('click',()=>setPlaying(!playing));
    el('plus').addEventListener('click',()=>scaleBy(1.4));
    el('minus').addEventListener('click',()=>scaleBy(1/1.4));
    el('reset').addEventListener('click',recenter);
    document.addEventListener('visibilitychange',schedule);
    motion.addEventListener('change',e=>{if(e.matches)setPlaying(false);});
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;schedule();}).observe(canvas);
    setPlaying(playing);
    // Keep the route usable if the local coastline is late or missing. Never reset the camera on retry.
    const status=el('loading');
    async function loadCoast() {
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),8000);
      status.replaceChildren('正在加载海岸线…');
      status.hidden=false;
      try {
        const res=await fetch('shipping-coast.json?rev=91ffbef199c3',{
          credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal,
          integrity:'sha256-kf++8ZnDuYJepQfqAFJRZ5N3ZrlawHtRh7OKw7X78zs='
        });
        if(!res.ok)throw Error('coast unavailable');
        coast=paintCoast(await res.json());
        backdrop();
        status.hidden=true;
      } catch {
        coast=null;
        const retry=document.createElement('button');
        retry.type='button';retry.textContent='重新加载';
        retry.addEventListener('click',loadCoast,{once:true});
        status.replaceChildren('海岸线没加载出来，仍能看航线。',retry);
      } finally {clearTimeout(timeout);}
    }
    ready=true;resize();schedule();
    status.classList.add('ship-coast-status');
    loadCoast();
    return {
      available:()=>ready,
      mark(value){report=value;recenter();schedule();},
      show(route){
        if(route.combined)paths.set(route.id,connect(route.way,data.ports));
        selected=route;position=route.combined?0:.48;recenter();schedule();
      }
    };
  }
  window.HainanShippingGlobe={mount};
})();
