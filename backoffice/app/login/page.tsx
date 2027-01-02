'use client'

import { useBusinessSettings } from '@/components/business-provider'
import Link from 'next/link'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export default function LoginPage() {
  const {business} = useBusinessSettings()
  const supabase = createClient()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      setError(error.message)
      return
    }

    window.location.href = window.location.hostname.startsWith('admin.') ? '/platform' : '/dashboard'
  }

  return (
    <div
      style={{
        minHeight: 'calc(100vh - 140px)',
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 430,
          background: 'var(--surface)',
          padding: 28,
          borderRadius: 18,
          boxShadow: '0 8px 28px rgba(8,45,120,0.10)',
          border: '1px solid var(--border)',
        }}
      >
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: 1.2,
              color: 'var(--link-color)',
              marginBottom: 8,
            }}
          >
            {business.company.name}
          </div>
          <h1 style={{ margin: 0, color: 'var(--heading-color)' }}>Inloggen</h1>
          <p style={{ margin: '8px 0 0 0', color: 'var(--text-soft)' }}>
            Log in bij {business.company.name}
          </p>
        </div>

        <form onSubmit={onSubmit} style={{ display: 'grid', gap: 12 }}>
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="E-mailadres"
            type="email"
          />
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Wachtwoord"
            type="password"
          />
          <button type="submit">Inloggen</button>
          {error ? <p style={{ color: 'var(--error-text)', margin: 0 }}>{error}</p> : null}
        </form>

        <div style={{ marginTop: 18, color: 'var(--text-soft)' }}>
          <Link href="/forgot-password">Wachtwoord vergeten?</Link>
        </div>

        <div style={{ marginTop: 18, color: 'var(--text-soft)' }}>
          Nog geen account? <Link href="/register">Maak een account aan</Link>
        </div>

        <div
          style={{
            marginTop: 20,
            color: 'var(--text-soft)',
            fontSize: 11,
            lineHeight: 1.45,
            textAlign: 'center',
          }}
        >
          Ontworpen en ontwikkeld door Alexander Brinkman. Alle rechten voorbehouden.
        </div>
      </div>
    </div>
  )
}
