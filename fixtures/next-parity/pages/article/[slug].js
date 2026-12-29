export default function Page({ slug, locale }) {
  return <h1>{`article ${slug} ${locale}`}</h1>;
}

export function getStaticPaths({ locales }) {
  const slugs = ['最新', 'first'];
  return {
    paths: slugs.flatMap((slug) =>
      (locales ?? [undefined]).map((locale) => ({ params: { slug }, locale })),
    ),
    fallback: 'blocking',
  };
}

export function getStaticProps({ params, locale }) {
  return { props: { slug: params.slug, locale: locale ?? null }, revalidate: 3600 };
}
