// edit.mjs <app>: one page edited, as `measure.ts --after edit` does it
import { edit } from '../benchmarks/large-app/src/before.ts';

edit(process.argv[2]);
