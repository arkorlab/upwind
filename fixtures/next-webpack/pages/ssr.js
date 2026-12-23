export function getServerSideProps({ req }) {
  return { props: { visitor: req.headers['x-visitor'] } };
}

export default function Page({ visitor }) {
  return <p>{visitor}</p>;
}
