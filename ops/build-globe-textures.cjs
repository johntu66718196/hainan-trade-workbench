#!/usr/bin/env node
/**
 * 由公开卫星影像生成航线演示图的地表贴图。平时不用运行，换底图时才用。
 * 用法：node ops/build-globe-textures.cjs 影像.jpg 地形阴影.tif [输出目录]
 *
 * 影像：NASA Blue Marble Next Generation（2004 年 7 月，含地形和海底地形），21600×10800
 *       world.topo.bathy.200407.3x21600x10800.jpg，使用时注明 NASA Earth Observatory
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
  { name: 'south', box: [96, 34, 28, 28], size: [1680, 1680], relief: 1.1, quality: 86 }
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
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function build(photo, shade, tile, dir) {
  const [w, h] = tile.size;
  const rgb = crop(photo, 60, tile, 'rgb24');
  const gray = crop(shade, 30, tile, 'gray');
  const color = Buffer.alloc(w * h * 3);
  const sea = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = rgb[i * 3]; const g = rgb[i * 3 + 1]; const b = rgb[i * 3 + 2];
    const water = smooth(0.05, 0.22, (b - Math.max(r, g)) / (b + 8));
    const lift = 1 + (gray[i] / FLAT - 1) * tile.relief * (1 - water);
    for (let k = 0; k < 3; k++) color[i * 3 + k] = Math.round(255 * Math.min(1, Math.max(0, rgb[i * 3 + k] / 255 * lift)) ** CURVE);
    sea[i] = Math.round(water * 255);
  }
  const save = (name, format, data, quality) => {
    const file = path.join(dir, name);
    ffmpeg(['-f', 'rawvideo', '-pix_fmt', format, '-s', `${w}x${h}`, '-i', '-', '-c:v', 'libwebp', '-quality', String(quality), '-compression_level', '6', '-preset', 'photo', file], data);
    console.log(`${name}  ${w}×${h}  ${Math.round(fs.statSync(file).size / 1024)} KB`);
  };
  save(`globe-${tile.name}.webp`, 'rgb24', color, tile.quality);
  save(`globe-${tile.name}-sea.webp`, 'gray', sea, 62);
}

const [photo, shade, out] = process.argv.slice(2);
if (!photo || !shade) { console.error('用法：node ops/build-globe-textures.cjs 影像.jpg 地形阴影.tif [输出目录]'); process.exit(1); }
const only = process.env.TILE;
TILES.filter((t) => !only || t.name === only).forEach((tile) => build(photo, shade, tile, out || path.join(__dirname, '..')));
