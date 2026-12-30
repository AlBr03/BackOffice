import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const loadPackage = createRequire(import.meta.url)
const { chromium } = loadPackage('playwright')
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

// Mount the real component without requiring a signed-in development server.
const component = ts.transpileModule(read('components/backorder-editor.tsx'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText
const modules = ['react', 'react/jsx-runtime', 'scheduler', 'react-dom', 'react-dom/client']
const script = `
  const libs = {}
  function require(name) { return libs[name] }
  ${modules.map(name => {
    const file = name.split('/')[0] + '/cjs/' + name.replace('/', '-') + '.production.js'
    return `(function(exports){${read('node_modules/' + file)}})(libs['${name}'] = {});`
  }).join('\n')}
  ;(function(exports){${ts.transpileModule(read('lib/backorders.ts'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText}})(libs['@/lib/backorders']={})
  const exports = {}
  ${component}
  const React = libs.react
  function Form() {
    const [line,setLine]=React.useState({quantity:10,product:'Shirt'})
    return React.createElement(exports.BackorderEditor,{line,onChange:patch=>setLine({...line,...patch})})
  }
  libs['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(Form))
`

test('edit and receive a partial backorder on desktop and mobile', async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  for(const width of [375,1200]){
    const page=await browser.newPage({viewport:{width,height:800}})
    page.setDefaultTimeout(4000)
    await page.setContent('<body class="theme-modern"><form><main></main></form>')
    await page.addStyleTag({content:read('app/globals.css')})
    await page.addScriptTag({content:script})
    const button=name=>page.getByRole('button',{name,exact:true}).click()
    await button('+ Nalevering')
    await page.getByLabel('Openstaand aantal').fill('5')
    await page.getByLabel('Interne notitie').fill('Fictieve levering')
    await page.getByLabel('Nu ontvangen').fill('3')
    assert.equal(await page.locator('form').evaluate(form=>form.checkValidity()),false)
    await button('Ontvangst verwerken')
    assert.equal(await page.getByLabel('Openstaand aantal').inputValue(),'2')
    assert.equal(await page.locator('form').evaluate(form=>form.checkValidity()),true)
    assert.equal(await page.evaluate(()=>document.body.scrollWidth <= innerWidth),true)
    await button('Alles ontvangen')
    await button('+ Nalevering')
    assert.equal(await page.getByLabel('Interne notitie').inputValue(),'')
    await button('Nalevering verwijderen')
    await page.close()
  }
})