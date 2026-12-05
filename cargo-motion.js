/* The rig, its shadow and both hoist lines are registered to the approved Yangpu print. */
(() => {
  'use strict';
  const left = 1103, patchWidth = 390, patchHeight = 673;
  const rigOutline = new Path2D('M1104 408 L1115 396 1123 355 1216 340 1219 277 1239 274 1248 295 1372 254 1372 232 1391 231 1402 279 1440 290 1488 298 1488 463 1200 572 1104 549Z');
  const shadowOutline = new Path2D('M1107 629 L1151 610 1150 597 1177 590 1196 596 1363 528 1472 556 1472 569 1234 670 1107 643Z');
  const anchors = [[1236,281],[1382,237]];
  let art;

  function surface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function extract(image, outline, bounds, coverage) {
    const [x, y, width, height] = bounds;
    const canvas = surface(width, height);
    const c = canvas.getContext('2d', {willReadFrequently:true});
    c.translate(-x, -y);
    c.clip(outline);
    c.drawImage(image, 0, 0);
    const rgba = c.getImageData(0, 0, width, height);
    const pixels = rgba.data;
    for (let i=0; i<pixels.length; i+=4) {
      const alpha = coverage(pixels[i], pixels[i+1], pixels[i+2]);
      pixels[i+3] *= Math.max(0, Math.min(1, alpha));
    }
    c.putImageData(rgba,0,0);
    return {canvas, pixels, x, y, width, height};
  }

  function prepare(image) {
    if (art || !image.naturalWidth) return;
    const rig = extract(image, rigOutline, [left,228,patchWidth,347], (r,g,b) =>
      Math.min((r-g-24)/16,(g-b+2)/12));
    const shadow = extract(image, shadowOutline, [1106,529,369,140], (r,g,b) =>
      Math.min((g-r-16)/14,(b-r-15)/14));
    const patch = surface(patchWidth, patchHeight);
    const c = patch.getContext('2d',{willReadFrequently:true});
    c.drawImage(image,-left,0);
    // Expose sea and deck as the box rises. Extend the local colour at each edge,
    // preserving the open cutouts in the spreader and the diagonal shapes of the deck.
    const rgba = c.getImageData(0,0,patchWidth,patchHeight);
    const original = new Uint8ClampedArray(rgba.data);
    const sampler=surface(image.naturalWidth,image.naturalHeight);
    const samplerContext=sampler.getContext('2d',{willReadFrequently:true});
    samplerContext.drawImage(image,0,0);
    const texels=samplerContext.getImageData(0,0,image.naturalWidth,image.naturalHeight).data;
    const mask = new Uint8Array(patchWidth*patchHeight);
    for(let y=0; y<rig.height; y++) for(let x=0; x<rig.width; x++) {
      if(rig.pixels[(y*rig.width+x)*4+3]<36) continue;
      for (let dy=-1;dy<=1;dy++) {
        const pos=(y+rig.y+dy)*patchWidth+x;
        mask.fill(1,pos-1,pos+2);
      }
    }
    function copy(dst, src) {
      rgba.data[dst]=original[src];
      rgba.data[dst+1]=original[src+1];
      rgba.data[dst+2]=original[src+2];
    }
    // Continue the printed railing along its vanishing line and the two exposed
    // deck edges under the box. Grain comes from matching ink on this same print.
    function texture(dst, sx, sy) {
      const src=(Math.round(sy)*image.naturalWidth+Math.round(sx))*4;
      for(let i=0;i<3;i++) rgba.data[dst+i]=texels[src+i];
    }
    function cream(dst,x,y) { texture(dst,1142+(x%24),574+(y%16)); }
    for(let row=228;row<578;row++) for(let col=0;col<patchWidth;col++) {
      if(!mask[row*patchWidth+col]) continue;
      const x=left+col, dst=(row*patchWidth+col)*4;
      const deckEdge=Math.max(574-.474*(x-1102),544+.22*(x-1497));
      if(row>=deckEdge) cream(dst,x,row);
      else if(x>=1380 && row>307+.19*(x-1485) && row<440+.22*(x-1485))
        texture(dst,1486+x%16,358+row%69);
      else if(row>=467-.49*(x-1280)) {
        // The vertical ribs exposed at the right have to meet their own printed ribs.
        const samplingTop=Math.ceil(570-(x-1197)*.37)+3;
        const available=Math.floor(deckEdge)-samplingTop-2;
        const sy=samplingTop+Math.abs(row-samplingTop)%Math.max(1,Math.min(available,24));
        const sample=(sy*image.naturalWidth+x)*4;
        if(x>=1340 && available>6 && texels[sample]<125 && texels[sample+1]>texels[sample]+25)
          texture(dst,x,sy);
        else texture(dst,1440+(x-1440+128*32)%32,482+row%23);
      }
      else {
        const sx=1033+(x-1033)%40, sy=row+(x-sx)*.681;
        if(sy>=474-.681*(sx-1060)-4 && sy<=557-.681*(sx-1060))
          texture(dst,sx,sy);
        else texture(dst,460+(x%390),16+(row%140));
      }
    }
    for(const [cx,end] of anchors) {
      for(let y=0;y<=end+1;y++) for(let x=cx-4;x<=cx+4;x++){
        if(mask[y*patchWidth+x-left]) continue;
        copy((y*patchWidth+x-left)*4,(y*patchWidth+x-left-9)*4);
      }
    }
    const neighbours=[-shadow.width,0,shadow.width,-1,1];
    for(let y=1;y<shadow.height-1;y++) for(let x=1;x<shadow.width-1;x++){
      const i=y*shadow.width+x;
      if(!neighbours.some(d=>shadow.pixels[(i+d)*4+3]>=28)) continue;
      const dst=((y+shadow.y)*patchWidth+x+shadow.x-left)*4;
      cream(dst,x,y);
    }
    c.putImageData(rgba,0,0);
    art={rig,shadow,patch};
  }

  function water(c,t) {
    for(let i=0;i<14;i++){
      const phase=t*.54+i*1.71;
      const x=160+(i*177%882)+Math.sin(phase*.3)*18;
      const y=225+i*39%385+Math.sin(phase)*2.1;
      c.globalAlpha=.17+.11*Math.sin(phase);
      c.strokeStyle='#f8ecca'; c.lineWidth=1.9;
      c.beginPath(); c.moveTo(x-14,y+1);
      c.quadraticCurveTo(x,y+.4,x+18+Math.sin(phase)*6,y-3);
      c.stroke();
    }
    c.globalAlpha=1;
  }

  function draw(c,t,page,reduced){
    if(reduced || !art) return;
    const phase=t*Math.PI*2/14;
    const lift=(1-Math.cos(phase))*.5;
    const dx=-15*lift+Math.sin(phase)*4, dy=-75*lift;
    c.save();
    c.scale(1000/1672,1000/1672);
    c.drawImage(art.patch,left,0);
    water(c,t);
    const shadow=art.shadow;
    c.save();
    c.translate(1293+dx*.55,600+dy*.19);
    c.scale(1-lift*.08,1-lift*.08);
    c.globalAlpha=.98-.17*lift;
    c.drawImage(shadow.canvas,shadow.x-1293,shadow.y-600);
    c.restore();
    c.lineWidth=4;
    c.strokeStyle='#21595c';
    for(const [x,y] of anchors) {
      c.beginPath(); c.moveTo(x,0); c.lineTo(x+dx,y+dy+.5); c.stroke();
    }
    c.drawImage(art.rig.canvas,art.rig.x+dx,art.rig.y+dy);
    c.restore();
  }
  window.VoyageCargoMotion={prepare,draw};
})();
