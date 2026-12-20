import { useEffect, useRef, useState } from 'react'
import { invoke, Channel } from '@tauri-apps/api/core'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { ArrowDown, ArrowUp, RotateCw, X } from 'lucide-react'
import '@xterm/xterm/css/xterm.css'
import { type Tab, type Status, type Preferences, mac } from './model'

type Message =
  { type: 'data'; bytes: number[] } | { type: 'ready' } | { type: 'exit'; code: number | null }
interface Props {
  tab: Tab
  active: boolean
  find: boolean
  hideFind: () => void
  prefs: Preferences
  onStatus: (status: Status) => void
  reconnect: () => void
  report: (e: unknown) => void
}

export function TerminalView({
  tab,
  active,
  find,
  hideFind,
  prefs,
  onStatus,
  reconnect,
  report,
}: Props) {
  const mount = useRef<HTMLDivElement>(null)
  const instance = useRef<{ term: Terminal; fit: FitAddon; search: SearchAddon } | null>(null)
  const [query, setQuery] = useState('')
  const [missing, setMissing] = useState(false)
  const [exit, setExit] = useState('')
  useEffect(() => {
    const el = mount.current!
    const term = new Terminal({
      ...prefs,
      allowProposedApi: false,
      lineHeight: 1.22,
      fontFamily: '"SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      theme: {
        background: '#0c1018',
        foreground: '#e0e7f3',
        cursor: '#87b6ff',
        selectionBackground: '#354c79',
        black: '#252c38',
        red: '#fc787e',
        green: '#4fd4a3',
        yellow: '#e5c17c',
        blue: '#679fff',
        magenta: '#bc92fa',
        cyan: '#66cee6',
        white: '#ced7e6',
      },
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    instance.current = { term, fit, search }
    term.open(el)
    fit.fit()
    term.focus()
    let disposed = false
    let closed = false
    const id = tab.id
    const events = new Channel<Message>()
    events.onmessage = (event) => {
      if (disposed || closed) return
      if (event.type === 'data') term.write(new Uint8Array(event.bytes))
      else if (event.type === 'ready') onStatus('ready')
      else {
        closed = true
        term.options.disableStdin = true
        setExit('连接已关闭' + (event.code != null ? ' · 退出码 ' + event.code : ''))
        onStatus('closed')
      }
    }
    const opened = invoke('connect', {
      id,
      profile: tab.profile,
      cols: term.cols,
      rows: term.rows,
      events,
    }).catch((e) => {
      if (!disposed) {
        closed = true
        setExit(String(e))
        onStatus('closed')
      }
    })
    term.onData((text) => {
      if (!closed) invoke('input', { id, text }).catch(report)
    })
    term.onResize(({ cols, rows }) => {
      if (!closed) invoke('resize', { id, cols, rows }).catch(report)
    })
    term.attachCustomKeyEventHandler((e) => {
      if (mac ? e.metaKey : e.ctrlKey && e.shiftKey) return false
      return true
    })
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) fit.fit()
    })
    observer.observe(el)
    return () => {
      disposed = true
      observer.disconnect()
      instance.current = null
      term.dispose()
      void opened.then(() => invoke('disconnect', { id })).catch(report)
    }
  }, [tab.id])
  useEffect(() => {
    const api = instance.current
    if (!api) return
    api.term.options = prefs
    if (active) {
      api.fit.fit()
      if (!find) api.term.focus()
    }
  }, [active, prefs, find])
  function lookup(back = false) {
    const search = instance.current!.search
    setMissing(!(back ? search.findPrevious(query) : search.findNext(query)))
  }
  return (
    <div className="terminal" hidden={!active}>
      <div className="emulator" ref={mount} />
      {find && (
        <form
          className="finder"
          onSubmit={(e) => {
            e.preventDefault()
            lookup()
          }}
        >
          <input
            autoFocus
            placeholder="查找终端内容"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setMissing(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') hideFind()
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault()
                lookup(true)
              }
            }}
          />
          {missing && <small>未找到</small>}
          <button type="button" title="上一个" onClick={() => lookup(true)}>
            <ArrowUp />
          </button>
          <button title="下一个">
            <ArrowDown />
          </button>
          <button type="button" title="关闭查找" onClick={hideFind}>
            <X />
          </button>
        </form>
      )}
      {exit && (
        <div className="exit">
          <span>{exit}</span>
          <button onClick={reconnect}>
            <RotateCw />
            重新连接
          </button>
        </div>
      )}
    </div>
  )
}
