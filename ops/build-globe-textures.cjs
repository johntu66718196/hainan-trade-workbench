#!/usr/bin/env node
/**
 * 由公开卫星影像生成航线演示图的地表贴图。平时不用运行，换底图时才用。
 * 用法：node ops/build-globe-textures.cjs 影像.jpg 地形阴影.tif 细影像D1.jpg [输出目录]
 *       TILE=near 可只生成一个范围
 *
 * 影像：NASA Blue Marble Next Generation（2004 年 7 月，含地形和海底地形），21600×10800
 *       world.topo.bathy.200407.3x21600x10800.jpg，使用时注明 NASA Earth Observatory
 * 细影像：同一系列的 500 米版 D1 图块，21600×21600，东经 90 至 180 度、北半球
 *       world.topo.bathy.200407.3x21600x21600.D1.jpg。超出 ffmpeg 的尺寸上限，用 Windows 解码器取局部
 * 地形阴影：Natural Earth SR_50M.tif，10800×5400，公有领域
 * 原图不进仓库。需要本机有 ffmpeg。
 *
 * 每个范围生成两张图：
 *   globe-范围.webp      颜色。亮度按 0.7 次方存储，暗部不断层，显示时还原
 *   globe-范围-sea.webp  海陆蒙版，白为海。显示时取中值，放大后海岸仍清晰
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const CURVE = 0.7;
const FLAT = 206; // 地形阴影中平地的灰度
// 范围须与 shipping-globe-surface.js 的 TILES 一致：西经界、北纬界、经度跨度、纬度跨度
const TILES = [
  { name: 'world', box: [-180, 90, 360, 180], size: [4096, 2048], relief: 1.5, quality: 80 },
  { name: 'asia', box: [30, 50, 120, 70], size: [4096, 2390], relief: 1.35, quality: 80 },
  { name: 'south', box: [96, 34, 28, 28], size: [2688, 2688], relief: 0.7, quality: 80, fine: true },
  { name: 'near', box: [101, 26.5, 16, 11], size: [3840, 2640], relief: 0.35, quality: 82, fine: true }
];

function ffmpeg(args, input) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { input, maxBuffer: 2 ** 30 });
  if (run.error || run.status !== 0) throw new Error(`ffmpeg 失败：${run.error ? run.error.message : run.stderr}`);
  return run.stdout;
}
function crop(file, perDegree, { box: [west, north, wide, high], size: [w, h] }, format) {
  const area = [wide, high, west + 180, 90 - north].map((n) => Math.round(n * perDegree)).join(':');
  return ffmpeg(['-i', file, '-vf', `crop=${area},scale=${w}:${h}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', format, '-']);
}
/** 从 D1 图块取出一块，返回 rgb24 */
function cropFine(file, { box: [west, north, wide, high], size: [w, h] }) {
  const [x, y, cw, ch] = [west - 90, 90 - north, wide, high].map((n) => Math.round(n * 240));
  const raw = path.join(require('os').tmpdir(), `globe-fine-${process.pid}.raw`);
  const script = `Add-Type -AssemblyName PresentationCore,WindowsBase
$s=[IO.File]::OpenRead($env:GLOBE_IN)
$d=[Windows.Media.Imaging.BitmapDecoder]::Create($s,'DelayCreation,PreservePixelFormat,IgnoreColorProfile','None')
$f=$d.Frames[0]; if($f.Format.ToString() -ne 'Bgr24'){throw $f.Format.ToString()}
$b=New-Object byte[] (${cw * 3}*${ch})
$f.CopyPixels((New-Object Windows.Int32Rect ${x},${y},${cw},${ch}),$b,${cw * 3},0)
[IO.File]::WriteAllBytes($env:GLOBE_OUT,$b); $s.Close()`;
  const run = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, GLOBE_IN: path.resolve(file), GLOBE_OUT: raw } });
  if (run.status !== 0) throw new Error(`细影像读取失败：${run.stderr}`);
  try {
    return ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', `${cw}x${ch}`, '-i', raw, '-vf', `scale=${w}:${h}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  } finally { fs.rmSync(raw, { force: true }); }
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 海面比例：蓝色明显的是海；泛绿的浅滩红色分量远低于植被，也算海；海沟的黑影按四周判断 */
function water(rgb, w, h) {
  const sea = new Float32Array(w * h);
  const dark = [];
  for (let i = 0; i < w * h; i++) {
    const r = rgb[i * 3]; const g = rgb[i * 3 + 1]; const b = rgb[i * 3 + 2];
    const blue = smooth(0.05, 0.22, (b - Math.max(r, g)) / (b + 8));
    const shoal = smooth(0.40, 0.52, b / (g + 1)) * (1 - smooth(0.55, 0.72, r / (g + 1)));
    sea[i] = Math.max(blue, shoal);
    if (r + g + b < 36) dark.push(i);
  }
  const lit = (i) => rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2] >= 36;
  const fixed = dark.map((i) => {
    const x = i % w; const y = (i - x) / w; let sum = 0; let n = 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
      for (let s = 3; s <= 48; s += 3) {
        const X = x + dx * s; const Y = y + dy * s;
        if (X < 0 || Y < 0 || X >= w || Y >= h) break;
        if (lit(Y * w + X)) { sum += sea[Y * w + X]; n++; break; }
      }
    }
    return n && sum / n > 0.6 ? 1 : sea[i];
  });
  dark.forEach((i, k) => { sea[i] = fixed[k]; });
  return sea;
}

function build(photo, shade, detail, tile, dir) {
  const [w, h] = tile.size;
  const rgb = tile.fine ? cropFine(detail, tile) : crop(photo, 60, tile, 'rgb24');
  const gray = crop(shade, 30, tile, 'gray');
  const color = Buffer.alloc(w * h * 3);
  const sea = Buffer.alloc(w * h);
  const wet = water(rgb, w, h);
  for (let i = 0; i < w * h; i++) {
    const lift = 1 + (gray[i] / FLAT - 1) * tile.relief * (1 - wet[i]);
    for (let k = 0; k < 3; k++) color[i * 3 + k] = Math.round(255 * Math.min(1, Math.max(0, rgb[i * 3 + k] / 255 * lift)) ** CURVE);
    sea[i] = Math.round(wet[i] * 255);
  }
  const save = (name, format, data, quality, extra = []) => {
    const file = path.join(dir, name);
    ffmpeg(['-f', 'rawvideo', '-pix_fmt', format, '-s', `${w}x${h}`, '-i', '-', ...extra, '-c:v', 'libwebp', '-quality', String(quality), '-compression_level', '6', '-preset', 'photo', file], data);
    console.log(`${name}  ${w}×${h}  ${Math.round(fs.statSync(file).size / 1024)} KB`);
  };
  save(`globe-${tile.name}.webp`, 'rgb24', color, tile.quality);
  save(`globe-${tile.name}-sea.webp`, 'gray', sea, 62, ['-vf', 'median=radius=1']);
}

const [photo, shade, detail, out] = process.argv.slice(2);
if (!photo || !shade || !detail) { console.error('用法：node ops/build-globe-textures.cjs 影像.jpg 地形阴影.tif 细影像D1.jpg [输出目录]'); process.exit(1); }
const only = process.env.TILE;
TILES.filter((t) => !only || t.name === only).forEach((tile) => build(photo, shade, detail, tile, out || path.join(__dirname, '..')));
