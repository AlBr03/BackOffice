// Run after a local build with the exact loopback URL and synthetic keys in TENANCY.md.
import { createServer, get } from 'node:http'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const backend='http://127.0.0.1:54321'
const slugs=['demo','testpartner']
const api=createServer((req,res)=>{
  const url=new URL(req.url,backend)
  const table=url.pathname.split('/').pop()
  const slug=url.searchParams.get('subdomain')?.slice(3)
  const tenant=url.searchParams.get('partner_id')?.slice(3)
  let result=null
  if(table==='partners' && slugs.includes(slug)) result={id:slug,name:slug,subdomain:slug}
  if(slugs.includes(tenant) && table==='business_settings') result={settings:{company:{name:'Synthetic '+tenant,brandColor:tenant==='demo'?'#018751':'#892301',signature:'PRIVATE_SIGNATURE'}}}
  if(slugs.includes(tenant) && table==='dropdown_settings') result={options:{},version:1}
  if(!result && req.headers.accept?.includes('object')) { res.statusCode=406; result={code:'PGRST116',message:'No rows'} }
  res.setHeader('content-type','application/json')
  res.end(JSON.stringify(req.headers.accept?.includes('object') ? result : result ? [result] : []))
})
api.listen(54321,'127.0.0.1')
await once(api,'listening')
const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','35479'],{
  windowsHide:true,stdio:'inherit',env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:backend,INTERTEX_STAGING_URL:backend,
    NEXT_PUBLIC_INTERTEX_ROOT:'localhost',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'mock',SUPABASE_SERVICE_ROLE_KEY:'mock',
    INTERTEX_STAGING_SERVICE_KEY:'mock',INTERTEX_LIVE_MAIL:'false',INTERTEX_AUTH_MAIL:'false',VERCEL_ENV:'development',
    NEXT_TELEMETRY_DISABLED:'1',CRON_SECRET:'local-synthetic-only'}
})
const query=(slug,path)=>new Promise((resolve,reject)=>{
  const request=get({hostname:'127.0.0.1',port:35479,path,headers:{Host:slug+'.localhost:35479'}},res=>{
    let text=''
    res.on('data',chunk=>{text+=chunk})
    res.on('end',()=>resolve({status:res.statusCode,text,headers:res.headers}))
  })
  request.on('error',reject)
  request.setTimeout(15000,()=>request.destroy(Error('timeout')))
})
try {
  for(let i=0;i<180;i++){
    try {await query('unknown','/login');break} catch {await pause(250)}
  }
  assert.equal(app.exitCode,null)
  for(const slug of slugs){
    const login=await query(slug,'/login')
    assert.equal(login.status,200)
    assert.ok(login.text.includes(slug==='demo'?'#018751':'#892301'))
    assert.ok(!login.text.includes('PRIVATE_SIGNATURE'))
    assert.ok(login.text.includes('Synthetic '+slug),'tenant branding missing for '+slug)
    assert.ok(!login.text.includes('Synthetic '+slugs.find(other=>other!==slug)))
    assert.equal((await query(slug,'/api/accounts')).status,401)
    assert.equal((await query(slug,'/api/orders/other/files/other')).status,401)
    assert.equal((await query(slug,'/platform')).status,404)
  }
  assert.equal((await query('unknown','/login')).status,404)
  const platform=await query('admin','/login')
  assert.equal(platform.status,200)
  assert.ok(platform.text.includes('Platformbeheer'))
  assert.equal((await query('admin','/dashboard')).status,404)
  assert.equal((await query('admin','/platform')).status,307)
  console.log('Both synthetic hosts served by one Next build. Anonymous API and invalid host checks passed.')
} finally {
  app.kill()
  api.closeAllConnections()
  api.close()
}
