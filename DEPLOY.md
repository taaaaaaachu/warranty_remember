# Warranty Remember デプロイ手順書(Synology NAS)

stockify と同じ Synology NAS(Container Manager + 共用 cloudflared + 共用 Watchtower)に同居させる想定です。
GHCR の**ビルド済みイメージ**を参照するだけなので、NAS 側でのビルドやソースコードのアップロードは不要です。

> **Container Manager の「レジストリ」GUI登録は使わない。** stockify 導入時の経験上、
> Container Manager のプロジェクト起動は GUI レジストリ登録の資格情報を参照せず、
> `denied` になることがある。確実なのは **SSH で `docker login` して `/root/.docker/config.json`
> に資格情報を保存し、それを Watchtower にマウントする**方法。以下はその手順。

---

## 1. 前提

- stockify と同じ NAS(Container Manager・共用 cloudflared・共用 Watchtower が既に動いている)。
- GitHub Actions が `ghcr.io/taaaaaaachu/warranty_remember:latest` を push 済み(`main` push で自動)。
- このリポジトリは **private** なので、GHCR のイメージも private。NAS からの `pull` には認証が要る。
- SSH で NAS に入れること(コントロールパネル → 端末とSNMP → SSH機能を有効化 が必要な場合あり)。

---

## 2. GHCR 用アクセストークンを発行(ブラウザ)

**必ず classic PAT を使う。Fine-grained PAT は Synology から private GHCR を pull すると
`denied` になる既知の問題があるため不可。**

1. GitHub → 右上アイコン → **Settings → Developer settings → Personal access tokens → Tokens (classic)**。
2. **Generate new token (classic)**。スコープは **`read:packages`** のみ。
3. 発行されたトークン(`ghp_...`)を控える。**この画面を閉じると二度と表示されません。**

> このトークンは `ghcr.io` 1エントリとして保存され、taaaaaaachu アカウント配下の
> **全 private パッケージの pull に使い回せる**。stockify 用に既にログイン済みなら、
> 次の手順3は不要(`/root/.docker/config.json` を確認するだけでよい)。

---

## 3. NASにSSHで入り、rootでdockerログイン

```bash
sudo docker login ghcr.io -u taaaaaaachu --password-stdin
```

プロンプトで手順2のPATを貼り付けて Enter(`--password-stdin` なのでシェル履歴に残らない)。
`Login Succeeded` が出れば OK。`/root/.docker/config.json` に資格情報が保存される。

念のため手動 pull で疎通確認する:

```bash
sudo docker pull ghcr.io/taaaaaaachu/warranty_remember:latest
```

これが通れば認証は問題ない。ここで通らない場合は Container Manager 側の設定を疑う前に、
このコマンド単体で切り分けること。

---

## 4. File Station で compose ファイルだけ配置(NAS)

ソース一式は不要です。**`docker-compose.yml` 1枚だけ**を置きます。

1. File Station で `/docker/warranty_remember` フォルダを作成。
2. Windows 側のプロジェクト直下にある `docker-compose.yml` をアップロード(`docker-compose.local.yml` はNAS側では不要)。
   公開オリジン(`ORIGIN`)の設定は不要。cloudflared が転送する Host ヘッダーと https から決まる(SvelteKit 3)。

---

## 5. 共用 cloudflared に公開ホスト名を追加(ブラウザ)

Cloudflare Zero Trust ダッシュボード → **Networks → Tunnels** → 既存の共用トンネルを開く → **Public Hostname** を追加。

- Subdomain: `warranty`、Domain: `example.com`(例)
- Service: **HTTP** → `warranty_remember-app:3000`
  (Container Manager が自動で付けるコンテナ名ではなく、`docker-compose.yml` の
  `networks.proxy.aliases` で明示的に付けたエイリアス。`app` サービスが `cloudflare-proxy`
  ネットワークに参加していないと、cloudflared からこの名前で到達できず **Bad Gateway** になる)

---

## 6. Container Manager でプロジェクトを作成・起動(NAS)

1. **Container Manager** → **プロジェクト** → **作成**。
2. プロジェクト名: `warranty_remember`。
3. パス: `/docker/warranty_remember`。
4. ソース: 「既存の docker-compose.yml を使用」。
5. **起動**(ビルドではなく `pull` のみで数十秒程度)。
   - 手順3で事前に `sudo docker pull` 済みなら、ここでの pull は実質キャッシュヒットで
     すぐ終わる(または省略されてローカルイメージがそのまま使われる)。
6. `app` コンテナが起動時に DB マイグレーションを自動適用します。

---

## 7. 初回セットアップ(ブラウザ)

1. `https://warranty.example.com/register` を開く。
2. 最初のユーザーは招待コード不要で登録でき、**インスタンス管理者(super_admin)**になり、入力した名前で最初の世帯が作られる。
3. ほかの人を招くには `/account` で招待コードを発行し、相手に `/register` で使ってもらう。
4. AI エージェント(MCP)に保証登録を操作させるときは、エージェントに `https://warranty.example.com/mcp` を登録する。
   OAuth に対応したエージェントは同意画面で世帯を選んで許可する。対応していないエージェントには、
   `/account` の「エージェント接続」で発行したトークンを `Authorization: Bearer` として設定する。

---

## 8. 自動更新(Watchtower)

`docker-compose.yml` の `app` サービスには `com.centurylinklabs.watchtower.enable=true` ラベルが付いています。
NAS 上の共用 Watchtower プロジェクトが `ghcr.io/taaaaaaachu/warranty_remember` の新しい `:latest` を検知すると、
**自動で pull → コンテナ再作成**します。手動更新は基本的に不要です。

private イメージを Watchtower が pull できるのは、共用 Watchtower の compose が
`/root/.docker/config.json:/config.json:ro` をマウントしているため(stockify 導入時に設定済み)。
手順3で NAS に `docker login` しておけば、この config.json 経由で warranty_remember も
自動的に認証される(追加設定は不要)。

今すぐ反映したい場合だけ、Container Manager → プロジェクト `warranty_remember` → コンテナを**再作成**(pull し直し)。

---

## 9. バックアップ / リストア

SQLite と添付画像はどちらも `/docker/warranty_remember/data/` 配下(`app.sqlite` と `uploads/`)にバインドマウントされます。

- **バックアップ**: File Station で `data/` フォルダごと別の場所へコピー(コピー前に `app` を一時停止すると確実)。
- **リストア**: `app` を停止 → `data/` をバックアップと差し替え → 起動。

---

## 10. トラブルシューティング

| 症状 | 原因 / 対処 |
|---|---|
| プロジェクト起動時に `pull` が `denied`/`unauthorized` | `sudo docker pull ghcr.io/taaaaaaachu/warranty_remember:latest` で単体切り分け。それも失敗するなら手順2〜3(classic PAT・`docker login`)をやり直す。それで通るのにCM経由だけ失敗するなら、先にSSHでpullしておけば起動できる(既知の挙動)。 |
| `manifest unknown` | 認証の問題ではなくタグが存在しない。GitHub Actionsの `build-push` が `main` で成功しているか確認(PR段階では配布されない)。 |
| ログイン/登録で 403 | 公開オリジンが実際のアクセス先と不一致。cloudflared の Public Hostname で HTTP Host Header を上書きしていないか確認する(Host ヘッダーと https からオリジンが決まる)。 |
| `warranty.example.com` で **Bad Gateway** | `app` が `cloudflare-proxy` ネットワークに参加していない(`docker-compose.yml` に手順6の `networks:` 設定が無い版を使っている)。最新の `docker-compose.yml` に差し替えて `docker compose up -d` で再作成する。 |
| 画像アップロードで「アップロード形式が不正です」 | adapter-node の既定ボディサイズ上限(512K)を写真が超えている。`docker-compose.yml` の `BODY_SIZE_LIMIT=100M` が反映されているか確認し、最新版に差し替えて `docker compose up -d`。 |
| 画像が表示されない | `data/uploads` の権限やボリュームマウントを確認。`UPLOAD_DIR=/data/uploads` はcompose側で固定済み。 |
| Watchtowerが更新してくれない | 共用Watchtowerが動いているか、ラベル `com.centurylinklabs.watchtower.enable=true` が付いているかを確認。 |
| エージェントが `/mcp` に繋がらない | Cloudflare の Bot Fight Mode や WAF、Access が `/mcp`・`/oauth/*`・`/.well-known/*` へのサーバーからのアクセスを止めていないか確認する。 |
| エージェントの OAuth で「クライアントの情報を取得できませんでした」「登録されていないクライアント」 | エージェントの `client_id` が https の URL(CIMD)なら、NAS からその URL を取得できるか。DCR のエージェントで「登録されていないクライアント」と出たら、使われない登録は30日で消えるので、エージェント側で登録し直す。 |
| 最初からやり直したい | プロジェクト停止 → File Station で `data/` を削除 → 起動(全データ消去)。 |

## 付録: ローカルでの動作確認(任意)

NASに上げる前に手元で確認したい場合、こちらはその場でビルドします。

```powershell
docker compose -f docker-compose.local.yml up --build
```

→ `http://localhost:3000`
