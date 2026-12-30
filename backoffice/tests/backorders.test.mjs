import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {load} from './load-ts.mjs'

const {backorderSummary,backorderError,receive,backorderFields}=load('lib/backorders.ts')
const {normalizeProductLines,serializeProductLines,parseProductDescription}=load('lib/order-fields.ts')
const {Backorders}=load('components/backorders.tsx')
const shirt={product:'Shirt',productCode:'100',size:'S',quantity:10}
const xl={...shirt,size:'XL',quantity:5,backorder_quantity:5,backorder_note:'Intern',backorder_date:'2027-01-03'}

test('legacy lines still work and the product description contains no internal metadata',()=>{
  const legacy=parseProductDescription(serializeProductLines([shirt]))
  assert.equal(backorderSummary(legacy).open,0)
  assert.equal(renderToStaticMarkup(createElement(Backorders,{items:legacy})), '')
  assert.equal(serializeProductLines([xl]),serializeProductLines([{...xl,backorder_quantity:0,backorder_note:null}]))
})

test('one size, multiple sizes and saved partial receipts keep ordered totals intact',()=>{
  const lines=normalizeProductLines([shirt,xl])
  assert.equal(backorderSummary(lines).available,10)
  assert.equal(backorderSummary(lines).pending.length,1)
  const partial={...xl,...receive(xl,3)}
  assert.equal(partial.backorder_quantity,2)
  assert.equal(partial.backorder_date,xl.backorder_date)
  const saved=JSON.parse(JSON.stringify(normalizeProductLines([{...shirt,backorder_quantity:3},partial])))
  assert.equal(backorderSummary(saved).pending.length,2)
  assert.equal(backorderSummary(saved).open,5)
  assert.equal(backorderSummary(saved).available,10)
  assert.deepEqual(receive(partial,2),{backorder_quantity:0,backorder_date:null,backorder_note:null})
  assert.deepEqual(backorderFields({...xl,backorder_quantity:0}),receive(xl,5))
  assert.equal(backorderSummary([{...xl,backorder_quantity:1}]).available,4)
})

test('invalid amounts and over-receipts are rejected',()=>{
  for(const n of [-1,0,1.5,6,NaN]) assert.equal(receive(xl,n),null)
  for(const n of [-1,1.5,6,NaN]) assert.ok(backorderError([{...xl,backorder_quantity:n}]))
  assert.equal(backorderError([shirt,xl]),undefined)
})

test('internal notes are not shown to customers',()=>{
  const view=internal=>renderToStaticMarkup(createElement(Backorders,{items:[shirt,xl],internal,ready:true}))
  assert.match(view(true),/Intern/)
  assert.doesNotMatch(view(false),/Intern/)
  assert.match(view(false),/03-01-2027/)
  assert.match(view(false),/Beschikbaar deel gereed/)
})

test('dashboard combines open lines, search, store, sorting and pagination before fetching',async()=>{
  const calls=[]
  const query={}
  for(const method of ['select','eq','gt','not','order','or','range']){
    query[method]=(...args)=>{calls.push([method,...args]);return query}
  }
  query.single=async()=>({data:{role:'store',store_id:'shop'}})
  const page=load('app/dashboard/page.tsx',{
    '@/components/dropdown-provider':{},'@/components/dashboard-live-table':{},
    '@/lib/business-settings-server':{loadPersonalSettings:async()=>({settings:{dashboard:{}}})},
    '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'u'}}})},from:()=>query})}
  })
  await page.default({searchParams:{backorders:'1',q:'Shirt',sort:'customer',page:'2'}})
  assert.ok(calls.some(([op,key,value])=>op==='eq'&&key==='store_id'&&value==='shop'))
  assert.ok(calls.some(([op,key])=>op==='order'&&key==='club_name'))
  assert.ok(calls.some(([op,key])=>op==='or'&&key.includes('Shirt')))
  assert.ok(calls.some(([op,key])=>op==='gt'&&key==='pending.backorder_quantity'))
  assert.ok(calls.some(([op,key])=>op==='not'&&key==='pending'))
  assert.deepEqual(calls.at(-1),['range',100,199])
})
