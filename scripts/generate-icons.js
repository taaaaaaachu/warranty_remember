// PWA 用の PNG アイコンを static/icon-maskable.svg から作る。
// SVG を変えたら `node scripts/generate-icons.js` で作り直す。
// 全面塗りの maskable 版を通常用にも使う(apple-touch-icon は iOS が角丸を付ける)。
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const staticDir = new URL('../static/', import.meta.url);
const svg = await readFile(new URL('icon-maskable.svg', staticDir));

for (const [name, size] of [
	['icon-192.png', 192],
	['icon-512.png', 512],
	['icon-192-maskable.png', 192],
	['icon-512-maskable.png', 512],
	['apple-touch-icon.png', 180]
]) {
	await writeFile(new URL(name, staticDir), await sharp(svg, { density: 512 }).resize(size, size).png().toBuffer());
	console.log(`static/${name} (${size}x${size})`);
}
