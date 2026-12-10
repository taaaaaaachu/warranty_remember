import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// OAuth のメタデータで公開オリジンを返すため、paths.origin と同じ値をサーバーコードへ渡す(src/lib/server/origin.ts)。
	define: { __PATHS_ORIGIN__: JSON.stringify(process.env.ORIGIN || '') },
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// プロジェクトを runes モードに固定(ライブラリは除く)。
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// 公開オリジン。未指定なら Host ヘッダーと https から決まる(本番の Cloudflare Tunnel 配下)。
			// http で直接アクセスするローカル compose だけ、ビルド時に ORIGIN で渡す。
			paths: { origin: process.env.ORIGIN || undefined },
			// CSRF の判定は hooks で同じものを行い、OAuth のトークン・取り消しだけ除く(docs/adr/0004、src/lib/server/csrf.ts)。
			csrf: { trustedOrigins: ['*'] },
			serviceWorker: {
				// CDN が古い service-worker.js をキャッシュし続ける問題を避けるため、
				// 自動登録を止めて +layout.svelte からバージョン付きURLで手動登録する。
				register: false
			}
		})
	],
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}']
	}
});
