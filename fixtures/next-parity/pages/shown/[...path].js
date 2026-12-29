export default function Page(props) {
  return <h1>{JSON.stringify(props)}</h1>;
}

export function getServerSideProps({ params, query, locale }) {
  return { props: { params, query, locale: locale ?? null } };
}
