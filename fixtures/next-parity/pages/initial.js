// Neither props function: the client's router, behind a proxy, asks for its props all the same.
export default function Page({ pathname }) {
  return <h1>{`initial ${pathname}`}</h1>;
}

Page.getInitialProps = ({ pathname }) => ({ pathname });
