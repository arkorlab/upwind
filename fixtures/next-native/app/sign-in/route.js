import { connection } from 'next/server';

export async function GET() {
  await connection();
  return Response.redirect(`${process.env.UPWIND_NATIVE_CONTROL_ORIGIN}/authorize`, 307);
}
