import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { createClient } from '@/lib/supabase/client'

type Props = Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
  field: 'club_name' | 'customer_email' | 'accepted_by' | 'supplier'
  value: string
  onChange: (value: string) => void
}

export function AutocompleteInput({ field, value, onChange, ...props }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [searching, setSearching] = useState(false)
  const [items, setItems] = useState<string[]>([])
  const [active, setActive] = useState(-1)
  const [status, setStatus] = useState('')
  const start = field === 'customer_email' ? value.lastIndexOf(',') + 1 : 0
  const query = searching ? value.slice(start).trim().toLowerCase() : ''
  const open = items.length > 0

  function reset(search = false) {
    setSearching(search)
    setItems([])
    setActive(-1)
    setStatus('')
  }

  function select(item: string) {
    reset()
    onChange(value.slice(0, start) + item)
  }

  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      setStatus('Suggesties laden...')
      try {
        const { data, error } = await createClient()
          .rpc('order_suggestions', { p_field: field, p_query: query })
          .abortSignal(signal)
        if (signal.aborted) return
        if (error || !Array.isArray(data)) throw error
        setItems(data.map((row: { suggestion: string }) => row.suggestion))
        setStatus(data.length ? '' : 'Geen suggesties')
      } catch {
        if (!signal.aborted) setStatus('Suggesties niet beschikbaar')
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [field, query])

  // The browser top layer escapes clipping inside dialogs and scrolling forms.
  useLayoutEffect(() => {
    const list = menu.current
    const anchor = input.current
    if (!open || !list || !anchor) return
    const viewport = window.visualViewport
    function position() {
      if (!anchor || !list) return
      const rect = anchor.getBoundingClientRect()
      const top = viewport?.offsetTop ?? 0
      const below = top + (viewport?.height ?? innerHeight) - rect.bottom - 8
      const above = rect.top - top - 8
      const flip = below < 160 && above > below
      Object.assign(list.style, {
        left: rect.left + 'px',
        width: rect.width + 'px',
        maxHeight: Math.max(0, Math.min(320, flip ? above : below)) + 'px',
        top: (flip ? rect.top - 4 : rect.bottom + 4) + 'px',
        transform: flip ? 'translateY(-100%)' : '',
      })
    }
    position()
    list.showPopover?.()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [open])

  useLayoutEffect(() => {
    if (active >= 0) menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return <>
    <input
      aria-label={props.placeholder}
      {...props}
      ref={input}
      value={value}
      autoComplete="off"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
      onBlur={() => reset()}
      onChange={event => {
        const next = event.target.value
        const part = field === 'customer_email' ? next.slice(next.lastIndexOf(',') + 1) : next
        if (!searching || part.trim().toLowerCase() !== query) reset(true)
        onChange(next)
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' && searching) {
          event.preventDefault()
          event.stopPropagation()
          reset()
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!open) {
            setSearching(true)
            return
          }
          event.preventDefault()
          const down = event.key === 'ArrowDown'
          setActive(active < 0 ? (down ? 0 : items.length - 1)
            : (active + (down ? 1 : -1) + items.length) % items.length)
        } else if (event.key === 'Enter' && active >= 0) {
          event.preventDefault()
          select(items[active])
        }
      }}
    />
    <span role="status" className="suggestion-status">{status}</span>
    {open && <div ref={menu} id={id} role="listbox" aria-label={props.placeholder}
      className="order-suggestions" popover="manual">
      {items.map((item, index) => (
        <div key={item} role="option" id={id + '-' + index} aria-selected={index === active}
          onMouseDown={event => event.preventDefault()}
          onClick={() => select(item)}>
          {item}
        </div>
      ))}
    </div>}
  </>
}
