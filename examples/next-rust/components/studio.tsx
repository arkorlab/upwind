import type { Locale } from '../lib/locale';
import LanguageChoice from './language-choice';
import Palette from './palette';

const repository = 'https://github.com/arkorlab/upwind';
const copy = {
  en: {
    example: 'Examples',
    language: 'Display language',
    title: 'Palette Studio',
    description:
      'Choose one color. A Rust Route Handler in Next.js mixes it with black and white to create a five-color SVG.',
    source: 'Read the Rust source',
    about: 'Built with upwind, the open-source Next.js adapter for Cloudflare Workers.',
    exampleSource: 'Sample project',
    star: 'Star upwind',
  },
  ja: {
    example: 'サンプル',
    language: '表示言語',
    title: 'パレット工房',
    description:
      '好きな色を選ぶと、Next.js の Rust Route Handler が白と黒を混ぜて、5 色のパレットを SVG で描きます。',
    source: 'Rust のソースを読む',
    about: 'Cloudflare Workers 向けのオープンソース Next.js アダプター、upwind を使用しています。',
    exampleSource: 'サンプルのソース',
    star: 'upwind にスター',
  },
} as const;

export default function Studio({ locale }: { locale: Locale }) {
  const words = copy[locale];
  const commit = process.env.ARKOR_GIT_COMMIT_SHA;
  const ref = commit && /^[a-f\d]{40}$/i.test(commit) ? commit : 'main';
  const example = `${repository}/tree/${ref}/examples/next-rust`;
  const source = `${repository}/blob/${ref}/examples/next-rust/app/api/palette/route.rs`;

  return (
    <>
      <header className="site-header">
        <div className="shell bar">
          <div className="brand">
            <a href="https://www.arkor.dev/" className="wordmark">
              Arkor
            </a>
            <span aria-hidden="true" className="divider">
              /
            </span>
            <a href={example}>{words.example}</a>
          </div>
          <nav aria-label={words.language} className="locale-switch">
            {(['en', 'ja'] as const).map((language) =>
              language === locale ? (
                <span key={language} lang={language} aria-current="page">
                  {language === 'en' ? 'English' : '日本語'}
                </span>
              ) : (
                <LanguageChoice key={language} locale={language} />
              ),
            )}
          </nav>
        </div>
      </header>
      <main className="shell">
        <div className="introduction">
          <h1>{words.title}</h1>
          <p>{words.description}</p>
        </div>
        <Palette locale={locale} />
        <a className="source-link" href={source}>
          <code>route.rs</code>
          {words.source}
          <span aria-hidden="true">↗</span>
        </a>
      </main>
      <footer className="site-footer">
        <div className="shell bar">
          <p>{words.about}</p>
          <div className="footer-links">
            <a href={example}>{words.exampleSource}</a>
            <a className="star" href={repository}>
              <span aria-hidden="true">☆</span> {words.star}
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
