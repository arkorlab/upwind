export default function Page(props) {
  return <h1>{`kept props ${JSON.stringify(props)}`}</h1>;
}

export function getServerSideProps({ locale }) {
  return { props: { locale: locale ?? null } };
}
