import { useRouter } from 'next/router';

export const getStaticPaths = () => ({ paths: ['/post/known'], fallback: true });
export const getStaticProps = ({ params }) => ({ props: { slug: params.slug } });

export default function Post({ slug }) {
  return <p>{useRouter().isFallback ? 'loading' : slug}</p>;
}
