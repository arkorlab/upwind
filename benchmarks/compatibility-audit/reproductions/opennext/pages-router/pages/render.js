import { renderToString } from 'react-dom/server';

export const getServerSideProps = () => ({ props: { html: renderToString(<b>hello</b>) } });

export default function Page({ html }) {
  return <p>{html}</p>;
}
