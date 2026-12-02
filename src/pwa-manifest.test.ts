import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose?: string;
}

interface WebAppManifest {
	icons: ManifestIcon[];
	theme_color: string;
}

const serviceWorkerSource = readFileSync(new URL('./service-worker/index.ts', import.meta.url), 'utf8');
const appTemplate = readFileSync(new URL('./app.html', import.meta.url), 'utf8');
const offlinePage = readFileSync(new URL('../static/offline.html', import.meta.url), 'utf8');
const rootLayout = readFileSync(new URL('./routes/+layout.svelte', import.meta.url), 'utf8');
const viteConfig = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');

const manifest = JSON.parse(
	readFileSync(new URL('../static/manifest.webmanifest', import.meta.url), 'utf8')
) as WebAppManifest;

// stockify で Android WebAPK 化に何度もハマった際の知見
// (docs/pwa-android-webapk-troubleshooting.md)を踏まえた回帰テスト。
describe('PWA manifest', () => {
	it('Android WebAPKを生成できるアイコン構成にする', () => {
		expect(manifest.icons).not.toContainEqual(expect.objectContaining({ type: 'image/svg+xml', sizes: 'any' }));
		expect(manifest.icons).toContainEqual(expect.objectContaining({ type: 'image/png', sizes: '192x192', purpose: 'any' }));
		expect(manifest.icons).toContainEqual(expect.objectContaining({ type: 'image/png', sizes: '512x512', purpose: 'any' }));
	});

	it('ナビゲーションへオフライン応答できるService Workerを提供する', () => {
		expect(serviceWorkerSource).toContain("sw.addEventListener('fetch'");
		expect(serviceWorkerSource).toContain("event.request.mode !== 'navigate'");
		expect(serviceWorkerSource).toContain("const OFFLINE_URL = '/offline.html'");
		expect(offlinePage).toContain('<title>オフライン | 保証リマインダー</title>');
	});

	it('HTMLにアプリ名とmanifest linkを含める', () => {
		expect(appTemplate).toContain('<title>保証リマインダー</title>');
		expect(appTemplate).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
	});

	it('テーマカラーを manifest・HTML・オフライン画面でそろえる', () => {
		const meta = `<meta name="theme-color" content="${manifest.theme_color}" />`;
		expect(appTemplate).toContain(meta);
		expect(offlinePage).toContain(meta);
	});

	it('ビルドversion付きURLでService Workerを登録する', () => {
		expect(viteConfig).toMatch(/serviceWorker:\s*{\s*[^}]*register:\s*false/s);
		expect(rootLayout).toContain("import { version } from '$app/env'");
		expect(rootLayout).toContain(".register(`/service-worker.js?v=${encodeURIComponent(version)}`, { type: 'module' })");
	});
});
