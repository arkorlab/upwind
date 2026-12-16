import { leave, stay } from './actions';

export default function Page() {
  return (
    <>
      <form action={stay} id="stay"><button type="submit">Stay</button></form>
      <form action={leave} id="leave"><button type="submit">Leave</button></form>
    </>
  );
}
