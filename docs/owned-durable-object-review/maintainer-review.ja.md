# Durable Object owner のライフサイクル設計レビュー(#741 / #774)

対象: Issue #741、#630、マージ済み #743、Draft PR #774(`eeea1b9`)。基準コミットは `main` の `9ab9297`。

このレビューは実アカウントに一切触れていない。通常 deploy の有効化もしていない。検証はすべて fake transport、Miniflare/workerd、ローカルの SQLite ファイルで行った。Cloudflare 側の挙動は公開ドキュメント・公開 OpenAPI スキーマ・リポジトリが固定している Wrangler 4.173.1 のソースから読んだもので、**実アカウントでは未確認**(確認項目は §8 に列挙)。

---

## 1. 結論

| 作者の質問                       | 回答                                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 所有者の同一性                   | **owner mark の記録 + そこに記録した namespace id の一致**で判断する。記録に id がまだ無い間だけ、mark と Worker の両方が持つ **claim(乱数)** で判断する。名前だけ、タグだけでは所有とみなさない。   |
| 通常 teardown をまたいで残すもの | owner Worker(= namespace = データ)と、`<project>-artifacts` バケット内の `upwind/owner.json` だけ。記録は owner mark の中に置く。`deploy.storage` を残すときの既存の仕組みと同じ。                   |
| 最初の lifecycle metadata 形式   | **タグ付き `migrations`、固定タグ 1 つ**(`upwind-do-v1`、`new_sqlite_classes: [UpwindDurableObject]`)。宣言的 `exports` は後から片道で移行できるが逆は不可なので、最初は戻れる側を選ぶ。             |
| 再デプロイ時のデータ保持         | 作成後は lifecycle 変更を二度と送らない。deploy と rollback は毎回「記録した namespace id が今もそこにあるか」を読んでから先へ進む。無い・違う場合は**作り直さず拒否**する。                         |
| 失敗時の復旧                     | 「意図を mark に書く → 1 回だけ書き込む → 読み戻す → id を記録」の順。途中で止まった run は次の run が表(§3)に従って続きから終える。人の判断が要るのは `foreign` / `lost` / `replaced` の 3 つだけ。 |

PR #774 自体は「マージせず契約を議論するための Draft」という位置づけに同意する。ただし根拠として挙げている 3 点のうち 2 点は事実と違っていた(§2.2)。

---

## 2. 検証で確認した事実

### 2.1 既存コマンドの挙動(実コードを fake アカウント上で実行)

`packages/upwind/test/deploy/owned-durable-object-commands.test.ts` として固定した。

| 確認したこと                                                                           | 結果                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner 名(`<project>-do-<24hex>`)は Function 名・プロジェクト固有 Worker 名と衝突するか | しない。`deploymentOfScript` は `undefined`、63 文字以内、プロジェクト名が前方一致する別プロジェクト(`shop` / `shop-do`)とも別名になる。                                               |
| deploy とその後の古い deployment の掃除(`keep: 0`、作成日が古い owner)                 | owner への書き込み 0 件。                                                                                                                                                              |
| rollback                                                                               | owner への書き込み 0 件。                                                                                                                                                              |
| destroy(`--include-storage` あり・なし)                                                | owner は残る。                                                                                                                                                                         |
| **destroy 後の owner mark**                                                            | **mark もバケットも消える。** owner Worker だけが残り、それが誰のものかを示すものがアカウント上に何も無くなる。`readAccount` も owner を `projectWorkers` に数えず、問題も報告しない。 |
| ロック下で応答が消えた `putScript`                                                     | 送信は **1 回だけ**。以降の書き込みは `ProjectWriteUncertainError` で拒否され、ロックは保持される。ロック外では 5 回送る。                                                             |
| v2 の mark を今の CLI が読んだ場合                                                     | deploy / rollback / destroy がすべて拒否し、アカウントに残るもの(Worker、バケット、object、mark)は変わらない。                                                                         |
| v1 の `made` に `do:COUNTERS` として埋めた場合                                         | 今の destroy は mark とバケットを消し、owner を置き去りにする。                                                                                                                        |

太字の行が次の PR で**変えなければならない点**。今は「owner は残るが証拠は消える」ので、実行を有効にした後に destroy → deploy すると、自分のデータを持つ owner を「所有者不明」として拒否することになる。

### 2.2 PR #774 の内容について

| PR の主張                                                                                                      | 確認結果                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| reconcile の 7 ケース、transport の 2 ケース、Workerd の 1 ケースが通る                                        | 再現した(9 + 1)。                                                                                                                                                                                                                                                                                                                                                                                                            |
| 「既存の `putScript` は retry を opt-in しているので、lifecycle の書き込みには別の非反復経路が要る」           | **不正確。** deploy / rollback / destroy はすべて `withProjectLock` の内側で動き、その guarded client は呼び出し側が `repeatable: true` と言っても全書き込みを 1 回に固定する(既存の `project-lock-uncertain.test.ts`、今回の追加テストでも `putScript` で確認)。PR の `transport.test.ts` はロックを通さない素の client を試している。足りないのは非反復経路ではなく、**隔離された後に次の run がどう続きをやるか**の記録。 |
| 「同じ SQLite object が app 更新・rollback・削除・再作成を通じて保持される」(`durableObjectsPersist: storage`) | **ディスクには何も書かれていない。** Miniflare 5 は `durableObjectsPersist` を読まず(`resourcePersistencePath` に変わった)、指定したディレクトリは空のまま。状態は Miniflare の一時領域にあり、インスタンスを作り直すとカウントは 1 に戻る。`setOptions` をまたいで残るのは同じプロセスだから。                                                                                                                              |
| 「削除と再作成」                                                                                               | fixture の「削除」は app を構成から外すだけで、owner は一度も消していない。さらにローカルの workerd は object の保存先を **Worker 名 + クラス名**のディレクトリで決めるので、owner を消して同名で戻してもデータが残る。本番では Worker を消すと namespace ごと消え、作り直すと別の id の空の namespace になる。**ローカル実行ではこのケースを証明できない。**                                                                |
| `retained-owner.check.mjs` を knip の entry に登録                                                             | CI の `pnpm test` は vitest だけを回すので、この check は CI で走らない。                                                                                                                                                                                                                                                                                                                                                    |
| `knip.config.ts` の `ssh-keygen`                                                                               | `main` には #777 で入っている。PR から外すべき。                                                                                                                                                                                                                                                                                                                                                                             |
| `reconcile.ts` の `Inventory.present.owner`                                                                    | 「所有者が既に検証済み」である前提の入力。つまり一番難しい問い(何をもって検証済みとするか)が型の外にある。namespace id も無いので、同名の作り直しを検出できない。`previous-attempt` + 不在は永久に `hold` で、抜け道が無い。                                                                                                                                                                                                 |

### 2.3 ローカル SQLite(Miniflare 5 / workerd、`resourcePersistencePath`)

`owned-durable-object-local-state.test.ts` として固定。保存先は `do/<Worker名>-<クラス名>/<object id>.sqlite`。

| 操作                                                | 結果                                                                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| app 更新 → app rollback → app 削除 → プロセス再起動 | カウントは 1 → 2 → 3 → 4。ファイルは 1 つのまま。                                                                                |
| owner のクラスコードだけ更新                        | 同じデータ、新しいコード。                                                                                                       |
| app だけ rollback                                   | 古い Function が新しいクラスコードに届く(同じデータ)。                                                                           |
| 別プロジェクト、同じ binding・クラス名              | 別ディレクトリ、互いに独立。                                                                                                     |
| クラスの export 名を変える                          | 別の namespace(空)。元のファイルは誰にも bind されず残る。→ export を `UpwindDurableObject` に固定している #743 の判断は正しい。 |
| owner を構成から外して同名で戻す                    | **データが残る(本番と違う)**。                                                                                                   |

調査中は `node:sqlite` でファイルを直接開き、行の値(`n=5` など)が応答と一致することも確認した。コミットしたテストはファイルの存在と再起動後の値で確認している(`node:sqlite` はリポジトリの engines 範囲ではまだ experimental 扱いのため)。

### 2.4 Cloudflare 側の仕様(読んだもの。実機では未確認)

| 事実                                                                                                                                                                                      | 出典                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| namespace 一覧は `id`(読み取り専用)、`script`、`class`、`use_sqlite` を返す                                                                                                               | OpenAPI `GET /workers/durable_objects/namespaces` |
| `DELETE /workers/scripts/{name}?force=true` は「他の Worker が参照していても、その Worker が実装する Durable Object namespace を削除する」。`force` 無しは参照があると削除しない          | OpenAPI の `force` の説明                         |
| `POST /workers/workers` は作成専用で `tags`(最大 8、各 1024 文字、`,` と `&` 不可)を受け取り、不変の `id` を返す。`GET /workers/workers/{id または name}` で読める                        | OpenAPI                                           |
| アップロードの `migrations.old_tag` は「現在のタグと一致しなければアップロードを拒否」                                                                                                    | OpenAPI `workers_migration_tag_conditions`        |
| binding `durable_object_namespace` は `class_name` + `script_name` のほか `namespace_id` も取れる                                                                                         | OpenAPI                                           |
| 宣言的 `exports` が `migrations` の後継。1 つの Worker はどちらか一方だけ。**一度 `exports` で deploy すると `migrations` には戻れない**。`migrations` → `exports` はデータ移行なしで可能 | Cloudflare docs「Durable Object class exports」   |
| lifecycle 変更は `versions upload` では適用できず、段階的 deploy もできない。lifecycle 変更をまたぐ rollback は不可                                                                       | Cloudflare docs(rollbacks / gradual deployments)  |
| Wrangler は `exports` があればそれだけを、無ければ現在の `migration_tag` を読んで差分の `migrations` を送る。応答に `exports_reconciliation.created` が入る                               | Wrangler 4.173.1 `resolveDoLifecyclePayload`      |

---

## 3. 状態遷移表

提案するライフサイクルを参照モデルとして実装し(`owned-object-lifecycle/model.ts`。CLI の一部ではない)、実物の client・project lock・owner 名導出を通して、応答を失い・プロセスを止め・書き込みを遅延させ・2 つの run を並べ替える fake アカウント(`provider.ts`)上で走らせた。表の各行に対応するテストがある。

### 3.1 deploy が binding ごとに行うこと

| #   | mark の記録      | アカウント上(owner 名の下)                                      | deploy の動作                                                                                                                                                 | 結果     |
| --- | ---------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | なし             | 何もない                                                        | ① 記録 `{worker, claim}` を書く → ② `POST /workers/workers`(作成専用、claim をタグに) → ③ コード + migration を upload → ④ namespace を読み戻す → ⑤ id を記録 | made     |
| 2   | なし             | Worker か namespace がある(upwind 風のタグ付きでも)             | **拒否 `foreign`**。書き込みなし                                                                                                                              | 変化なし |
| 3   | pending(id なし) | 何もない                                                        | 記録済みの claim を**そのまま使って** ②〜⑤                                                                                                                    | made     |
| 4   | pending          | claim を持つ Worker、namespace なし、migration タグなし         | ③〜⑤                                                                                                                                                          | made     |
| 5   | pending          | claim を持つ Worker、namespace あり、タグ = `upwind-do-v1`      | ⑤ だけ(プロバイダへの書き込みなし)                                                                                                                            | made     |
| 6   | pending          | claim を持たない Worker                                         | **拒否 `foreign`**                                                                                                                                            | 変化なし |
| 7   | pending          | claim を持つ Worker、別の migration タグ / 別クラスの namespace | **拒否 `altered`**                                                                                                                                            | 変化なし |
| 8   | made             | Worker あり、namespace id = 記録                                | 何もしない。クラスコードの digest が違うときだけコードを upload(migration なし)                                                                               | made     |
| 9   | made             | Worker か namespace が無い                                      | **拒否 `lost`**(空の owner を作り直さない)                                                                                                                    | 変化なし |
| 10  | made             | namespace id ≠ 記録(同名で作り直された。タグをコピーしていても) | **拒否 `replaced`**                                                                                                                                           | 変化なし |
| 11  | 記録あり         | build がその binding を宣言していない                           | **拒否 `undeclared`**。何も消さない                                                                                                                           | 変化なし |
| 12  | 任意             | アカウントを読めない(5xx)                                       | 書き込み前に中止                                                                                                                                              | 変化なし |

②で 409 が返った場合は読み直し、Worker が**同じ claim** を持っていれば自分の遅れて届いた要求として続行、持っていなければ `foreign`。

### 3.2 ほかのコマンド

| コマンド                           | made                                                                                                 | pending            | 記録なし・owner 名の Worker あり |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------- |
| destroy(通常)                      | Worker・namespace・記録・バケット + mark を残す。edge と Functions は削除                            | 記録をそのまま残す | 触らない                         |
| destroy `--include-storage`        | **同上**(最初の実装では owner を消さない)                                                            | 同上               | 触らない                         |
| rollback(戻り先が bind している)   | id を照合。owner への書き込みなし                                                                    | 拒否               | 拒否                             |
| rollback(戻り先が bind していない) | owner を見ない                                                                                       | 見ない             | 見ない                           |
| deploy の cleanup(retention)       | 触らない                                                                                             | 触らない           | 触らない                         |
| 名前を指定した削除(後続 PR)        | `removing` を記録 → `force` なしで削除(Function が bind している間は Cloudflare が拒否) → 記録を消す | 同じ               | 対象外                           |

### 3.3 書き込みごとの失敗と復旧

| 失敗した書き込み     | アカウントに届かなかった場合 | 届いたが応答が消えた / 直後にプロセスが終了した場合 |
| -------------------- | ---------------------------- | --------------------------------------------------- |
| ① 記録(claim)        | 行 1 に戻る                  | 行 3                                                |
| ② Worker 作成        | 行 3                         | 行 4                                                |
| ③ upload + migration | 行 4                         | 行 5                                                |
| ⑤ id の記録          | 行 5                         | made                                                |

どの場合も同じ run の中ではそれ以上書かず(既存のロックの隔離)、人がロックを外した後の次の run が上の行から続ける。**作成が 2 回行われる経路は無い。**

---

## 4. 永続化する最小メタデータ

### 4.1 owner mark(`<project>-artifacts` / `upwind/owner.json`)

```jsonc
{
  "v": 2, // owner を 1 つでも記録したときだけ 2。無いプロジェクトは 1 のまま
  "project": "shop",
  "made": {}, // 既存のまま
  "pending": [], // 既存のまま
  "durableObjects": {
    "COUNTERS": {
      // binding 名
      "worker": "shop-do-238042785d4403dd6c9992c9",
      "claim": "0b6f…", // 乱数。Worker を作る前に書く
      "namespaceId": "…", // 読み戻すまでは無い = pending
    },
  },
}
```

フィールドは 3 つ、うち 1 つは任意。それぞれが無いと困る理由:

| フィールド    | 無いとどうなるか(モデルで反例を確認)                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `worker`      | 導出規則(ハッシュ長など)を将来変えたとき、黙って別の名前を見に行く。destroy は build を読まないので、残す Worker の名前は mark から分かる必要がある。                         |
| `claim`       | 作成の応答が消えた後、同名の Worker が自分のものか区別できない。記録を作成**後**に書く方式だと、間で止まった run の owner をどの run も引き取れない(8 回やっても `foreign`)。 |
| `namespaceId` | 同名で作り直された空の namespace を黙って使う。3 回書いたデータが消えているのに deploy は成功し、カウントは 1 から始まる。                                                    |

持たないもの: クラス名と storage(v2 では定数)、lifecycle 形式(Worker の `migration_tag` が示す)、deployment id、コードの digest(Worker 側の annotation)、削除中フラグ(削除は最初の実装に無い)。

### 4.2 バージョンを上げる理由

今の `ownerOf` は `v === 1` 以外を「mark なし」と読み、知らないフィールドは読み捨て、書き戻すときに失う。

- `v: 2` にすると、owner を知らない CLI は deploy / rollback / destroy を**すべて拒否**する(実コードで確認)。
- v1 のまま `made` に埋めると、古い destroy は mark を消して owner を置き去りにする(実コードで確認)。
- バケット内の別 object にすると、destroy の purge が `upwind/owner.json` 以外を全部消すので一緒に消える(`protocol.ts` の `OWNER_KEY` の説明どおり)。

古い CLI の拒否メッセージは「upwind deploy が作ったものではない。空なら消して再実行」という的外れな文言になる。これは既にリリース済みの文言なので変えられない。リリースノートに書く。

### 4.3 Worker 側に持たせるもの

| 場所                                          | 値                                                                              | 用途                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| tags(作成時の `POST` と、以後すべての upload) | `upwind:project=shop`、`upwind:durable-object=COUNTERS`、`upwind:claim=<claim>` | pending の間の本人確認。人が見て分かる表示。8 個中 3 個を使う。 |
| `migration_tag`                               | `upwind-do-v1`                                                                  | クラスが作成済みかどうか。                                      |
| annotation `workers/tag`                      | クラスコードと metadata の digest                                               | 変わっていなければ upload しない(`infraTag` と同じ)。           |

タグは誰でも付けられるので、**made 状態の判断には使わない**。made の拠り所は namespace id だけ。

---

## 5. 代替案とトレードオフ

各案はモデルを弱めて実行し、何が通ってしまうかを確認した(`what each weaker rule lets through`)。

### 5.1 同一性

| 案                                                         | 利点                                                                                                                        | 問題                                                                                            |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 名前だけ(今の edge / cache / Functions と同じ)             | 追加の記録が要らない                                                                                                        | 他人が作った同名 Worker にコードを upload する。同名で作り直された空の namespace を黙って使う。 |
| Worker のタグだけ                                          | mark が消えても残る                                                                                                         | コピーできる。作り直しを検出できない。Worker と一緒に消える。                                   |
| mark に「作った」と書くが namespace id は持たない          | 既存の `made` / `pending` と同じ形                                                                                          | 作り直しと消失を検出できず、空の owner を黙って作る。                                           |
| **mark の記録 + namespace id、pending の間は claim(提案)** | 3 つの不変条件を全部満たす                                                                                                  | mark を失うと自動では引き取れない(人の判断が要る)。                                             |
| 上に加えて Function を `namespace_id` で bind              | 作り直された後、古い Function は空の namespace に届かず**失敗する**(モデルでは class 指定だと黙って 1、id 指定だと到達不能) | Wrangler はこの形で upload しない。実アカウントでの確認が必要。                                 |

### 5.2 lifecycle 形式

|                                       | タグ付き `migrations`(提案)                                                       | 宣言的 `exports`                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 後から変えられるか                    | `exports` へ移行可(データ移行なし)                                                | **戻れない**                                                            |
| リポジトリ内の前例                    | `<project>-cache` が同じ方式(`upwind-v1`)。reader・型・fake が既にある            | なし。型と fake の追加が必要                                            |
| 作成の冪等性                          | `migration_tag` を読んでから送るか決める。二重送信は `old_tag` 不一致で拒否される | 毎回同じ宣言を送るだけ。読む必要がない                                  |
| 遅れて届いた重複 upload(モデル)       | 412 で拒否、何も起きない                                                          | 200、作成なし。コードは上書きされる                                     |
| 障害注入(初回 deploy、単発 40 ケース) | 違反 0、全収束                                                                    | 違反 0、全収束                                                          |
| 削除・改名・移譲                      | 履歴の管理が要る                                                                  | tombstone で宣言でき、外部 binding があると削除を拒否する               |
| REST での不明点                       | なし(既に本番で使用)                                                              | Workflow の export は日付ヘッダが必要。`exports` を省いた upload の扱い |

MVP は「SQLite クラスを 1 回作る」だけなので、`exports` が優れている操作(削除・改名・移譲)は範囲外。安全性はどちらでも同じだったので、戻れる側を選ぶ。既存 namespace の引き取りを設計するとき(`expecting-transfer`)が `exports` へ移る時期。

### 5.3 owner のコード更新の順序

| 案                                                 | 起きること                                                                                                                                                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Functions の upload 前(提案)**                   | binding 先が先に存在する。新しいクラスコードは activate 前に有効になり、check が失敗しても rollback しても戻らない。契約は「クラスコードは、まだ残している deployment すべての呼び出しに応えること」の一方向。 |
| activate 後                                        | 失敗した deploy は何も変えない。ただし check は「新しい Function + 古いクラス」で走り、両者を同時に変える deploy は通らない。                                                                                  |
| owner に version を上げて activate と同時に deploy | lifecycle 変更を含まない更新なら可能。複雑で、object ごとの version 固定の挙動に依存する。                                                                                                                     |

Cloudflare 自身も「Durable Object と呼び出し側の API は前方・後方互換に」と書いている。失敗した activate の報告に「owner のクラスコードは更新済み」と明記すること。upload metadata には `code_update_strategy`(即時 / 遅延)があるが、意味は未確認。

### 5.4 作成を試みた後に不在だった場合

| 案                                    | 評価                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 永久に hold(#774)                     | 安全だが抜け道が無い。手作業の手順も定義されていない。                                                                                                                  |
| **記録済みの claim で作り直す(提案)** | 作成は作成専用の要求なので、最初の要求が後から届いても 409 になるだけ。先に届いていれば claim が一致するので続行できる。単発・2 連続の障害 6,304 ケースで二重作成なし。 |

### 5.5 `destroy --include-storage`

owner を消す意味に広げない。既存のフラグで、CI のプレビュー環境掃除などに既に使われている可能性がある。アップグレードしただけでデータが消える変更になる。削除は名前を指定する別の操作として後続 PR で。その際は `force` なしで削除する(Function が bind している間は Cloudflare が拒否する)。

---

## 6. 検証の規模と結果

| 検証                                                                                                                  | 規模                                                                                                              | 結果                                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 既存スイート(基準)                                                                                                    | deploy / destroy / rollback / lock / owned-object:120 件                                                          | 全通過                                                               |
| PR #774 のテスト                                                                                                      | 9 + 1                                                                                                             | 全通過(主張の一部は §2.2 のとおり不正確)                             |
| 追加したテスト                                                                                                        | 66 件(モデル 48、実コマンド 13、ローカル SQLite 5)                                                                | 全通過。`test/deploy` 全体は 43 ファイル 403 件通過                  |
| 障害注入:書き込み 1 つまたは連続 2 つが「未送信 / 応答消失 / 送信前に終了 / 送信後に終了」                            | 初回 deploy 1,640、コード更新 420、destroy → deploy 1,332、rollback 156、削除 → 再作成 2,756。**計 6,304 ケース** | 違反 0。すべて 3 回以内の run で収束                                 |
| 形式・bind 方法の違い(初回 deploy、単発)                                                                              | 3 通り × 40 ケース                                                                                                | 違反 0。すべて 2 回以内                                              |
| 諦めた書き込みが後から届く                                                                                            | 30 ケース                                                                                                         | 違反 0。うち 2 ケースは以後の run が拒否し続ける(下記)               |
| ロック無しの 2 つの deploy(全書き込み順)                                                                              | 248 通り                                                                                                          | 違反 0、namespace は常に 1 つ。24 通りは次の run が `foreign` で拒否 |
| ロック無しの deploy と destroy                                                                                        | 36 通り                                                                                                           | 違反 0。次の deploy は全部成功、データ保持                           |
| モデルをわざと壊す(claim を見ない、id を比べない、destroy が owner を消す、消えた owner を作り直す、毎回新しい claim) | 5 通り                                                                                                            | すべてテストが検出                                                   |

「違反」は次のいずれか: upwind が自分のものでない Worker に書いた / owner に namespace が 2 つ作られた / upwind が namespace を消した / mark が upwind の作っていない namespace を記録した。

### 安全だが人手が要る残余

1. **mark の後勝ち上書き。** 諦めた mark への書き込み(バケット最初の mark、または claim の記録)が、owner を完成させた run の**後**に届くと、mark がアカウント上の Worker を指さなくなり、以後の run は `foreign` で拒否する。ロック無しで 2 つの deploy が重なった場合も同じ(248 通り中 24)。データも Worker も無事で、サイトは動き続ける。起きるのは、書き込みの決着を確認せずにロックを手で外したときだけ(ロックのメッセージが求めている確認)。恒久対策は mark の条件付き書き込み(agent の R2 binding の `onlyIf`)。最初の実装には要らないが、拒否メッセージは「Worker は claim X を持ち、mark は claim Y を記録している」と言うこと。
2. **同じ `deploy.name` の 2 つのリポジトリ**は同じアカウント上で同じプロジェクト。今の `deploy.storage` と同じで、変えていない。ドキュメントに書く。
3. **自分の予約名への外部からの upsert**(upwind の `POST` と upload の間に別のツールが同名に `PUT`)は API が非トランザクションなので防げない。名前に 24 桁のハッシュが入るので偶然は考えにくい。

---

## 7. 次の PR の受入条件

実行を一度に有効にせず、2 つに分ける。

### PR A:すべてのコマンドが owner と v2 の mark を理解する(deploy はまだ owner を作らない)

1. `OwnerMark` が v1 と v2 を読む。`durableObjects` が空のとき書くのは v1 のまま(既存プロジェクトの mark は変わらない)。
2. `readAccount` が owner 名の Worker を数える。バケットが無いのに owner があれば問題として報告する。`PROJECT_WORKERS` と `projectedWorkers` に owner を足す(bundle あたり最大 10)。
3. destroy:記録のある owner と mark とバケットを残し、残したものを一覧表示する。`--include-storage` でも owner を消さない。2 回目の destroy は何もしない。`owned-durable-object-commands.test.ts` の「destroy は mark を消す」テストを、この PR で**反転**させる。
4. rollback:戻り先の bundle が宣言する各 binding について記録と namespace id を照合し、合わなければその候補を拒否(名前指定なら終了、指定なしなら次の候補へ)。owner への書き込み 0。
5. retention・deploy の cleanup が owner に触れないテストが通り続ける。
6. `fake-cloudflare.ts` に namespace(id 付き、Worker 削除で消える、`force` なしは参照があると拒否)、Worker の id と tags、作成専用 `POST` の 409 を足す。
7. dry run が、アカウントを読めるとき binding ごとに `made` / `pending` / `foreign` / `lost` / `replaced` を表示する。非 GET 要求 0(#743 のテストの延長)。

### PR B:owner の作成(通常 deploy は maintainer の確認が済むまで fail-closed のまま)

8. §3.1 の 12 行それぞれにテストがある。`foreign` / `lost` / `replaced` / `altered` / `undeclared` は owner への書き込み 0 で終わる。
9. 記録は Worker 作成の前に書く。作成は作成専用の要求。namespace id は読み戻してから記録する。
10. owner の書き込みはすべて `withProjectLock` の内側。`repeatable` を上書きする経路を足さない。
11. `owned-object-lifecycle` の障害シナリオを実装に対して移植する:各書き込みの「未送信 / 応答消失 / 終了」の単発がすべて次の run で収束し、namespace は 1 つ、データは残る。
12. 作成後の upload に `migrations` を付けない。`migration_tag` が `upwind-do-v1` 以外なら拒否。
13. Function の binding は owner を指し、owner は Function より先に存在する。失敗した activate は「owner のクラスコードは更新済み」と報告する。
14. 拒否メッセージは、何を見つけたか(名前、記録した id、見つけた id、claim)と、人が次に何をするかを言う。
15. `finishLive`(同じ deployment が既に live)は owner を照合するだけで書かない。
16. ドキュメント:クラスコードの互換性の契約、destroy が何を残すか、古い CLI が v2 を拒否すること、同名プロジェクトの扱い。

### 範囲外(明示)

既存 namespace の引き取り、削除、改名、移譲、Container 付きクラス、`exports` への移行、mark の条件付き書き込み。

---

## 8. 実アカウントで maintainer が確認すること(使い捨てアカウント、PR B を有効にする前)

1. namespace 一覧が owner の `id` / `script` / `class` / `use_sqlite` を返すこと。作成直後に一覧に出るまでの遅れ。
2. owner を消して同名で作り直すと namespace id が変わること。
3. `force` なしの削除が、別の Worker が class を bind している間は拒否されること(とそのエラーコード)。
4. `POST /workers/workers` が tags を受け取り、同名で 409 を返すこと。tags が upload 後も残る(または metadata の `tags` で維持できる)こと。
5. クラスが既にあるときの `new_sqlite_classes`、`old_tag` 不一致、それぞれの応答コード。
6. namespace の無いクラスへの binding を含む upload が拒否されること。
7. (任意)`namespace_id` 指定の binding が受け付けられること。
8. 応答がタイムアウトした upload が後から反映される場合の実際の遅れ。

---

## 9. 追加したファイル

| ファイル                                                               | 内容                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `packages/upwind/test/deploy/owned-durable-object-commands.test.ts`    | 今のコマンドが owner と owner mark に何をするか(実コード)。        |
| `packages/upwind/test/deploy/owned-durable-object-local-state.test.ts` | workerd 上の SQLite がディスクに残ること、ローカルが本番と違う点。 |
| `packages/upwind/test/deploy/owned-object-lifecycle/provider.ts`       | namespace id・障害注入・遅延配送・並べ替えのある fake アカウント。 |
| `packages/upwind/test/deploy/owned-object-lifecycle/model.ts`          | 提案するライフサイクルの参照モデル(CLI の一部ではない)。           |
| `packages/upwind/test/deploy/owned-object-lifecycle/explore.ts`        | 障害の全列挙、書き込み順の全列挙、不変条件の検査。                 |
| `packages/upwind/test/deploy/owned-object-lifecycle/lifecycle.test.ts` | 状態表の各行、障害、並行、弱めた案の反例、形式の比較。             |

実行:

```sh
pnpm --filter upwind exec vitest run test/deploy/owned-object-lifecycle \
  test/deploy/owned-durable-object-commands.test.ts \
  test/deploy/owned-durable-object-local-state.test.ts
```

lint(type-aware)、`oxfmt --check`、`tsc --noEmit`、`knip`、`check:vocabulary` は追加分について通過。Node は環境の都合で 24.22 で実行した(リポジトリの指定は 26.15.1)。
