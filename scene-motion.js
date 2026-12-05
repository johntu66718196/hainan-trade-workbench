/* The coordinates are traced against the 1672 × 941 paper prints. */
(() => {
  'use strict';

  const artWidth = 1000;
  const artHeight = 941 / 1672 * artWidth;
  const mobile = window.matchMedia('(max-width: 760px)');
  const framing = {
    cargo: [.78, .53, .82],
    launch: [.78, .50, .83],
    shore: [.67, .55, .74],
    arcade: [.72, .51, .79],
    city: [.71, .42, .74],
    ascent: [1, .12, 1],
    earth: [.80, .52, .76]
  };
  const tau = Math.PI * 2;
  const phase = value => value - Math.floor(value);
  const envelope = progress => Math.min(1, progress * 10, (1 - progress) * 10);

  function ink(c, color, path) {
    c.fillStyle = color;
    c.fill(path);
  }

  const wing = new Path2D('M-10 -3 Q-6 -4 -1 -1.2 Q3 -5 9 -4 Q4 -2 1.5 .2 L-.2 1.6 L-2 .5 Q-6 -2 -10 -3Z');
  // Each bird is cut from a single tapered ink silhouette.
  function swifts(c, time, x, y, direction, count, size, color) {
    for (let i = 0; i < count; i++) {
      const wingbeat = time * 2.6 + i * 2.1;
      const glide = Math.sin(time * .12 + i * .15);
      c.save();
      c.translate(x - direction * i * 16, y + Math.sin(i * 2.1) * 7 + glide * (4 + i));
      c.rotate(direction * Math.sin(time * .32 + i * .6) * .09);
      c.scale(direction * size * (1 - i * .12), size * (.80 + .25 * Math.sin(wingbeat)));
      ink(c, color, wing);
      c.restore();
    }
  }

  function travelingBirds(c, t, y, options) {
    const p = phase(t / options.duration + options.offset);
    const left = mobile.matches ? 488 : 520;
    const span = mobile.matches ? 405 : 580;
    const x = left + span * (options.direction > 0 ? p : 1-p);
    c.save();
    c.globalAlpha *= envelope(p) * .81;
    swifts(c, t, x, y - Math.sin(p * Math.PI) * 24, options.direction,
      options.count, options.size, options.color);
    c.restore();
  }

  const sailCloth = new Path2D('M1 -27 Q-3 -15 -11 -4 L1 -4 Z');
  const sailJib = new Path2D('M3 -22 L13 -5 L3 -5 Z');
  const sailHull = new Path2D('M-14 -3 L15 -3 L10 0 L-9 0 Z');
  const seaRipples = [
    [716, 368, 53, 1.6], [598, 418, 85, 3.1], [828, 331, 34, .3],
    [641, 396, 63, 5.2], [897, 308, 30, 4.4], [561, 456, 58, 2.3]
  ];
  const surfEdge = new Path2D('M419 516 Q485 484 530 480 C567 475 580 457 609 458 C680 449 727 429 739 404 C744 382 772 375 803 366 C848 353 880 347 885 334');

  function shore(c, t) {
    // A shallow, broken line advances onto the sand and then recedes.
    c.save();
    const tide = Math.sin(t * .55);
    c.translate(tide * 3, tide * 2.5);
    c.strokeStyle = 'rgba(252,239,207,.72)';
    c.lineWidth = 2.4;
    c.setLineDash([18, 8, 39, 14, 8, 30]);
    c.lineDashOffset = -(t * 4 % 117);
    c.stroke(surfEdge);
    c.restore();
    for (const [x,y,length,offset] of seaRipples) {
      const halfWave = Math.sin(t * .55 + offset);
      c.save();
      c.translate(x + halfWave * 5, y + Math.sin(t * .55 + offset - .8) * 4);
      c.rotate(-.22);
      c.scale(.75 + .23 * halfWave, 1);
      c.fillStyle = 'rgba(248,230,192,' + (.47 + .22 * halfWave) + ')';
      c.beginPath();
      c.moveTo(-length/2, .5);
      c.bezierCurveTo(-length*.12, .8, -length*.10, -5, 0, -4);
      c.bezierCurveTo(length*.14, -4, length*.22, -.3, length/2, -2);
      c.bezierCurveTo(length*.2, .5, length*.02, -1.5, -length*.1, .1);
      c.closePath(); c.fill();
      c.restore();
    }
    for (let i = 0; i < 2; i++) {
      const p = phase(t / (46 + i * 15) + (i ? .78 : .39));
      const x = i ? 880 - p * 288 : 580 + p * 330;
      const y = i ? 263 + Math.sin(p * Math.PI) * 6 : 280 + Math.sin(p * Math.PI) * 11;
      const size = i ? .40 : .70;
      c.save();
      c.translate(x, y);
      c.scale(i ? -size : size, size);
      c.globalAlpha *= envelope(p);
      c.fillStyle = 'rgba(252,235,200,.65)';
      c.beginPath(); c.ellipse(-15, 1.5, 20, 1.1, 0, 0, tau); c.fill();
      c.rotate(Math.sin(t * 1.1 + i) * .055);
      ink(c, '#fff0ca', sailCloth);
      ink(c, i ? '#fff0ca' : '#c8784e', sailJib);
      ink(c, '#345956', sailHull);
      c.restore();
    }
    travelingBirds(c,t,168,{duration:35,offset:.48,direction:1,count:3,size:.71,color:'#50726a'});
  }

  const arcadeGaps = new Path2D('M644 320 H722 V440 H644 Z M748 320 H847 V455 H748 Z M880 320 H985 V465 H880 Z');
  const arcadeFloor = new Path2D('M65 553 L614 423 L644 423 Q480 468 513 482 Q537 491 722 431 L750 432 Q611 491 627 500 Q665 523 848 438 L881 440 Q762 505 768 518 Q802 543 880 516 L984 451 L1000 451 L1000 563 L65 563 Z');
  const shutters = new Path2D('M655 160 L693 153 L693 203 L655 208Z M927 107 L973 96 L973 164 L927 171Z');
  const arcadeWall = new Path2D('M619 154 L1000 72 V200 C981 181 908 174 878 268 L847 270 Q802 163 748 280 L723 282 Q696 185 644 279 H619Z');
  function arcadeSun(c,t) {
    c.save(); c.clip(shutters);
    const sweep = Math.sin(t*.33)*22;
    c.strokeStyle='rgba(252,227,175,.43)'; c.lineWidth=9;
    c.beginPath();
    for(const [x,y] of [[678,184],[950,139]]) {
      c.moveTo(x+sweep+18,y-43); c.lineTo(x+sweep-16,y+39);
    }
    c.stroke(); c.restore();
    // The fronds cast soft ink-coloured shadows onto the sunlit wall above the arches.
    c.save(); c.clip(arcadeWall); c.fillStyle='rgba(100,77,53,.17)';
    c.translate(748+Math.sin(t*.23)*8,174+Math.sin(t*.33)*2);
    c.rotate(-.15+Math.sin(t*.38)*.065);
    for(let i=0;i<7;i++) {
      const x=i*10, y=-i*2;
      c.beginPath(); c.moveTo(x,y);
      c.quadraticCurveTo(x-8,y+12,x-29-i*1.5,y+22+i);
      c.quadraticCurveTo(x-14,y+9,x,y); c.fill();
    }
    c.restore();
  }

  function pedestrian(c, t, x, y, size, direction, coat) {
    const stride = t * 3.4;
    const fore = Math.sin(stride);
    c.save();
    c.translate(x, y);
    c.scale(size * direction, size);
    c.fillStyle = 'rgba(49,81,74,.18)';
    c.beginPath(); c.ellipse(-4, 0, 8, 1.1, -.06, 0, tau); c.fill();
    c.translate(0, Math.cos(stride * 2) * .32);
    c.lineCap = 'round'; c.lineWidth = 2;
    for (const sign of [-1, 1]) {
      c.strokeStyle = sign < 0 ? '#53746a' : '#365a55';
      c.beginPath(); c.moveTo(0,-8);
      c.lineTo(sign * fore * 2 + 1, -4);
      c.lineTo(sign * fore * 4, -.6);
      c.stroke();
    }
    c.fillStyle = coat;
    c.beginPath(); c.moveTo(-1.7,-15); c.quadraticCurveTo(1,-16,2.2,-14);
    c.lineTo(2.6,-7.1); c.lineTo(-3,-7.2); c.closePath(); c.fill();
    c.strokeStyle = coat; c.lineWidth=1.5;
    c.beginPath(); c.moveTo(.4,-13); c.lineTo(-fore*2.7, -9.1); c.stroke();
    c.fillStyle = '#395750';
    c.beginPath(); c.arc(.55,-17.3,2,0,tau); c.fill();
    c.restore();
  }

  function arcade(c, t, page) {
    // The walkers pass behind the printed columns, emerging through each arch.
    const variation = [3,4,7,9].indexOf(page);
    arcadeSun(c,t+variation);
    c.save();
    c.clip(arcadeFloor);
    c.translate(Math.sin(t*.20 + variation) * 15, Math.sin(t*.25) * 1.6);
    c.transform(1,-.10,-1.25,.82,0,0);
    c.fillStyle='rgba(35,75,65,.20)';
    for (let i=0;i<7;i++) {
      c.beginPath(); c.ellipse(1770 + i*40, 862-i*3, 9+i*.8, 148, -.09+i*.017, 0,tau); c.fill();
    }
    c.restore();
    c.save();
    c.clip(arcadeGaps);
    for (let i=0;i<3;i++) {
      const p = phase(t/(47+i*7) + i*.33 + variation * .08 + .17);
      const direction = i===1 ? -1 : 1;
      const x = direction>0 ? 617+p*382 : 1000-p*382;
      pedestrian(c,t+i*1.4,x,421+(x-617)*.079, .85+i*.08, direction,
        i===1?'#b97350':'#4e7369');
    }
    c.restore();
    travelingBirds(c,t,(mobile.matches?144:112)+variation*7,{duration:38,offset:.35+variation*.12,direction:1,count:2,size:.76,color:'#475f54'});
  }

  const glass = new Path2D('M785 200 Q817 192 850 200 L846 218 H851 V354 H784 V219 H789 Z M870 314 Q871 168 898 136 Q911 124 921 141 Q948 179 950 308 Q927 301 920 331 Q899 327 887 346 L871 352 Z');
  const ferryHull = new Path2D('M-22 -3 L23 -3 L18 .5 L-15 .5 Z');
  const ferryCabin = new Path2D('M-13 -4 L-10 -8 H8 L14 -4 Z');
  function city(c, t, page) {
    const variation = [5,6,8,11].indexOf(page);
    c.save();
    c.clip(glass);
    c.fillStyle = 'rgba(253,230,190,.17)';
    const dx = Math.sin(t*.17+variation) * 90;
    for(let i=0;i<2;i++) {
      const x=804+dx+i*98;
      c.beginPath(); c.moveTo(x,119); c.lineTo(x+18,119);
      c.lineTo(x-59,359); c.lineTo(x-77,359); c.closePath(); c.fill();
    }
    c.restore();
    const ferryPhase = phase(t/48+variation*.12+.45);
    const ferryX = 365 + (variation%2 ? 1-ferryPhase : ferryPhase) * 352;
    c.save();
    c.globalAlpha *= envelope(ferryPhase);
    c.translate(ferryX,504 + Math.sin(t*.64)*.6);
    c.scale(variation%2?-1:1,1);
    c.fillStyle = 'rgba(253,237,199,.7)';
    c.beginPath(); c.ellipse(-24,1.9,26,1.1,0,0,tau); c.fill();
    ink(c,'#f3d9a8',ferryCabin);
    c.fillStyle='#456b66'; c.fillRect(-7,-6.7,12,1.4);
    ink(c,'#394e57',ferryHull);
    c.restore();
    for(let i=0;i<2;i++) {
      const p=phase(t/(56+i*11)+i*.47+variation*.11+.28);
      const x=639+(i?p:1-p)*381;
      const depth=(x-639)/381;
      c.save(); c.globalAlpha*=envelope(p);
      pedestrian(c,t+i,x,457+depth*depth*34,.41+depth*.36,i?1:-1,i?'#945d42':'#526d62');
      c.restore();
    }
    travelingBirds(c,t,166-variation*9,{duration:34+variation*2,offset:.42+variation*.1,direction:-1,count:3,size:.65,color:'#526760'});
  }

  let satelliteArt;
  // Lift the original ink silhouette so the spacecraft itself can drift on its printed track.
  function loadSatelliteInk() {
    if (satelliteArt) return satelliteArt;
    satelliteArt={};
    const original=new Image();
    original.onload=() => {
      const tile=document.createElement('canvas'), repair=document.createElement('canvas');
      const w=94,h=44;
      tile.width=repair.width=w; tile.height=repair.height=h;
      const inkContext=tile.getContext('2d',{willReadFrequently:true}), sky=repair.getContext('2d');
      if(!inkContext || !sky) return;
      const ratio=original.naturalWidth/artWidth;
      inkContext.drawImage(original,890*ratio,42*ratio,w*ratio,h*ratio,0,0,w,h);
      sky.drawImage(original,890*ratio,92*ratio,w*ratio,h*ratio,0,0,w,h);
      // Only the spacecraft pixels are patched. The surrounding paper retains its original grain.
      try {
        const data=inkContext.getImageData(0,0,w,h);
        for(let i=0;i<data.data.length;i+=4) {
          const brightness=(data.data[i]+data.data[i+1])*.5;
          data.data[i+3]=Math.max(0,Math.min(255,(brightness-44)*6));
        }
        inkContext.putImageData(data,0,0);
      } catch { return; }
      sky.globalCompositeOperation='destination-in'; sky.drawImage(tile,0,0);
      satelliteArt.tile=tile; satelliteArt.repair=repair;
    };
    original.src=window.FILM_ASSETS?.ascent || 'ascent.webp';
    return satelliteArt;
  }

  const uplink = [[723,437],[706,299],[748,167],[888,88]];
  const horizon = [[408,558],[534,287],[803,154],[1005,145]];
  const survey = [[543,302],[691,140],[877,75],[1043,95]];

  function curvePoint(curve, p) {
    const q=1-p;
    return [0,1].map(k=>q*q*q*curve[0][k]+3*q*q*p*curve[1][k]+3*q*p*p*curve[2][k]+p*p*p*curve[3][k]);
  }

  function movingTrace(c, curve, progress, length, color, thickness) {
    const start=Math.max(0,progress-length);
    c.save(); c.globalAlpha*=envelope(progress); c.strokeStyle=color; c.lineWidth=thickness; c.lineCap='round';
    c.beginPath();
    for(let i=0;i<=10;i++) {
      const [x,y]=curvePoint(curve,start+(progress-start)*i/10);
      if(i===0) c.moveTo(x,y); else c.lineTo(x,y);
    }
    c.stroke();
    const [x,y]=curvePoint(curve,progress);
    c.fillStyle=color; c.beginPath(); c.arc(x,y,thickness*1.09,0,tau); c.fill();
    c.restore();
  }

  function signal(c, x, y, phaseValue) {
    c.save();
    const p=phase(phaseValue);
    c.globalAlpha *= (1-p)*.54;
    c.beginPath(); c.arc(x,y,3+p*17,0,tau);
    c.strokeStyle='#f8d2a2'; c.lineWidth=1.2; c.stroke();
    c.restore();
  }

  function ascent(c, t, page) {
    const lead = page===13?.42:0;
    const art = loadSatelliteInk();
    const dx=-6+Math.sin(t*.22+lead)*12, dy=3-dx*.44;
    if(art.tile) {
      c.drawImage(art.repair,890,42);
      c.save(); c.translate(936+dx,65+dy);
      c.rotate(Math.sin(t*.19+lead)*.045);
      c.drawImage(art.tile,-46,-23); c.restore();
    }
    for(let i=0;i<2;i++) {
      movingTrace(c,uplink,phase(t/(page===13?8.8:9.8)+i*.5+lead+.12),.092,i?'#ffdaaa':'#f4b781',2.5);
      signal(c,723,437,t/5+i*.5);
    }
    if(art.tile) signal(c,936+dx,65+dy,t/6+.2);
    // Occasional short, pale streaks cross the upper sky behind the transmission.
    const p=phase(t/17+lead+.51);
    movingTrace(c,[[552,150],[650,128],[733,92],[821,42]],p,.048,'rgba(223,227,215,.48)',1.1);
  }

  const sensorPanel = new Path2D('M-13 -3 H-4 V2 H-13Z M4 -3 H13 V2 H4Z');
  function orbitPosition(angle) {
    const rx=mobile.matches?102:156, ry=mobile.matches?33:44;
    const dx=rx*Math.cos(angle), dy=ry*Math.sin(angle);
    return [(mobile.matches?713:826)+dx, (mobile.matches?153:137)+dy-dx*.31];
  }
  function earth(c,t) {
    const angle=t/47*tau+2.5;
    c.save();
    const [x,y]=orbitPosition(angle);
    c.globalAlpha*=.90;
    c.strokeStyle='rgba(226,209,177,.56)'; c.lineWidth=.9;
    c.setLineDash([2,5]); c.beginPath();
    for(let i=0;i<=14;i++) {
      const point=orbitPosition(angle-.69+.69*i/14);
      if(i===0)c.moveTo(...point); else c.lineTo(...point);
    }
    c.stroke(); c.setLineDash([]);
    c.translate(x,y); c.rotate(-.32+Math.sin(angle)*.16);
    ink(c,'#9daaad',sensorPanel);
    c.fillStyle='#e9d4af';c.fillRect(-2.9,-3.5,5.8,6.5);
    c.fillStyle='#728789'; c.fillRect(-8,-2.8,.8,4.6);c.fillRect(8,-2.8,.8,4.6);
    c.restore();
    movingTrace(c,horizon,phase(t/12+.23),.075,'#f8cf9e',2);
    movingTrace(c,survey,phase(t/15+.14),.024,'rgba(231,232,210,.62)',1.05);
  }

  const painters = {shore, arcade, city, ascent, earth};
  function prepare(scene, image) {
    const art = scene === 'cargo' ? window.VoyageCargoMotion :
      scene === 'launch' ? window.VoyageLaunchMotion : null;
    if (!art) return;
    try {
      art.prepare(image);
      painters[scene] = art.draw;
    } catch (error) {
      // The approved still remains available if this browser cannot extract the moving layer.
      console.warn('场景使用静态原画', scene, error);
    }
  }
  function draw(c,{scene,page,time,width,height,reduced}) {
    const paint=painters[scene];
    if(!paint || !width || !height) return;
    const [desktopX,desktopY,mobileX]=framing[scene];
    const fillHeight = mobile.matches && scene !== 'cargo' && scene !== 'launch';
    const scale = fillHeight ? height/artHeight : Math.max(width/artWidth,height/artHeight);
    const offsetX=(width-artWidth*scale)*(mobile.matches?mobileX:desktopX);
    const offsetY=(height-artHeight*scale)*(mobile.matches?.5:desktopY);
    c.save();
    c.translate(offsetX,offsetY); c.scale(scale,scale);
    paint(c,reduced?5:time,page,reduced);
    c.restore();
  }
  window.VoyageSceneMotion={draw, prepare};
})();
