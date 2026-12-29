import { useRouter } from 'next/router';

// Written out at build once, for every path it answers.
export default function Page() {
  const { query } = useRouter();
  return <h1>{`written for ${query.id ?? 'any'}`}</h1>;
}
