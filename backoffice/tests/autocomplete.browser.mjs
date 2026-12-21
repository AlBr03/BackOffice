import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const loadPackage = createRequire(import.meta.url)
const { chromium } = loadPackage('playwright')
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

// Mount the real component without requiring a signed-in development server.
const component = ts.transpileModule(read('components/autocomplete-input.tsx'), {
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
  libs['@/lib/supabase/client'] = { createClient: () => ({
    rpc: (_, args) => ({ abortSignal: () => window.search(args.p_query) })
  }) }
  const exports = {}
  ${component}
  const React = libs.react
  function Form() {
    const [value, onChange] = React.useState('')
    return React.createElement(exports.AutocompleteInput, {
      field: 'customer_email', type: 'email', multiple: true, required: true,
      placeholder: 'Email', value, onChange
    })
  }
  libs['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(Form))
`

test('desktop and touch autocomplete', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ viewport: { width: mobile ? 375 : 1200, height: 640 }, hasTouch: mobile, isMobile: mobile })
    page.setDefaultTimeout(4000)
    await page.exposeFunction('search', async q => {
      if (q === 'error') throw Error('offline')
      if (q === 'slow') await new Promise(resolve => setTimeout(resolve, 750))
      return { data: q === 'none' ? [] : ['1','2'].map(n => ({ suggestion: q + n + '@example.nl' })) }
    })
    await page.route('http://localhost/**', route => route.fulfill({ contentType: 'text/html', body: `
      <meta name="viewport" content="width=device-width">
      <style>${read('app/globals.css')}</style>
      <body class="theme-classic"><form onsubmit="event.preventDefault(); window.submitted=true">
        <main style="height:65px; overflow:auto"></main><button>Save</button>
      </form><script>${script}</script>` }))
    await page.goto('http://localhost/')
    const input = page.getByRole('combobox')
    const options = page.getByRole('option')
    assert.equal(await input.evaluate(el => el.checkValidity()), false)
    await input.fill('first@example.nl,jo')
    await options.first().waitFor()
    const box = await page.getByRole('listbox').boundingBox()
    assert.ok(box.y >= 45 && box.width <= page.viewportSize().width)
    await input.press('ArrowDown')
    await input.press('ArrowUp')
    await input.press('Enter')
    assert.equal(await input.inputValue(), 'first@example.nl,jo2@example.nl')
    assert.equal(await page.evaluate(() => !!window.submitted), false)
    await input.fill('slow')
    await page.getByText('Suggesties laden...').waitFor({ state: 'attached' })
    await input.fill('new')
    await options.first().waitFor()
    await page.waitForTimeout(600)
    assert.equal(await options.first().textContent(), 'new1@example.nl')
    if (mobile) await options.first().tap()
    else await options.first().click()
    assert.equal(await input.inputValue(), 'new1@example.nl')
    await page.reload()
    await input.fill('jo')
    await options.first().waitFor()
    await input.press('Escape')
    assert.equal(await options.count(), 0)
    for (const [q, message] of [['none','Geen suggesties'], ['error','Suggesties niet beschikbaar']]) {
      await input.fill(q)
      await page.getByText(message).waitFor({ state: 'attached' })
      assert.equal(await options.count(), 0)
    }
    await input.fill('free@example.nl')
    await options.first().waitFor()
    await input.press('Tab')
    assert.equal(await input.inputValue(), 'free@example.nl')
    assert.equal(await input.evaluate(el => el.checkValidity()), true)
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BUTTON')
    await page.close()
  }
})
