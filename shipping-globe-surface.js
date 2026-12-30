/* 地球表面（WebGL2）：真实卫星影像、海底地形、昼夜光照和大气。
   影像为 NASA Blue Marble Next Generation，地形阴影为 Natural Earth，贴图由 ops/build-globe-textures.cjs 生成。
   先载入全球图，镜头拉近后再载入亚洲、华南、北部湾的细图。create() 返回 null 或 load() 失败时，由 shipping-globe.js 改用普通画法。 */
(() => {
  'use strict';
  // box：西经界、北纬界、经度跨度、纬度跨度，须与 ops/build-globe-textures.cjs 一致。from：达到此缩放才载入
  const TILES = [
    {name:'world', box:[-180, 90, 360, 180], from:0, rev:['90bd15e7d670', 'bc8b8046677e']},
    {name:'asia', box:[30, 50, 120, 70], from:1.25, rev:['51682aed88fd', 'c11225e32318']},
    {name:'south', box:[96, 34, 28, 28], from:4.2, rev:['a84003d63ce6', 'd260a0e11624']},
    {name:'near', box:[101, 26.5, 16, 11], from:8.5, rev:['5b5c710c739a', 'e284e73f25d3']}
  ];
  const RAD = Math.PI / 180;

  const VERTEX = `#version 300 es
  void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;

  const FRAGMENT = `#version 300 es
  precision highp float;
  uniform vec2 uSize, uCenter, uLat;
  uniform float uSharp, uScale, uRadius, uLon, uFrame, uGrid;
  uniform vec4 uBox[4];
  uniform float uOn[4];
  uniform sampler2D tWorld, tWorldSea, tAsia, tAsiaSea, tSouth, tSouthSea, tNear, tNearSea;
  out vec4 color;
  const float PI=3.14159265359, TAU=6.28318530718;
  const vec3 LIGHT=normalize(vec3(-.52,.50,.70));

  float hash(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
  float noise(vec3 x){
    vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
    return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
  }

  // 放大时用三次插值，避免像素块；缩小时用多级贴图
  vec4 smoothTap(sampler2D s, vec2 uv, vec2 size){
    vec2 p=uv*size-.5, f=fract(p); p=floor(p);
    vec2 w0=(1.-f)*(1.-f)*(1.-f)/6., w1=(4.-6.*f*f+3.*f*f*f)/6., w3=f*f*f/6., w2=1.-w0-w1-w3;
    vec2 a=w0+w1, b=w2+w3, pa=(p-.5+w1/a)/size, pb=(p+1.5+w3/b)/size;
    return (textureLod(s,vec2(pa.x,pa.y),0.)*a.x+textureLod(s,vec2(pb.x,pa.y),0.)*b.x)*a.y+
           (textureLod(s,vec2(pa.x,pb.y),0.)*a.x+textureLod(s,vec2(pb.x,pb.y),0.)*b.x)*b.y;
  }
  // 返回 rgb 颜色与 a 海面比例；near 为四周海面比例，用来画浅滩
  vec4 read(sampler2D photo, sampler2D sea, vec2 uv, vec2 dx, vec2 dy, out float near){
    vec2 size=vec2(textureSize(photo,0));
    float rate=max(length(dx*size),length(dy*size));
    // 取比屏幕略细的一级，再与周围比较，加强山脊和河谷
    vec3 c=textureGrad(photo,uv,dx*.8,dy*.8).rgb, around=textureGrad(photo,uv,dx*uSharp,dy*uSharp).rgb;
    c=clamp(c+(c-around)*.62,0.,1.);
    float m=textureGrad(sea,uv,dx,dy).r;
    if(rate<1.){
      vec3 soft=smoothTap(photo,uv,size).rgb, wide=textureLod(photo,uv,1.6).rgb;
      c=mix(clamp(soft+(soft-wide)*.55,0.,1.),c,smoothstep(.75,1.,rate));
      float e=max(rate*.55,.07);
      m=mix(smoothstep(.5-e,.5+e,smoothTap(sea,uv,size).r),m,smoothstep(.75,1.,rate));
    }
    near=textureGrad(sea,uv,dx*13.,dy*13.).r;
    return vec4(c,m);
  }
  vec2 tileUv(vec2 g, vec4 box){
    float dl=mod(g.x-box.x-box.z*.5+PI,TAU)-PI;
    return vec2(dl/box.z+.5,(box.y-g.y)/box.w);
  }
  float tileWeight(vec2 uv, float on){
    vec2 e=.5-abs(uv-.5);
    return on*smoothstep(0.,.07,min(e.x,e.y));
  }
  float gridLine(float deg, float rate, float gap, float px){
    float d=abs(fract(deg/gap+.5)-.5)*gap;
    return (1.-smoothstep(px*.5,px*.5+1.,d/rate))*(1.-smoothstep(gap*.05,gap*.2,rate));
  }

  void main(){
    vec2 css=vec2(gl_FragCoord.x/uScale,uSize.y-gl_FragCoord.y/uScale);
    vec2 p=vec2(css.x-uCenter.x,uCenter.y-css.y)/uRadius;
    float r=length(p), aa=1./(uRadius*uScale);
    float side=smoothstep(-1.05,.75,dot(r>0.?p/r:vec2(0.),normalize(LIGHT.xy)));

    // 球体外：贴着地平线的薄大气，向光一侧亮，背光一侧隐去
    float h=max(r-1.,0.)*mix(1.,uRadius/300.,.55);
    float glow=(exp(-h*62.)*.80+exp(-h*17.)*.22)*(.06+.94*side)*(1.-smoothstep(.12,.30,h));
    vec3 air=mix(vec3(.16,.46,.86),vec3(.55,.84,1.),exp(-h*70.));
    vec4 outer=vec4(vec3(.012,.030,.045)*uFrame*.94,uFrame*.94);
    outer=vec4(outer.rgb*(1.-glow*.5)+air*glow,clamp(outer.a+glow*.85,0.,1.));
    float inside=1.-smoothstep(1.-aa,1.+aa,r);
    if(inside<=0.){ color=outer; return; }

    vec2 q=r>.99985?p*(.99985/r):p;
    float z=sqrt(max(1.-dot(q,q),1e-6));
    vec3 n=vec3(q,z);
    float phi=asin(clamp(z*uLat.y+q.y*uLat.x,-1.,1.));
    float lam=uLon+atan(q.x,z*uLat.x-q.y*uLat.y);
    vec2 g=vec2(lam,phi), gx=dFdx(g), gy=dFdy(g);
    gx.x-=TAU*floor(gx.x/TAU+.5); gy.x-=TAU*floor(gy.x/TAU+.5);

    // 取影像：细图盖在粗图上，边缘渐变
    vec4 s=vec4(.12,.18,.22,1.); float near=1., got;
    vec2 uv1=tileUv(g,uBox[1]), uv2=tileUv(g,uBox[2]), uv3=tileUv(g,uBox[3]);
    float w1=tileWeight(uv1,uOn[1]), w2=tileWeight(uv2,uOn[2]), w3=tileWeight(uv3,uOn[3]);
    if(uOn[0]>0.&&max(max(w1,w2),w3)<1.){
      vec2 k=vec2(1./TAU,-1./PI);
      vec4 a=read(tWorld,tWorldSea,vec2(lam/TAU+.5,.5-phi/PI),gx*k,gy*k,got);
      s=mix(s,a,uOn[0]); near=mix(near,got,uOn[0]);
    }
    if(w1>0.&&max(w2,w3)<1.){
      vec2 k=vec2(1./uBox[1].z,-1./uBox[1].w);
      vec4 a=read(tAsia,tAsiaSea,uv1,gx*k,gy*k,got);
      s=mix(s,a,w1); near=mix(near,got,w1);
    }
    if(w2>0.&&w3<1.){
      vec2 k=vec2(1./uBox[2].z,-1./uBox[2].w);
      vec4 a=read(tSouth,tSouthSea,uv2,gx*k,gy*k,got);
      s=mix(s,a,w2); near=mix(near,got,w2);
    }
    if(w3>0.){
      vec2 k=vec2(1./uBox[3].z,-1./uBox[3].w);
      vec4 a=read(tNear,tNearSea,uv3,gx*k,gy*k,got);
      s=mix(s,a,w3); near=mix(near,got,w3);
    }
    float sea=s.a;

    // 以下在线性光中计算。陆地用影像本色；海洋按影像中的深浅重新着色，与页面的深海蓝一致
    vec3 land=pow(s.rgb,vec3(3.143));
    float grey=dot(land,vec3(.30,.59,.11));
    land=mix(vec3(grey),land,.80)*vec3(1.03,.99,1.02)*1.80/(1.+2.3*grey); // 压住沙漠和雪地的高光
    float depth=clamp((s.b-.15)/.47,0.,1.);
    depth=mix(depth,1.,smoothstep(.69,.76,s.g/max(s.b,.01))*smoothstep(.20,.34,s.g)); // 泛绿的浅滩按最浅处着色
    vec3 water=depth<.5?mix(vec3(.0012,.0070,.0140),vec3(.0024,.0210,.0385),depth*2.):mix(vec3(.0024,.0210,.0385),vec3(.0046,.0480,.0720),depth*2.-1.);
    water+=vec3(.008,.070,.070)*(1.-smoothstep(.35,1.,near))*(.35+.65*depth);
    vec3 surface=mix(land,water*1.25,sea);

    float sun=dot(n,LIGHT), day=smoothstep(-.16,.46,sun);
    vec3 c=surface*(.018+1.34*day*(.40+.60*max(sun,0.)));

    // 海面反光：宽而柔的亮区加细碎波光
    vec3 world=vec3(cos(phi)*cos(lam),cos(phi)*sin(lam),sin(phi));
    float rough=noise(world*420.)*.6+noise(world*1100.)*.4-.5;
    vec3 mid=normalize(LIGHT+vec3(0.,0.,1.));
    float glint=max(dot(normalize(n+vec3(rough,-rough*.7,0.)*.055),mid),0.);
    c+=vec3(.66,.86,1.)*sea*(pow(glint,150.)*.050+pow(glint,22.)*.007)*uOn[0];

    // 大气：越近地平线越厚，偏蓝
    float haze=pow(1.-z,2.4);
    c=mix(c,vec3(.070,.205,.38)*(.025+1.05*day),clamp(haze*.86,0.,.9));
    c+=vec3(.20,.50,.85)*pow(1.-z,7.)*.75*day;
    c+=vec3(.0015,.006,.010)*(1.-uFrame*.5);

    c=1.-exp(-c*1.75);
    c=pow(c,vec3(1./2.2));
    c=mix(c,c*c*(3.-2.*c),.45); // 加深对比

    // 经纬网：淡，只作参照
    vec2 deg=g*180./PI;
    vec2 rate=vec2(length(vec2(gx.x,gy.x)),length(vec2(gx.y,gy.y)))*180./PI;
    float net=max(gridLine(deg.x,rate.x,15.,.4)*step(abs(deg.y),82.),gridLine(deg.y,rate.y,15.,.4))*.09;
    net=max(net,max(gridLine(deg.x,rate.x,5.,.3),gridLine(deg.y,rate.y,5.,.3))*uGrid*.07);
    c=mix(c,vec3(.80,.92,.95),net*(.3+.7*day)*smoothstep(.12,.4,z));
    color=mix(outer,vec4(c,1.),inside);
  }`;

  function compile(gl) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
  }

  async function picture(name, rev) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const reply = await fetch('globe-' + name + '.webp?rev=' + rev, {credentials:'omit', referrerPolicy:'no-referrer', signal:controller.signal});
      if (!reply.ok) throw Error('texture ' + reply.status);
      return await createImageBitmap(await reply.blob(), {premultiplyAlpha:'none', colorSpaceConversion:'none'});
    } finally { clearTimeout(timeout); }
  }

  /** changed：有新贴图可显示时调用 */
  function create(changed) {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {alpha:true, antialias:false, depth:false, stencil:false});
    if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) return null;
    const program = compile(gl);
    if (!program) return null;
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    const places = new Map();
    const at = name => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name);
    };
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    let lost = false;
    canvas.addEventListener('webglcontextlost', () => { lost = true; });
    const tiles = TILES.map(tile => ({...tile, state:'idle', shown:0}));
    ['tWorld', 'tWorldSea', 'tAsia', 'tAsiaSea', 'tSouth', 'tSouthSea', 'tNear', 'tNearSea'].forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.uniform1i(at(name), unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, unit < 2 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    });
    tiles.forEach((tile, i) => gl.uniform4f(at(`uBox[${i}]`), ...tile.box.map(n => n * RAD)));

    function upload(unit, image, gray) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gray ? gl.R8 : gl.RGB8, gray ? gl.RED : gl.RGB, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      image.close();
    }
    async function fetchTile(index) {
      const tile = tiles[index];
      if (tile.state === 'ready' || tile.state === 'loading') return tile.state === 'ready';
      tile.state = 'loading';
      try {
        const [photo, sea] = await Promise.all([picture(tile.name, tile.rev[0]), picture(tile.name + '-sea', tile.rev[1])]);
        if (lost || gl.isContextLost()) throw Error('context lost');
        upload(index * 2, photo, false);
        upload(index * 2 + 1, sea, true);
        tile.state = 'ready';
        changed();
        return true;
      } catch { tile.state = 'failed'; return false; }
    }

    return {
      lost:() => lost || gl.isContextLost(),
      ready:() => tiles[0].state === 'ready',
      load:() => fetchTile(0),
      /** 按画面范围补载细图：从最细的开始，已能盖住整个画面的，不再载入更粗的。失败时沿用粗图，不再重试 */
      want({west, east, south, north}, zoom) {
        if (tiles[0].state !== 'ready') return;
        for (let i = tiles.length - 1; i > 0; i--) {
          const [left, top, wide, high] = tiles[i].box, start = left + ((west - left + 180) % 360 + 360) % 360 - 180, end = start + (east - west);
          if (zoom < tiles[i].from || end < left || start > left + wide || north < top - high || south > top) continue;
          if (tiles[i].state === 'idle') fetchTile(i);
          const edge = wide * .04; // 贴图边缘用于渐变，不计入
          if (tiles[i].state !== 'failed' && start > left + edge && end < left + wide - edge && north < top - edge && south > top - high + edge) return;
        }
      },
      /** 贴图淡入。返回是否仍在变化 */
      fade(ms) {
        let moving = false;
        for (const tile of tiles) {
          if (tile.state !== 'ready' || tile.shown >= 1) continue;
          tile.shown = Math.min(1, tile.shown + ms / 450);
          moving = true;
        }
        return moving;
      },
      fading:() => tiles.some(tile => tile.state === 'ready' && tile.shown < 1),
      render({width, height, scale, x0, y0, radius, lon, lat, frame, grid}) {
        const w = Math.round(width * scale), h = Math.round(height * scale);
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        gl.viewport(0, 0, w, h);
        gl.uniform2f(at('uSize'), width, height);
        gl.uniform2f(at('uCenter'), x0, y0);
        gl.uniform2f(at('uLat'), Math.cos(lat * RAD), Math.sin(lat * RAD));
        gl.uniform1f(at('uScale'), scale);
        gl.uniform1f(at('uSharp'), 3 * Math.max(1, scale / (devicePixelRatio || 1))); // 锐化范围按屏幕像素计，不随超采样改变
        gl.uniform1f(at('uRadius'), radius);
        gl.uniform1f(at('uLon'), lon * RAD);
        gl.uniform1f(at('uFrame'), frame);
        gl.uniform1f(at('uGrid'), grid);
        tiles.forEach((tile, i) => gl.uniform1f(at(`uOn[${i}]`), tile.shown * tile.shown * (3 - 2 * tile.shown)));
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return canvas;
      }
    };
  }

  window.HainanGlobeSurface = {create};
})();
