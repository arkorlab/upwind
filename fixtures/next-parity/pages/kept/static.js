export default function Page(props) {
  return <h1>{`kept static ${JSON.stringify(props)}`}</h1>;
}

export function getStaticProps({ locale }) {
  return { props: { locale: locale ?? null }, revalidate: 3600 };
}
