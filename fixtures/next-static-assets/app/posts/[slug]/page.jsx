export const dynamicParams = false;
export function generateStaticParams() {
  return ['hello', 'こんにちは', 'hello world'].map((slug) => ({ slug }));
}
export default async function Post({ params }) {
  const { slug } = await params;
  return <h1>Post: {slug}</h1>;
}
