import Generator from './generator';
import LanguageChoice from './language-choice';

const repository = 'https://github.com/arkorlab/upwind';

const copy = {
  en: {
    title: 'Identicon Studio',
    lead: 'Turn a name or a few words into a pixel icon. A Go handler in this Next.js app draws the PNG on Arkor.',
    languages: 'Display language',
    source: 'View Go source',
    about: 'Powered by upwind',
    description: 'The open-source adapter that runs this Next.js app on Cloudflare Workers.',
    star: 'Star upwind on GitHub',
  },
  ja: {
    title: 'アイコン工房',
    lead: '名前や好きな言葉を、左右対称のピクセルアイコンに。Arkor 上の Next.js アプリが Go で PNG 画像を描きます。',
    languages: '表示言語',
    source: 'Go のソースを見る',
    about: 'upwind で動いています',
    description:
      'この Next.js アプリを Cloudflare Workers で動かす、オープンソースのアダプターです。',
    star: 'GitHub で upwind にスターを付ける',
  },
} as const;

export default function Demo({ locale }: { locale: 'en' | 'ja' }) {
  const words = copy[locale];
  const commit = process.env.ARKOR_GIT_COMMIT_SHA;
  const ref = commit && /^[a-f\d]{40}$/i.test(commit) ? commit : 'main';
  const source = `${repository}/blob/${ref}/examples/next-go/app/api/identicon/route.go`;
  return (
    <div className="studio">
      <header className="masthead">
        <div className="signature">
          <a href="https://www.arkor.dev/" className="wordmark">
            Arkor
          </a>
          <span className="stack-name">Next.js × Go</span>
        </div>
        <nav className="language-switch" aria-label={words.languages}>
          {(['en', 'ja'] as const).map((language) => {
            const name = language === 'en' ? 'English' : '日本語';
            return language === locale ? (
              <span key={language} aria-current="true" lang={language}>
                {name}
              </span>
            ) : (
              <LanguageChoice key={language} locale={language} />
            );
          })}
        </nav>
      </header>

      <main>
        <header className="introduction">
          <h1>{words.title}</h1>
          <p>{words.lead}</p>
        </header>
        <Generator locale={locale} />
      </main>

      <footer className="colophon">
        <div>
          <h2>{words.about}</h2>
          <p>{words.description}</p>
        </div>
        <div className="project-links">
          <a className="source-link" href={source}>
            {words.source} <span aria-hidden="true">↗</span>
          </a>
          <a className="star-link" href={repository}>
            <span className="star" aria-hidden="true">
              ☆
            </span>
            {words.star}
          </a>
        </div>
      </footer>
    </div>
  );
}
