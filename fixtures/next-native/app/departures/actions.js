'use server';

import { revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';

/** To a page of the application, which names the host it is asked on. */
export async function stay() {
  revalidateTag('native-departures', { expire: 0 });
  redirect('/departed');
}

/** To a route of the application that goes on to another origin. */
export async function leave() {
  revalidateTag('native-departures', { expire: 0 });
  redirect('/sign-in');
}
