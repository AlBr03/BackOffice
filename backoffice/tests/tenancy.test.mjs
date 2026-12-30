import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac,randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server.js'
import { load } from './load-ts.mjs'
const hosts=load('lib/tenant-host.ts')
const policy=load('lib/mail-policy.ts')

test('hosted demo requires isolated configuration and rejects other tenants and workers',async()=>{
  const saved=process.env
  const settings={VERCEL_ENV:'production',VERCEL_PROJECT_ID:'prj_3W89q2ad60H8xdXPbQRji4zJDCK5',
    VERCEL_GIT_COMMIT_REF:'feature/multi-tenant-intertex',NEXT_PUBLIC_INTERTEX_ROOT:'intertex.nl',
    INTERTEX_STAGING_URL:'https://xfivejkyjyqxsdzaygxt.supabase.co',NEXT_PUBLIC_SUPABASE_URL:'https://xfivejkyjyqxsdzaygxt.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'mock',INTERTEX_STAGING_SERVICE_KEY:'demo-only',
    INTERTEX_LIVE_MAIL:'false',INTERTEX_AUTH_MAIL:'false',ENABLE_PUBLIC_REGISTRATION:'false'}
  try {
    process.env={...settings,SUPABASE_SERVICE_ROLE_KEY:'unrelated'}
    assert.equal(hosts.environmentReady(),true)
    assert.equal(hosts.tenantSlug('demo.intertex.nl'),'demo')
    assert.equal(hosts.tenantSlug('testpartner.intertex.nl'),null)
    assert.equal(hosts.tenantSlug('backoffice-demo-one.vercel.app'),'testpartner')
    assert.equal(hosts.tenantOrigin('testpartner'),'https://backoffice-demo-one.vercel.app')
    for(const k of Object.keys(settings)){
      process.env[k]=''
      assert.equal(hosts.environmentReady(),false,k)
      process.env[k]=settings[k]
    }
    const system=load('lib/supabase/system.ts',{'server-only':{},'@supabase/supabase-js':{createClient:(_,key)=>key}})
    assert.equal(system.systemClient(),'demo-only')
    const {updateSession}=load('lib/supabase/middleware.ts',{'./system':{systemClient:()=>assert.fail('unexpected database access')}})
    for(const [slug,path] of [['admin','/platform'],['testpartner','/login'],['demo','/api/mail/process'],['demo','/api/reminders/orders']]){
      const host=slug+'.intertex.nl'
      assert.equal((await updateSession(new NextRequest('https://'+host+path,{headers:{host}}))).status,404)
    }
  } finally {process.env=saved}
})

test('second demo host is isolated in browser and authenticated middleware',async()=>{
  const saved=process.env
  const second='backoffice-demo-one.vercel.app'
  try {
    process.env={}
    assert.equal(hosts.tenantSlug(second),null)
    process.env={NEXT_PUBLIC_HOSTED_DEMO:'true'}
    assert.equal(hosts.tenantSlug(second),'testpartner')
    assert.equal(hosts.tenantSlug(second+'.example.test'),null)
    let user='demo'
    const db={from(table){
      const filters={}
      return {select(){return this},eq(k,v){filters[k]=v;return this},async maybeSingle(){
        return {data:table==='partners'?{id:filters.subdomain}:filters.partner_id===filters.user_id?{active:true}:null}
      }}
    }}
    const {updateSession}=load('lib/supabase/middleware.ts',{
      '@/lib/tenant-host':{...hosts,isDemoProject:()=>true,environmentReady:()=>true},
      './system':{systemClient:()=>db},
      '@supabase/ssr':{createServerClient:()=>({auth:{getUser:async()=>({data:{user:{id:user}}})}})}
    })
    for (user of ['demo','testpartner']) {
      for (const host of ['demo.intertex.nl',second]) {
        const request=new NextRequest('https://'+host+'/dashboard',{headers:{host,'x-intertex-partner':user}})
        assert.equal((await updateSession(request)).status,user===hosts.tenantSlug(host)?200:403)
      }
    }
  } finally {process.env=saved}
})

test('preview origins are distinct, exact and closed to arbitrary hosts',()=>{
  const saved = process.env
  try {
    process.env = {...saved,NEXT_PUBLIC_INTERTEX_ROOT:'intertex-preview.invalid',
      NEXT_PUBLIC_DEMO_HOST:'branch.vercel.app',NEXT_PUBLIC_TESTPARTNER_HOST:'build.vercel.app'}
    for (const [slug,host] of [['demo','branch.vercel.app'],['testpartner','build.vercel.app']]) {
      assert.equal(hosts.tenantSlug(host),slug)
      assert.equal(hosts.tenantOrigin(slug),'https://'+host)
    }
    for (const host of ['demo.intertex.nl','admin.intertex-preview.invalid','unknown.vercel.app','branch.vercel.app.evil.test'])
      assert.equal(hosts.tenantSlug(host),null)
    assert.throws(()=>hosts.tenantOrigin('admin'))
    process.env.NEXT_PUBLIC_TESTPARTNER_HOST='branch.vercel.app'
    assert.equal(hosts.tenantSlug('branch.vercel.app'),null)
  } finally { process.env = saved }
})

test('hostname parser allows one label and rejects domain suffix tricks and reserved labels',()=>{
  assert.equal(hosts.tenantSlug('Demo.intertex.nl'),'demo')
  assert.equal(hosts.tenantSlug('testpartner.localhost:3000','localhost'),'testpartner')
  for(const name of ['demo.intertex.nl.example.test','demo.foo.intertex.nl','api.intertex.nl','-demo.intertex.nl','demo.intertex.nl,other','demo.intertex.nl:444'])
    assert.equal(hosts.tenantSlug(name),null)
})
test('real proxy handler refuses foreign dashboard, API, file, public tracking and admin URLs',async()=>{
  const db={from(table){
    const filters={}
    return { select(){return this},eq(k,v){filters[k]=v;return this},async maybeSingle(){
      if(table==='partners') return {data:['demo','testpartner'].includes(filters.subdomain)?{id:filters.subdomain}:null}
      return {data:table==='partner_memberships' && filters.partner_id==='demo' && filters.user_id==='user' && filters.active?{}:null}
    }}
  }}
  const {updateSession}=load('lib/supabase/middleware.ts',{
    '@/lib/tenant-host':{...hosts,environmentReady:()=>true},
    './system':{systemClient:()=>db},
    '@supabase/ssr':{createServerClient:()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})}})}
  })
  const visit=(name,path)=>updateSession(new NextRequest('https://'+name+'.intertex.nl'+path,
    {headers:{host:name+'.intertex.nl','x-intertex-partner':'demo','x-forwarded-host':'demo.intertex.nl'}}))
  const navigate=(path,mode)=>updateSession(new NextRequest('https://testpartner.intertex.nl'+path,
    {headers:{host:'testpartner.intertex.nl',accept:'text/html,application/xhtml+xml',cookie:'ui-mode='+mode}}))
  for (const mode of ['light','dark']) {
    const denied=await navigate('/dashboard',mode)
    assert.equal(denied.status,403)
    assert.match(denied.headers.get('content-type'),/text\/html/)
    assert.match(denied.headers.get('cache-control'),/no-store/)
    const html=await denied.text()
    assert.ok(html.includes('<body class="'+mode+' '))
    assert.match(html,/Geen toegang/)
    assert.ok(html.includes('href="/login"'))
    assert.ok(!html.includes('testpartner'))
  }
  assert.equal(await (await navigate('/api/accounts','dark')).text(),'Geen toegang')
  for(const path of ['/dashboard','/api/orders/x/status','/api/orders/x/files/y','/api/accounts','/api/settings/business','/bestelstatus/token']) {
    assert.equal((await visit('testpartner',path)).status,403)
    const ok=await visit('demo',path)
    assert.equal(ok.status,200)
    assert.match(ok.headers.get('cache-control'),/no-store/)
  }
  assert.equal((await visit('admin','/platform')).status,403)
  assert.equal((await visit('missing','/dashboard')).status,404)
})
test('privileged PostgREST requests bind lookups, writes, and reject unapproved tables',()=>{
  const {scopeRequest}=load('lib/supabase/scope.ts')
  const base='https://example.test/rest/v1/'
  for(const method of ['GET','PATCH','DELETE','POST']){
    const {url,opts}=scopeRequest(base+'orders?id=eq.foreign',{method,body:'{"partner_id":"other"}'},'demo')
    if(method!=='POST') assert.equal(url.searchParams.get('partner_id'),'eq.demo')
    if(['POST','PATCH'].includes(method)) assert.equal(JSON.parse(opts.body).partner_id,'demo')
  }
  assert.throws(()=>scopeRequest(base+'platform_admins',{},'demo'))
})
test('verified identity, address validation, retries and signatures fail closed',()=>{
  const identity={sender_email:'sales@a.example.test',sender_name:'Demo',verified_domain:'a.example.test',provider:'resend',verified_at:'today'}
  assert.equal(policy.approvedSender(identity).sender,identity.sender_email)
  assert.throws(()=>policy.approvedSender({...identity,verified_at:null}))
  assert.throws(()=>policy.approvedSender({...identity,sender_email:'sales@b.example.test'}))
  assert.throws(()=>policy.address('demo@example.test\r\nBcc: other@example.test'))
  assert.equal(policy.failureStatus(1,'temporary'),'retry')
  assert.equal(policy.failureStatus(6,'temporary'),'failed')
  assert.equal(policy.failureStatus(1,'identity'),'blocked')
  const key=randomBytes(32), secret='whsec_'+key.toString('base64'), time=String(Math.floor(Date.now()/1000))
  const body='{"type":"email.bounced"}'
  const signature=createHmac('sha256',key).update('test.'+time+'.'+body).digest('base64')
  const headers=new Headers({'svix-id':'test','svix-timestamp':time,'svix-signature':'v1,'+signature})
  assert.equal(policy.validSignature(headers,body,secret),true)
  assert.equal(policy.validSignature(headers,body+' ',secret),false)
  headers.set('svix-timestamp','1')
  assert.equal(policy.validSignature(headers,body,secret),false)
})
test('worker derives partner from claimed order, isolates recipients and reloads changed settings',async()=>{
  const recipients={demo:'demo@example.test',testpartner:'testpartner@example.test'}
  const sent=[]
  let tenant
  const queue=['demo','testpartner','demo']
  const db={rpc:async name=>name==='claim_mail'?{data:[{partner_id:queue.shift(),event_type:'expand_created',order_id:'order'}]}:{data:true},
    from(table){
      const filters={}
      return {select(){return this},eq(k,v){filters[k]=v;return this},in(){return {data:[]}},single(){
        if(table==='partners')return {data:{id:filters.id,name:filters.id}}
        if(table==='orders') return {data:{id:filters.id,partner_id:tenant,order_number:'123456',quantity:1,club_name:'Club'}}
        if(table==='partner_email_settings')return {data:{enabled:true,enabled_events:['partner_created'],notification_email:recipients[tenant],additional_notification_emails:[]}}
        throw Error('unexpected query')
      }}
    }}
  const {processOne}=load('lib/mail-worker.ts',{
    'server-only':{},'./supabase/system':{systemClient:()=>db},'./supabase/admin':{createAdminClient:async()=>db},
    './tenant':{job:{run:(partner,fn)=>{tenant=partner.id;return fn()}},currentPartner:()=>({id:tenant,name:tenant})},
    './resend':{deliver(){throw Error('real sending forbidden')}},
    './order-notifications':{sendOrderCreatedEmail:async()=>{}},'./public-url':{getPublicAppUrl:()=>hosts.tenantOrigin(tenant)},
    './queue-message':{queueMessage:async(event,number,message)=>sent.push(message)}
  })
  await processOne();await processOne()
  recipients.demo='changed@example.test'
  await processOne()
  assert.deepEqual(sent.map(s=>s.to),['demo@example.test','testpartner@example.test','changed@example.test'])
  assert.match(sent[0].html,/demo\.intertex\.nl/)
  assert.match(sent[1].html,/testpartner\.intertex\.nl/)
})

test('Resend transport checks the exact domain and submits one approved address with the retry key',async()=>{
  const original=globalThis.fetch
  const saved={...process.env}
  const calls=[]
  try {
    globalThis.fetch=async (url,options)=>{
      calls.push({url,options})
      return Response.json(url.endsWith('/emails') ? {id:'synthetic'} :
        {id:'a1234567',name:'demo.example.test',status:'verified',capabilities:{sending:'enabled'}})
    }
    const {deliver}=load('lib/resend.ts',{'server-only':{},'./mail':{sendMail:()=>assert.fail('wrong transport')}})
    const config={sender_name:'Example',sender_email:'sales@demo.example.test',verified_domain:'demo.example.test',
      domain_id:'a1234567',verified_at:'today',provider:'resend'}
    const payload={to:'demo@example.test',subject:'Synthetic',text:'Example',html:'<p>Example</p>'}
    Object.assign(process.env,{VERCEL_ENV:'preview',INTERTEX_LIVE_MAIL:'true',RESEND_API_KEY:'mock',RESEND_DOMAIN_KEY:'mock'})
    assert.equal((await deliver(config,payload,'same-key',1)).status,'mock')
    assert.equal(calls.length,0)
    process.env.VERCEL_ENV='production'
    await assert.rejects(deliver({...config,verified_domain:'other.example.test'},payload,'same-key',1))
    for(const n of [1,2]) await deliver(config,payload,'same-key',n)
    assert.equal(calls.length,4)
    for(const {url,options} of [calls[1],calls[3]]) {
      assert.equal(url,'https://api.resend.com/emails')
      assert.equal(options.headers['Idempotency-Key'],'same-key')
      assert.equal(JSON.parse(options.body).from,'Example <sales@demo.example.test>')
      assert.deepEqual(JSON.parse(options.body).to,[payload.to])
    }
  } finally {
    globalThis.fetch=original
    for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key]
    Object.assign(process.env,saved)
  }
})

test('mail worker rechecks pending backorders before releasing a pickup email',async()=>{
  for(const quantity of [0,1]){
    let status, deliveries=0
    const db={
      rpc(name,args){
        if(name==='claim_mail')return {data:[{partner_id:'demo',event_type:'ready',payload:{to:'foo@example.test'},attempts:1}]}
        status=args.p_status
        return {data:true}
      },
      from(table){return {select(){return this},eq(){return this},single(){
        return {data:{partners:{id:'demo'},partner_email_settings:{provider:'resend'},
          orders:{customer_email:'foo@example.test',order_items:[{backorder_quantity:quantity}]}}[table]}
      }}}
    }
    const {processOne}=load('lib/mail-worker.ts',{
      'server-only':{},'./supabase/system':{systemClient:()=>db},'./supabase/admin':{},'./tenant':{},
      './resend':{deliver(){deliveries++;return {status:'sent'}}},
      './order-notifications':{},'./public-url':{},'./queue-message':{}
    })
    await processOne()
    assert.equal(status,quantity?'skipped':'sent')
    assert.equal(deliveries,quantity?0:1)
  }
})
