// The proxy must be able to render this without loading a tenant's layout or data.
export function accessDeniedPage(dark: boolean) {
  const classic = process.env.NEXT_PUBLIC_UI_THEME === 'classic'
  return `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Geen toegang | Intertex</title>
  <style>
    * { box-sizing: border-box }
    body {
      margin: 0; min-height: 100dvh; display: flex; flex-direction: column;
      font: 16px/1.5 Arial, Helvetica, sans-serif;
      color: #52637e; --heading: #082d78; --surface: #fff; --border: #d9e2f0;
      --accent: #c80616; --badge: #fff1f2;
      background: radial-gradient(circle at top left, #e3061314, transparent 22%),
        radial-gradient(circle at top right, #12357c1a, transparent 28%),
        linear-gradient(#eff4fb, #f7f9fc);
    }
    .dark {
      color-scheme: dark; background: #0a1220; color: #b6c5dc;
      --heading: #dbe7ff; --surface: #0c1729; --border: #273955;
      --accent: #ff9ca6; --badge: #3b1c29;
    }
    header {
      padding: 18px 28px; color: white; font: 800 30px/1.2 Arial, sans-serif;
      letter-spacing: .02em; box-shadow: 0 16px 42px #081c4d29;
      background: linear-gradient(135deg,#071c4d,#12357c 48%,#0f5db2 82%,#e30613 135%);
    }
    .classic header { background: linear-gradient(90deg,#082d78,#164196 65%,#e30613) }
    header div { max-width: 1400px; margin: auto }
    main { flex: 1; display: grid; place-items: center; padding: 32px 16px }
    section {
      width: min(100%,430px); padding: clamp(20px,5vw,28px); background: var(--surface);
      border: 1px solid var(--border); border-radius: 18px; box-shadow: 0 8px 28px #082d781a;
    }
    svg { display: block; padding: 11px; border-radius: 14px; color: var(--accent); background: var(--badge) }
    h1 { margin: 18px 0 8px; color: var(--heading); font-size: clamp(26px,6vw,32px); line-height: 1.2 }
    p { margin: 0 0 24px }
    a {
      display: block; padding: 12px 16px; border-radius: 14px; color: white;
      font-weight: 700; text-align: center; text-decoration: none;
      background: linear-gradient(135deg,#12357c,#164196 58%,#0f5db2);
      box-shadow: 0 10px 24px #12357c24;
    }
    a:hover { background: #082d78 }
    a:focus-visible { outline: 3px solid var(--heading); outline-offset: 4px }
  </style>
</head>
<body class="${dark ? 'dark' : 'light'} ${classic ? 'classic' : 'modern'}">
  <header><div>Intertex</div></header>
  <main>
    <section aria-labelledby="title">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <rect x="4" y="10" width="16" height="12" rx="3"/>
        <path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/>
      </svg>
      <h1 id="title">Geen toegang</h1>
      <p>Je account heeft geen toegang tot deze omgeving. Controleer het webadres of log in met een ander account.</p>
      <a href="/login">Met een ander account inloggen</a>
    </section>
  </main>
</body>
</html>`
}
