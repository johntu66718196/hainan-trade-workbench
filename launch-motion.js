/* The tower, palms, rocket and smoke all come from the same Wenchang print. */
(() => {
  'use strict';

  const sourceWidth = 1672;
  const coast = { x: 605, y: 0, w: 1067, h: 794 };
  const exhaustOrigin = { x: 1288, y: 745 };
  let layers;

  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = value => {
    const p = clamp(value);
    return p * p * (3 - 2 * p);
  };

  function surface(w, h, read = false) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas.getContext('2d', {willReadFrequently: read});
  }

  function prepare(original) {
    if (layers) return;
    const source = surface(sourceWidth, 941, true);
    const patch = surface(coast.w, coast.h);
    const smoke = surface(coast.w, coast.h);
    const foreground = surface(coast.w, coast.h);
    const vehicle = surface(18, 63);
    if (!source || !patch || !smoke || !foreground || !vehicle) return;
    source.drawImage(original, 0, 0, sourceWidth, 941);
    let sheet;
    try { sheet = source.getImageData(0, 0, sourceWidth, 941).data; }
    catch { return; }
    const sky = patch.createImageData(coast.w, coast.h);
    const vapor = smoke.createImageData(coast.w, coast.h);
    const shore = foreground.createImageData(coast.w, coast.h);
    const rocket = vehicle.createImageData(18, 63);

    for (let x = coast.x; x < sourceWidth; x++) {
      let lastCloud = -1;
      const span = (x-coast.x) % 1200;
      const donorX = span <= 600 ? 600-span : span-600;
      const edge = smooth((x-coast.x)/98);
      for (let y = coast.y; y < coast.y + coast.h; y++) {
        const from = (y * sourceWidth + x) * 4;
        const to = ((y - coast.y) * coast.w + x - coast.x) * 4;
        const red = sheet[from], green = sheet[from+1], blue = sheet[from+2];
        // Ivory and apricot on indigo. Teal silhouettes near the horizon belong to the coast.
        const coverage = clamp((red - 48) / 38) * clamp((red - blue + 65) / 58);
        const coastalInk = y >= 648 ? clamp((green-blue+38)/28)*clamp((green-red-13)/22) : 0;
        // Extend the existing empty sky across the whole right side with a soft join. A
        // cutout shaped like the old plume would still leave a visible photographic ghost.
        const skySample = (y*sourceWidth + donorX)*4;
        sky.data[to] = sheet[skySample];
        sky.data[to+1] = sheet[skySample+1];
        sky.data[to+2] = sheet[skySample+2];
        sky.data[to+3] = 255*edge*smooth((coast.h-y)/16)*(1-coastalInk);

        if (x >= 1279 && x < 1297 && y >= 165 && y < 228) {
          const i = ((y - 165) * 18 + x - 1279) * 4;
          for (let k = 0; k < 3; k++) rocket.data[i+k] = sheet[from+k];
          rocket.data[i+3] = 255 * coverage;
        }

        // The narrow contrail joins the right smoke lobe along this sloping contour.
        const smokeTop = x >= 1263 && x <= 1305 ? 489 - (x-1263)*.65 : 455;
        if (y < smokeTop) continue;
        if (coverage > .82) lastCloud = from;
        const underLand = coastalInk > .16 && coverage < .82 && lastCloud >= 0;
        if (coverage > 0 || underLand) {
          const src = underLand ? lastCloud : from;
          for (let k=0; k<3; k++) vapor.data[to+k] = sheet[src+k];
          vapor.data[to+3] = underLand ? 255 : 255 * coverage;
        }
        if (coastalInk > 0 && coverage < 1) {
          // Reprint the trellis and trees over the breathing cloud, including their cutouts.
          for (let k=0; k<3; k++) shore.data[to+k]=sheet[from+k];
          shore.data[to+3] = 255 * coastalInk * (1 - coverage);
        }
      }
    }
    patch.putImageData(sky, 0, 0);
    smoke.putImageData(vapor, 0, 0);
    foreground.putImageData(shore, 0, 0);
    vehicle.putImageData(rocket, 0, 0);
    layers = {patch:patch.canvas, smoke:smoke.canvas, coast:foreground.canvas, vehicle:vehicle.canvas};
  }

  function reflections(c, t, lift) {
    for (let i=0; i<16; i++) {
      const lane = i / 16;
      const wave = t * (.63 + lane*.45) + i*2.04;
      const x = 1060 + (i*71)%505 + Math.sin(wave*.57)*15;
      const y = 810 + lane*125 + Math.sin(wave*.41)*1.8;
      const length = (7 + lane*18) * (.76 + Math.sin(wave)*.38);
      c.fillStyle = i%3 === 0 ? 'rgba(252,221,170,'+(.25+lift*.18)+')' : 'rgba(177,204,199,.38)';
      c.beginPath(); c.moveTo(x-length,y);
      c.quadraticCurveTo(x,y-2,x+length,y+.1);
      c.lineTo(x-length*.22,y+1.7); c.closePath(); c.fill();
    }
  }

  function trail(c, t, nozzle, x, lift) {
    const depth = exhaustOrigin.y - nozzle;
    if (depth < 2) return;
    const w = 7 + 21*lift;
    const drift = 2.7*Math.sin(t*.76) + .7*Math.sin(t*2.1);
    const bottom = exhaustOrigin.y;
    const y = Math.max(-48, nozzle);
    const d = bottom-y;
    const ox = exhaustOrigin.x;
    c.fillStyle = '#f8dfbe';
    c.beginPath();
    c.moveTo(x-1.7,y);
    c.bezierCurveTo(x-2+drift,y+d*.21,ox-w*.18-drift,y+d*.59,ox-w*.69,bottom-75*lift);
    c.quadraticCurveTo(ox-w*.78,bottom-35,ox-w*1.2,bottom);
    c.lineTo(ox+w*1.3,bottom);
    c.bezierCurveTo(ox+w*.63,bottom-57,ox+w*.15+drift,y+d*.43,x+1.8,y);
    c.closePath(); c.fill();
    c.fillStyle='#f8bc85';
    c.beginPath(); c.moveTo(x,y+15);
    c.bezierCurveTo(x+drift,y+d*.58,ox-3,bottom-95,ox-w*.41,bottom);
    c.lineTo(ox+w*.6,bottom);
    c.quadraticCurveTo(ox+w*.12+drift,y+d*.69,x,y+15);
    c.closePath(); c.fill();
  }

  function draw(c, time, page, reduced) {
    if (reduced || !layers) return;
    const t = Math.max(0,time);
    const fuelTime = Math.min(t, 21);
    const rise = 14*fuelTime + 1.6*fuelTime*fuelTime;
    const nozzle = 740-rise;
    const lift = smooth(t/14);
    const x = exhaustOrigin.x + smooth((t-8)/13)*14;
    const bodyScale = 1.4-.50*lift;
    c.save();
    c.scale(1000/sourceWidth,1000/sourceWidth);
    c.drawImage(layers.patch,coast.x,coast.y);

    // A drifting bank of sea-level vapor continues to expand and fold after the rocket leaves.
    const spread = .22 + .79*(1-Math.exp(-t/5.6));
    const billow = .09 + .91*(1-Math.exp(-t/7.9));
    c.save();
    c.translate(exhaustOrigin.x + Math.sin(t*.26)*7*lift,exhaustOrigin.y);
    c.scale(spread + .022*Math.sin(t*.32)*lift,billow + .037*Math.sin(t*.47)*lift);
    c.drawImage(layers.smoke,coast.x-exhaustOrigin.x,coast.y-exhaustOrigin.y);
    c.restore();

    c.save();
    c.globalAlpha = 1-smooth((t-18)/16);
    if (c.globalAlpha > 0) trail(c,t,nozzle,x,lift);
    c.restore();
    if (nozzle>-5) {
      c.drawImage(layers.vehicle,x-9*bodyScale,nozzle-63*bodyScale,18*bodyScale,63*bodyScale);
    }
    c.drawImage(layers.coast,coast.x,coast.y);
    reflections(c,t,lift);
    c.restore();
  }

  window.VoyageLaunchMotion = {prepare,draw};
})();
