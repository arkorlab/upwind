# Public evidence and proposed wording

## Editorial decision

Withdraw the comparative scorecard. Keep dated raw results in technical documentation with visible limitations and links. The data do not support an unqualified ranking. Readers need to know that Upwind's developers regularly use this suite and supplied all three configurations.

| Claim or implication                                                            | Assessment                    | Basis                                                                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Same 4,905 non-pending registrations                                            | SUPPORTED                     | The historical tuples and multiplicities agree. The three executions had different sets of assertions that actually ran.    |
| Upwind 4,786 passed and 0 failed as a compatibility result                      | MISLEADING                    | Reconstructable as an old CI verdict only. Includes a failed 404 body, force-passes, placeholders and different exclusions. |
| OpenNext 1,109 failures as a compatibility result                               | MISLEADING                    | Includes 557 build blockages, a missed inversion, and 28 failures that cleared in configuration controls.                   |
| vinext 1,147 failures as a compatibility result                                 | MISLEADING                    | Includes a known preview environment omission, private build conventions and 175 cases blocked in hooks.                    |
| Historical CI counts when explicitly labeled and accompanied by the corrections | SUPPORTED_WITH_QUALIFICATIONS | Reconciled against the archived ZIPs. Never convert them to a product defect or compatibility rate.                         |
| Upwind supports the tested Cache Components example                             | SUPPORTED_WITH_QUALIFICATIONS | Local checks on this application.                                                                                           |
| Full Cache Components support from 4/4                                          | UNSUPPORTED                   | One example cannot establish handler semantics, cache consistency or distributed behavior.                                  |
| vinext failed to send the shell first                                           | UNSUPPORTED                   | The original warm response shows the shell at 12.2 ms and delayed values at 408.8 and 1,609.9 ms.                           |
| vinext first generated its HTML at request time                                 | INSUFFICIENT_EVIDENCE         | Cache-value creation time alone cannot date the HTML.                                                                       |
| OpenNext tag revalidation failed generally                                      | MISLEADING                    | Runtime marker changed, shell did not within the window. Local queue cancellations observed.                                |
| Upwind is the most compatible                                                   | UNSUPPORTED                   | No representative common population with independent weightings.                                                            |
| Fastest build                                                                   | UNSUPPORTED                   | Different artifacts, workloads and validation steps. A rank on one small local workload has limited scope.                  |
| Works exactly like Next.js                                                      | UNSUPPORTED                   | Independent HTTP differences on the reserved error route and registration list.                                             |
| Equivalent to production Cloudflare Workers                                     | INSUFFICIENT_EVIDENCE         | No live routing, platform compression or multi-region revalidation verified.                                                |

These grades cover the meaning of the claims, including variants of the wording suggested for review. They do not imply every English phrase appeared verbatim.

## Publication trail

- [#863](https://github.com/arkorlab/upwind/pull/863) changed four files across five commits. We examined the diff, timeline including seven conversation comments, one inline comment and two review records. [655cb8e3](https://github.com/arkorlab/upwind/commit/655cb8e3) forwards the environment. [67895a5b](https://github.com/arkorlab/upwind/commit/67895a5b) publishes results. The review prompted the subprocess regression coverage in [aae77496](https://github.com/arkorlab/upwind/commit/aae77496) and [b9fb3083](https://github.com/arkorlab/upwind/commit/b9fb3083). The partial retest had a different scope. Its success did not repair the historical full count. The earlier Upwind run is at 655cb8e3 per Actions, even where PR prose points to 96e79f1c.
- [#904](https://github.com/arkorlab/upwind/pull/904) spans 142 changed files and 18 commits. The archived review API returned 11 review records and 14 inline comments, the timeline seven conversation comments. A review record with state COMMENTED does not certify a measurement. [e77f82e6](https://github.com/arkorlab/upwind/commit/e77f82e6) shifted the Upwind reference to release runs. The competition still used older harness commits. [Merge snapshot](https://github.com/arkorlab/upwind/tree/cc079f540425fea524934ab88911601cd1ae8979) is our source for the site audit. These are repository sources. No claim is made about a separately cached production page or traffic.
- The comparison propagated beyond the two comparison articles. [Copy changes](https://github.com/arkorlab/upwind/commit/7af5d29d) address the project READMEs, npm README, English and Japanese landing data and layout, docs indexes, client guidance, FAQ, support and migration pages, public SKILL and machine-readable sources. [Revalidation wording](https://github.com/arkorlab/upwind/commit/d595bdbc) separates two observations. [Evidence boundaries](https://github.com/arkorlab/upwind/commit/dd3fd563) remove an unverified 4.30 MiB minified figure and distinguish the default-limit control. No site deployment was requested or performed.

## Suggested public comparison

| Matched local observations, December 27 2026 | Upwind 0.9.0 | OpenNext 1.21.2     | vinext 1.4.9  |
| -------------------------------------------- | ------------ | ------------------- | ------------- |
| Raw Jest passed / failed                     | 4,777 / 128  | 3,766 / 1,139       | 3,707 / 1,198 |
| Pending                                      | 6,161        | 6,161               | 6,161         |
| Shell before both delayed markers            | Yes          | Yes with 25mb limit | Yes           |
| Runtime tag change observed                  | Yes          | Yes                 | Yes           |
| Shell tag change observed in ~20 seconds     | Yes          | No with 25mb limit  | Yes           |

The first two rows are the matched deployment runs. The last three rows concern the separate cache fixture with six trials per target. See [the full deployment table](results/corrected/TABLES.md) and [the cache results](reproductions/build/ci/README.md). The exact older counts remain in [the historical table](results/TABLES.md).

### English

We ran the same Next.js 16.5.3 deployment test registrations on local workerd. These are raw Jest results from the same corrected harness. The products use different workerd releases. The runs blocked 4, 539 and 174 cases respectively before their assertions. Failed rows include blocked builds and expected failures whose bodies passed. Passed rows include placeholders and failed bodies. We found mistakes in our setup and scoring, including one that gave Upwind credit for a failed 404 assertion. We have withdrawn the zero-failure claim. The cache checks cover one example. Please see the audit before drawing conclusions about a particular application.

### 日本語

Next.js 16.5.3 のデプロイ用テストを、同じ登録ケースでローカルの workerd 上で実行しました。表は修正した共通ハーネスによる Jest の記録です。製品間で workerd のバージョンが異なります。検査に到達しなかったのは順に4、539、174件です。失敗にはビルドで止まったケースや、期待失敗の指定により本体が成功しても失敗と記録されたケースが含まれます。成功にも空のテストや本体の失敗が含まれます。Upwind の 404 検査を誤って成功とした点を含め、当方の設定と判定に誤りがありました。「失敗 0 件」を撤回します。キャッシュの検証はサンプルアプリ 1 本に限られます。利用予定のアプリで何が動くかを判断する際には、監査結果もご覧ください。

Use the detailed [English](../../web-site/src/content/docs/resources/comparison.md) and [Japanese](../../web-site/src/content/docs/ja/resources/comparison.md) text for build times. Keep the historical and rerun dates, different build endpoints and OpenNext override adjacent to the numbers. The landing page should identify the table as raw results and avoid any rankings. The old OpenNext median of 9.048057 s rounds directly to 9.0 s at one decimal, or 9.05 s at two. The previously displayed 9.1 s is misleading.
