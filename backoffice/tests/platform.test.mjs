import test from 'node:test'
import assert from 'node:assert/strict'
import {load} from './load-ts.mjs'
const {partnerSlug,filterPartners,phase}=load('lib/platform.ts')
test('partner host names exclude reserved destinations and nested labels',()=>{
  for(const name of ['admin','WWW','auth','app','api','platform','login','a.b','a:80','-a','a-','a'.repeat(64)])
    assert.throws(()=>partnerSlug(name))
  assert.equal(partnerSlug(' Sport-1 '),'sport-1')
})
test('partner overview reports incomplete and failed setup and filters real rows',()=>{
  const base={name:'Club',id:'1',subdomain:'abc',active:false}
  assert.equal(phase(base),'In inrichting')
  assert.equal(phase({...base,activated_at:'yesterday'}),'Inactief')
  assert.equal(phase({...base,failed:true}),'Fout')
  const rows=[{...base,active:true,admins:1,orders:1},{...base,id:'2',active:true,admins:2,orders:4},base]
  assert.deepEqual(filterPartners(rows,'ABC','Actief','orders').map(x=>x.id),['2','1'])
})
test('privileged server actions reject partner hosts, ordinary admins and forged origins before a system write',async()=>{
  for(const [slug,actor,origin] of [['demo','user','demo'],['admin',null,'admin'],['admin','owner','evil']]){
    const {administer}=load('app/platform/actions.ts',{
      'next/cache':{},'next/navigation':{},'next/headers':{headers:async()=>new Headers({origin:'https://'+origin+'.intertex.nl'})},
      '@/lib/tenant':{requestSlug:async()=>slug,platformActor:async()=>actor},
      '@/lib/platform-server':{},'@/lib/resend':{},'@/lib/supabase/server':{},
      '@/lib/supabase/system':{systemClient:()=>assert.fail('service role used')}
    })
    for(const action of ['access','admin','activate','sender','test','invite','create','deactivate','domain']){
      const data=new FormData()
      data.set('action',action)
      data.set('partner','10000000-0000-4000-8000-000000000001')
      await assert.rejects(administer(data),/Geen toegang/)
    }
  }
})
test('platform identity requires admin host and active database grant',async()=>{
  for(const [slug,active] of [['admin',false],['demo',true],['admin',true]]){
    const query={select(){return this},eq(){return this},maybeSingle:async()=>({data:active?{user_id:'owner'}:null})}
    const {platformActor}=load('lib/tenant.ts',{
      'server-only':{},'next/headers':{headers:async()=>new Headers({host:slug+'.intertex.nl'})},
      './supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})},
      './supabase/system':{systemClient:()=>({from:()=>query})}
    })
    assert.equal(!!await platformActor(),slug==='admin'&&active)
  }
})
