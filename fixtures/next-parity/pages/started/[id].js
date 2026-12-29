export default function Page({ query }) {
  return <h1>{`started ${JSON.stringify(query)}`}</h1>;
}

Page.getInitialProps = ({ query }) => ({ query });
