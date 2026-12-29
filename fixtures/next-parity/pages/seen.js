export default function Page(props) {
  return <h1>{JSON.stringify(props)}</h1>;
}

export function getServerSideProps({ query, locale, req }) {
  return {
    props: {
      query,
      locale: locale ?? null,
      fromProxy: req.headers['x-from-proxy'] ?? null,
      cookie: req.headers.cookie ?? null,
    },
  };
}
