// edit.mjs <app>: one page edited, as `measure.ts --after edit` does it
import { prepare } from '../benchmarks/large-app/src/before.ts';

prepare(process.argv[2], 'edit');
