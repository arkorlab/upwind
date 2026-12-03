import Generator from './generator';
import { GitHubMark, Icon } from './icons';
import LanguageChoice from './language-choice';

const repository = 'https://github.com/arkorlab/upwind';

const copy = {
  en: {
    title: 'Identicon Studio',
    lead: 'Type a word to make a symmetric pixel icon. A Go Proxy chooses the home page language, and a Go Route Handler draws the PNG.',
    home: 'Arkor home',
    sample: 'Sample',
    languages: 'Display language',
    code: 'Source of this example on GitHub',
    proxySource: 'Language proxy source',
    handlerSource: 'PNG handler source',
    deploy: 'Deploy to Arkor',
    guide: 'https://www.arkor.dev/docs/deployments/git',
    about: 'Powered by Upwind',
    description:
      'This app is built with Upwind, the open-source Next.js adapter, and hosted on Arkor (which runs on Cloudflare Workers).',
    star: 'Star upwind on GitHub',
  },
  ja: {
    title: 'アイコン工房',
    lead: '好きな言葉を入力して、左右対称のピクセルアイコンを作りましょう。トップページの言語は Go Proxy が選び、PNG 画像は Go Route Handler が描きます。',
    home: 'Arkor のホーム',
    sample: 'サンプル',
    languages: '表示言語',
    code: 'このサンプルのソース（GitHub）',
    proxySource: '言語判定のコード',
    handlerSource: 'PNG 生成のコード',
    deploy: 'Arkor にデプロイする',
    guide: 'https://www.arkor.dev/ja/docs/deployments/git',
    about: 'Powered by Upwind',
    description:
      'このアプリはオープンソースのNext.js Adapter「Upwind」でビルドし、Arkor (内部的にCloudflare Workers を利用) にホストしています。',
    star: 'GitHub で upwind にスターを付ける',
  },
} as const;

export default function Demo({ locale }: { locale: 'en' | 'ja' }) {
  const words = copy[locale];
  const commit = process.env.ARKOR_GIT_COMMIT_SHA;
  const ref = commit && /^[a-f\d]{40}$/i.test(commit) ? commit : 'main';
  const example = `${repository}/tree/${ref}/examples/next-go`;
  const source = `${repository}/blob/${ref}/examples/next-go`;
  return (
    <>
      <header className="site-header">
        <div className="shell">
          <div className="brand">
            <a href="https://www.arkor.dev/" className="wordmark" aria-label={words.home}>
              Arkor
            </a>
            <span className="brand-separator" aria-hidden="true">
              /
            </span>
            <span className="brand-context">{words.sample}</span>
          </div>
          <div className="header-actions">
            <a className="icon-button" href={example} aria-label={words.code} title={words.code}>
              <GitHubMark />
            </a>
            <nav className="segmented" aria-label={words.languages}>
              {(['en', 'ja'] as const).map((language) => {
                const name = language === 'en' ? 'English' : '日本語';
                return language === locale ? (
                  <span
                    key={language}
                    className="segmented-item"
                    aria-current="page"
                    lang={language}
                  >
                    {name}
                  </span>
                ) : (
                  <LanguageChoice key={language} locale={language} />
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      <main className="shell">
        <header className="introduction">
          <div className="eyebrow" lang="en">
            <span className="badge mono">Next.js 16</span>
            <span className="badge mono">Go Proxy</span>
            <span className="badge mono">Go Route Handler</span>
          </div>
          <h1>{words.title}</h1>
          <p className="lead">{words.lead}</p>
        </header>
        <Generator locale={locale} />
      </main>

      <footer className="site-footer">
        <div className="shell">
          <div>
            <h2>{words.about}</h2>
            <p>{words.description}</p>
          </div>
          <div className="footer-links">
            <a className="text-link" href={`${source}/proxy.go`}>
              {words.proxySource}
              <Icon name="arrow-up-right" />
            </a>
            <a className="text-link" href={`${source}/app/api/identicon/route.go`}>
              {words.handlerSource}
              <Icon name="arrow-up-right" />
            </a>
            <a className="text-link" href={words.guide}>
              {words.deploy}
              <Icon name="arrow-up-right" />
            </a>
            <a className="button button-secondary" href={repository}>
              <Icon name="star" />
              {words.star}
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
