import { Action } from '@/components/action';
import { Counter } from '@/components/counter';
import { readData } from '@/lib/data';
import { sharedRevision } from '@/lib/shared';

export default async function Page() {
  return (
    <main>
      <p id="server-text">server-0</p>
      <p id="server-data">{await readData()}</p>
      <p id="shared">{sharedRevision}</p>
      <p id="config">{process.env.CONFIG_REVISION}</p>
      <p id="css" className="css-probe">
        css
      </p>
      <Counter />
      <Action />
    </main>
  );
}
