import { processOne } from '@/lib/mail-worker'

export const maxDuration = 60
export async function GET(request: Request) {
  if (process.env.INTERTEX_STAGING_URL && process.env.VERCEL_ENV === 'production') return new Response(null,{status:404})
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== 'Bearer '+process.env.CRON_SECRET)
    return new Response(null,{status:401})
  const start=Date.now()
  let count=0
  while(count<25 && Date.now()-start<30000 && await processOne()) count++
  return Response.json({count})
}
