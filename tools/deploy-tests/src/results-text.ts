import { CLASSES, countsByClass, type StoredRecord } from './records.ts';

/** The text of a record, in both languages from the same counts, so that no page has one of its own. */
export type Language = 'en' | 'ja';

const PERCENT = 100;
const NAMES: Readonly<Record<string, string>> = {
  cloudflare: 'Upwind',
  opennext: 'OpenNext',
  vinext: 'vinext',
};
const REPOSITORY = 'https://github.com/arkorlab/upwind';

const number = (value: number): string => value.toLocaleString('en-US');

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const rule = head.map((_, index) => (index === 0 ? '---' : '---:'));
  return [head, rule, ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

function measured(record: StoredRecord): Required<Pick<StoredRecord, 'comparison' | 'causes'>> {
  const { causes, comparison } = record;
  if (causes === undefined || comparison === undefined) {
    throw new Error(`${record.id} has no counts by cause`);
  }
  return { causes, comparison };
}

function targetsOf(record: StoredRecord): string[] {
  return Object.keys(NAMES).filter((name) => record.comparison?.targets[name] !== undefined);
}

function named(record: StoredRecord, target: string): string {
  return `${NAMES[target] ?? target} ${record.versions[target] ?? ''}`.trim();
}

/** Passed and failed, for the three alike. */
export function countsTable(record: StoredRecord, language: Language): string {
  const { comparison } = measured(record);
  const targets = targetsOf(record);
  const counts = targets.map((name) => comparison.targets[name]?.comparable);
  const stopped = targets.map((name) => comparison.stopped?.[name]);
  const compared = comparison.cases.standings.comparable;
  const [passed, share, failed, unserved] =
    language === 'en'
      ? ['Passed', 'Share passed', 'Failed', 'Failed in a file whose app was not built or served']
      : ['成功', '成功の割合', '失敗', 'うち、アプリをビルドまたは起動できなかったファイルの失敗'];
  return table(
    [
      language === 'en' ? `Of ${number(compared)} cases` : `${number(compared)} 件の結果`,
      ...targets.map((name) => named(record, name)),
    ],
    [
      [passed, ...counts.map((count) => number(count?.passed ?? 0))],
      [
        share,
        ...counts.map((count) => `${((PERCENT * (count?.passed ?? 0)) / compared).toFixed(1)}%`),
      ],
      [failed, ...counts.map((count) => number(count?.failed ?? 0))],
      [unserved, ...stopped.map((at) => number((at?.build.cases ?? 0) + (at?.deploy.cases ?? 0)))],
    ],
  );
}

/** The failures by whose they are, with the number of causes behind them. */
export function tableByClass(record: StoredRecord, language: Language): string {
  const { causes } = measured(record);
  const targets = targetsOf(record);
  const counted = targets.map((name) => countsByClass(causes, name));
  const label = language === 'en' ? 1 : 2;
  const rows = Object.values(CLASSES).map((names, index) => {
    return [
      `${names[0]}. ${names[label]}`,
      ...counted.map((classes) => {
        const { cases = 0, causes: behind = 0 } = classes[index] ?? {};
        return cases === 0 ? '0' : `${number(cases)} (${number(behind)})`;
      }),
    ];
  });
  const head = language === 'en' ? 'Failed cases (causes)' : '失敗したケース（原因の数）';
  return table([head, ...targets.map((name) => named(record, name))], rows);
}

function causesTable(record: StoredRecord, target: string, language: Language): string {
  const { causes } = measured(record);
  const cases = new Map<string, number>();
  const read = Object.values(causes.cases[target] ?? {});
  for (const cause of read) {
    cases.set(cause, (cases.get(cause) ?? 0) + 1);
  }
  const rows = [...cases]
    .toSorted(([a, some], [b, others]) => others - some || a.localeCompare(b))
    .flatMap(([id, count]) => {
      const cause = causes.causes[id];
      if (cause === undefined) {
        return [];
      }
      const title = language === 'ja' ? (cause.titleJa ?? cause.title) : cause.title;
      return [[title.replaceAll('|', String.raw`\|`), CLASSES[cause.class][0], number(count)]];
    });
  return table(
    language === 'en' ? ['Cause', 'Class', 'Cases'] : ['原因', '分類', 'ケース数'],
    rows,
  );
}

function runLinks(record: StoredRecord): string {
  return record.runs.map((run) => `[${run}](${REPOSITORY}/actions/runs/${run})`).join(', ');
}

/** `RESULTS.md` and `RESULTS.ja.md`: the current record, whole. */
export function resultsPage(record: StoredRecord, language: Language): string {
  const { comparison } = measured(record);
  const { ran, standings } = comparison.cases;
  const targets = targetsOf(record);
  const gated = targets.map(
    (name) => `${NAMES[name] ?? name} ${String(comparison.targets[name]?.gated.passed ?? 0)}`,
  );
  const lists = targets.map(
    (name) => `### ${named(record, name)}\n\n${causesTable(record, name, language)}`,
  );
  if (language === 'ja') {
    return `<!-- \`node tools/deploy-tests/src/write-results.ts\` が生成します。直接編集しないでください。 -->

# Next.js の deployment tests での比較

[English](RESULTS.md) · [記録と再現手順](README.md)

測定日は ${record.measuredAt}、Next.js は ${record.versions['next'] ?? ''} です。実行記録: ${runLinks(record)}。3 つとも、それぞれのローカルのプレビュー（workerd）で動かしました。Cloudflare にはデプロイしていません。測定したのは Upwind の開発元です。

${countsTable(record, language)}

実行されたのは ${number(ran)} 件です。そのうち、アダプターを使わない \`next build\` と \`next start\` が成功する ${number(standings.comparable)} 件だけを、3 つに共通の対象として数えています。残りの ${number(standings['beyond-nextjs'])} 件は \`next start\` でも成功しないもの、${number(standings.unsteady)} 件は \`next start\` の結果が実行ごとに変わるもので、どの製品の成功にも失敗にも数えていません。

別に ${number(standings.gated)} 件は、Next.js が「アダプターでデプロイすると失敗するはず」と指定しているケースです。Jest の合否は動作の正しさと逆になるため、上の表には含めず、\`next start\` と同じ動作をした件数だけを示します: ${gated.join('、')}。

## 失敗の内訳

**ケースの数は、不具合の数ではありません。** 括弧内が原因の数です。似た失敗をまとめた原因もあるため、実際の数はこれより多い可能性があります。

${tableByClass(record, language)}

${lists.join('\n\n')}
`;
  }
  return `<!-- Written by \`node tools/deploy-tests/src/write-results.ts\`. Do not edit it. -->

# The three adapters on Next.js's deployment tests

[日本語](RESULTS.ja.md) · [The records, and how to make one](README.md)

Measured on ${record.measuredAt} with Next.js ${record.versions['next'] ?? ''}, in ${runLinks(record)}. Each was served by its own local preview, on workerd: nothing was deployed to Cloudflare. We make Upwind.

${countsTable(record, language)}

${number(ran)} cases ran. Counted for all three alike are the ${number(standings.comparable)} that \`next build\` and \`next start\` pass with no adapter. The other ${number(standings['beyond-nextjs'])} fail there as well, and ${number(standings.unsteady)} passed there in some runs only: they count for nobody and against nobody.

Apart from those, Next.js expects ${number(standings.gated)} cases to fail once an adapter has deployed them, so that Jest passes them where the behaviour is wrong. They are not in the table. As \`next start\` does was, of them: ${gated.join(', ')}.

## What failed

**A number of cases is not a number of faults.** The causes are in parentheses. Some of them are a heading over like failures, so there are at least as many.

${tableByClass(record, language)}

${lists.join('\n\n')}
`;
}

/** What a page of the documentation gives of the record. */
export function publishedBlock(record: StoredRecord, language: Language): string {
  const { comparison } = measured(record);
  const { ran, standings } = comparison.cases;
  const report = `${REPOSITORY}/blob/main/benchmarks/deployment-tests/RESULTS${language === 'ja' ? '.ja' : ''}.md`;
  const about =
    language === 'en'
      ? `Measured on ${record.measuredAt} with Next.js ${record.versions['next'] ?? ''}. Of ${number(ran)} cases that ran, these are the ${number(standings.comparable)} that \`next build\` and \`next start\` pass with no adapter, counted for all three alike. A number of failed cases is not a number of faults: [the causes, and what each failure says](${report}).`
      : `測定日は ${record.measuredAt}、Next.js は ${record.versions['next'] ?? ''} です。実行された ${number(ran)} 件のうち、アダプターを使わない \`next build\` と \`next start\` が成功する ${number(standings.comparable)} 件を、3 つに共通の対象として数えました。失敗したケースの数は、不具合の数ではありません。[原因と、それぞれの失敗が意味すること](${report})を公開しています。`;
  return `${countsTable(record, language)}\n\n${about}`;
}
