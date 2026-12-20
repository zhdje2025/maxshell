import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  ArrowRight,
  Cable,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CirclePlus,
  Command,
  Folder,
  FolderSync,
  House,
  Keyboard,
  Laptop,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  PanelLeft,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings2,
  SquareTerminal,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import {
  address,
  blank,
  defaults,
  mac,
  mod,
  quickProfile,
  uid,
  type Preferences,
  type Profile,
  type Status,
  type Tab,
} from './model'
import { Editor, Modal, Settings, Shortcuts } from './Dialogs'
import { TerminalView } from './Terminal'
import { Files } from './Files'
import './style.css'

type Dialog =
  'settings' | 'keys' | { edit: Profile } | { tab: Tab; action: 'close' | 'disconnect' | 'restart' }
const label = (t: Tab) => t.profile?.name ?? '本地终端'
const statusText = { pending: '连接中', ready: '已连接', closed: '已断开' }

function Sidebar({
  profiles,
  tabs,
  active,
  edit,
  start,
}: {
  profiles: Profile[]
  tabs: Tab[]
  active?: Tab
  edit: (p: Profile) => void
  start: (p: Profile | null) => void
}) {
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState<string[]>([])
  const groups = new Map<string, Profile[]>()
  for (const p of profiles) {
    if (![p.name, p.group, address(p)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
      continue
    const group = p.group || '我的会话'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(p)
  }
  if (!profiles.length) groups.set('我的会话', [])
  return (
    <aside>
      <div className="side-title">
        会话管理
        <span className="grow" />
        <button title="添加会话" onClick={() => edit(blank())}>
          <Plus />
        </button>
      </div>
      <div className="filter">
        <Search />
        <input placeholder="搜索会话" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button title="清除搜索" onClick={() => setQuery('')}>
            <X />
          </button>
        )}
      </div>
      <div className="tree">
        {[...groups].map(([group, items]) => {
          const fold = folded.includes(group) && !query
          return (
            <div key={group}>
              <button
                className="group"
                aria-expanded={!fold}
                onClick={() => setFolded(fold ? folded.filter((g) => g !== group) : [...folded, group])}
              >
                {fold ? <ChevronRight /> : <ChevronDown />}
                <Folder className="folder" />
                <span>{group}</span>
                <small>{items.length}</small>
              </button>
              {!fold &&
                items.map((p) => (
                  <div
                    key={p.id}
                    className={'profile ' + (active?.profile?.id === p.id ? 'current' : '')}
                  >
                    <button
                      className="profile-start"
                      title={'连接 ' + address(p)}
                      onClick={() => start(p)}
                    >
                      <Server />
                      <span>
                        {p.name}
                        <small>{address(p)}</small>
                      </span>
                      {tabs.some((t) => t.profile?.id === p.id && t.status === 'ready') && (
                        <i className="dot ready" />
                      )}
                    </button>
                    <button title={'编辑 ' + p.name} className="edit" onClick={() => edit(p)}>
                      <Pencil />
                    </button>
                  </div>
                ))}
              {!fold && !items.length && (
                <button className="first" onClick={() => edit(blank())}>
                  <Plus />
                  添加第一个会话
                </button>
              )}
            </div>
          )
        })}
        {!groups.size && <p className="no-results">没有匹配的会话</p>}
      </div>
      <button className="local" onClick={() => start(null)}>
        <Laptop />
        本地终端
        <span className="grow" />
        <kbd>{mod}T</kbd>
      </button>
    </aside>
  )
}

function App() {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loaded, setLoaded] = useState(false)
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState('')
  const active = tabs.find((t) => t.id === activeId)
  const [dialog, setDialog] = useState<Dialog>()
  const [side, setSide] = useState(true)
  const [showFiles, setShowFiles] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [large, setLarge] = useState(false)
  const [transferId, setTransferId] = useState('')
  const [find, setFind] = useState(false)
  const [prefs, setPrefs] = useState<Preferences>(() => {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem('terminal') || '{}') }
    } catch {
      return defaults
    }
  })
  const [error, setError] = useState('')
  const [target, setTarget] = useState('')
  const [port, setPort] = useState('22')
  const quick = useRef<HTMLInputElement>(null)
  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  const close = () => setDialog(undefined)
  const edit = (p: Profile) => setDialog({ edit: p })
  const tabTitle = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isTauri()) return
    invoke<Profile[]>('profiles')
      .then((list) => {
        setProfiles(list)
        setLoaded(true)
      })
      .catch((e) => report('会话配置读取失败：' + e))
  }, [])
  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setError(''), 5500)
    return () => clearTimeout(timer)
  }, [error])
  useEffect(() => {
    tabTitle.current?.scrollIntoView({ inline: 'nearest' })
  }, [activeId])
  function select(id: string) {
    setActiveId(id)
    setFind(false)
    setLarge(false)
    if (!id) setShowFiles(false)
  }
  function home() {
    select('')
    requestAnimationFrame(() => quick.current?.focus())
  }
  function files() {
    if (!isTauri()) return report('请通过桌面应用使用文件传输')
    setMounted(true)
    setShowFiles((v) => !v)
    setLarge(false)
  }
  function start(profile: Profile | null, replace?: string) {
    if (!isTauri()) return report('请通过 npm start 启动桌面应用')
    const tab: Tab = { id: uid(), profile, status: 'pending' }
    setTabs((prev) => (replace ? prev.map((t) => (t.id === replace ? tab : t)) : [...prev, tab]))
    select(tab.id)
    setError('')
  }
  function status(id: string, status: Status) {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)))
  }
  function action(t: Tab, action: 'close' | 'disconnect' | 'restart', confirmed = false) {
    if (transferId === t.id) return report('正在传输文件，请等待传输完成')
    if (!confirmed && t.status !== 'closed') return setDialog({ tab: t, action })
    close()
    if (action === 'restart') return start(t.profile, t.id)
    if (action === 'disconnect') return void invoke('disconnect', { id: t.id }).catch(report)
    const pos = tabs.findIndex((other) => other.id === t.id)
    const rest = tabs.filter((other) => other.id !== t.id)
    if (t.id === activeId) select((rest[pos] || rest.at(-1))?.id || '')
    setTabs(rest)
  }
  async function save(p: Profile, action: 'save' | 'connect' | 'delete') {
    if (!loaded) throw new Error('未能加载会话配置，请检查桌面应用和配置文件')
    const next =
      action === 'delete'
        ? profiles.filter((item) => item.id !== p.id)
        : profiles.some((item) => item.id === p.id)
          ? profiles.map((item) => (item.id === p.id ? p : item))
          : [...profiles, p]
    await invoke('save', { profiles: next })
    setProfiles(next)
    close()
    if (action === 'connect') start(p)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (dialog || !(mac ? e.metaKey : e.ctrlKey && e.shiftKey) || e.altKey) return
      switch (e.key.toLowerCase()) {
        case 'n':
          edit(blank())
          break
        case 't':
          start(null)
          break
        case 'k':
          home()
          break
        case 'b':
          setSide((v) => !v)
          break
        case 'f':
          if (active) {
            setFind(true)
            setLarge(false)
          }
          break
        case 'e':
          files()
          break
        case 'w':
          if (active) action(active, 'close')
          break
        case ',':
        case '<':
          setDialog('settings')
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  const fullFiles = showFiles && (large || !active)
  const ready = tabs.filter((t) => t.status === 'ready' && t.profile).length
  return (
    <>
      <header>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          MaxShell
        </div>
        <button className="icon" title="切换侧栏" onClick={() => setSide((v) => !v)}>
          <PanelLeft />
        </button>
        <i className="divider" />
        <button onClick={() => edit(blank())} title={'新建会话 ' + mod + 'N'}>
          <CirclePlus />
          新建会话
        </button>
        <button onClick={home} title={'快速连接 ' + mod + 'K'}>
          <Zap />
          快速连接
        </button>
        <button className={showFiles ? 'highlight' : ''} onClick={files} title={'文件传输 ' + mod + 'E'}>
          <FolderSync />
          文件传输{transferId && <LoaderCircle className="spin" />}
        </button>
        <span className="grow" />
        {active && (
          <>
            <button
              className="icon"
              title="查找终端内容"
              onClick={() => {
                setLarge(false)
                setFind(!find)
              }}
            >
              <Search />
            </button>
            <button className="icon" title="重新连接" onClick={() => action(active, 'restart')}>
              <RefreshCw />
            </button>
            <button
              disabled={active.status === 'closed'}
              className="icon"
              title="断开连接"
              onClick={() => action(active, 'disconnect')}
            >
              <Power />
            </button>
            <i className="divider" />
          </>
        )}
        <button className="icon" title="键盘快捷键" onClick={() => setDialog('keys')}>
          <Keyboard />
        </button>
        <button className="icon" title="终端设置" onClick={() => setDialog('settings')}>
          <Settings2 />
        </button>
      </header>
      <main>
        {side && <Sidebar profiles={profiles} tabs={tabs} active={active} edit={edit} start={start} />}
        <div className="workspace">
          <nav>
            <div
              className="tab-scroll"
              onWheel={(e) => {
                e.currentTarget.scrollLeft += e.deltaY
              }}
            >
              <div className={'tab' + (!active ? ' active' : '')} ref={!active ? tabTitle : null}>
                <button onClick={home}>
                  <House />
                  起始页
                </button>
              </div>
              {tabs.map((t) => (
                <div
                  key={t.id}
                  className={'tab' + (activeId === t.id ? ' active' : '')}
                  ref={activeId === t.id ? tabTitle : null}
                >
                  <button onClick={() => select(t.id)} title={t.profile ? address(t.profile) : label(t)}>
                    <i className={'dot ' + t.status} />
                    <span>{label(t)}</span>
                  </button>
                  <button title={'关闭 ' + label(t)} onClick={() => action(t, 'close')}>
                    <X />
                  </button>
                </div>
              ))}
            </div>
            <button title="新开本地终端" onClick={() => start(null)}>
              <Plus />
            </button>
          </nav>
          {!active && !showFiles && (
            <div className="landing">
              <div className="welcome">
                <img className="art" alt="" src="/terminal.svg" />
                <h1>快速连接</h1>
                <p>输入 SSH 地址，或从左侧选择已保存的会话</p>
                <form
                  className="quick"
                  onSubmit={(e) => {
                    e.preventDefault()
                    try {
                      start(quickProfile(target, Number(port)))
                    } catch (err) {
                      report(err)
                      quick.current?.focus()
                    }
                  }}
                >
                  <label className="address">
                    <Terminal />
                    <input
                      ref={quick}
                      aria-label="SSH 地址"
                      placeholder="用户名@主机地址"
                      spellCheck={false}
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    />
                  </label>
                  <label className="port">
                    端口
                    <input
                      type="number"
                      aria-label="端口"
                      required
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </label>
                  <button className="primary">
                    连接
                    <ArrowRight />
                  </button>
                </form>
                <div className="suggest">
                  <button onClick={() => edit(blank())}>
                    <CirclePlus />
                    新建会话<kbd>{mod}N</kbd>
                  </button>
                  <i className="divider" />
                  <button onClick={() => start(null)}>
                    <SquareTerminal />
                    本地终端<kbd>{mod}T</kbd>
                  </button>
                </div>
              </div>
            </div>
          )}
          {tabs.map((t) => (
            <TerminalView
              key={t.id}
              tab={t}
              active={t.id === activeId && !fullFiles}
              prefs={prefs}
              find={find && t.id === activeId}
              hideFind={() => setFind(false)}
              onStatus={(s) => status(t.id, s)}
              reconnect={() => action(t, 'restart')}
              report={report}
            />
          ))}
          {mounted && (
            <div className={'dock' + (fullFiles ? ' full' : '')} hidden={!showFiles}>
              <Files
                tab={active}
                visible={showFiles}
                close={files}
                large={fullFiles}
                expand={() => (active ? setLarge(!large) : files())}
                report={report}
                transferring={!!transferId}
                onTransfer={setTransferId}
              />
            </div>
          )}
        </div>
      </main>
      <footer>
        <i className={'dot ' + (active?.status || 'ready')} />
        {active ? statusText[active.status] : '就绪'}
        <i className="divider" />
        {active ? (
          <span className="endpoint">
            {active.profile ? (
              <>
                <LockKeyhole />
                {address(active.profile)}
              </>
            ) : (
              <>
                <Monitor />
                本地终端
              </>
            )}
          </span>
        ) : (
          <>
            <Cable />
            {ready} 个 SSH 连接
          </>
        )}
        <span className="grow" />
        {active && (
          <>
            <Terminal />
            xterm-256color
            <i className="divider" />
          </>
        )}
        UTF-8
        <i className="divider" />
        <Command />
        MaxShell 0.1.0
      </footer>
      {dialog && typeof dialog === 'object' && 'edit' in dialog && (
        <Editor initial={dialog.edit} profiles={profiles} close={close} save={save} />
      )}
      {dialog === 'settings' && (
        <Settings
          prefs={prefs}
          close={close}
          set={(p) => {
            setPrefs(p)
            localStorage.setItem('terminal', JSON.stringify(p))
          }}
        />
      )}
      {dialog === 'keys' && <Shortcuts close={close} />}
      {dialog && typeof dialog === 'object' && 'tab' in dialog && (
        <Modal title="结束当前连接" close={close}>
          <div className="dialog-content">
            确定要{{ restart: '重新连接', disconnect: '断开', close: '关闭' }[dialog.action]}「
            {label(dialog.tab)}」吗？当前终端中的任务可能会中断。
          </div>
          <div className="actions">
            <button onClick={close}>取消</button>
            <button className="danger" onClick={() => action(dialog.tab, dialog.action, true)}>
              确定
            </button>
          </div>
        </Modal>
      )}
      {error && (
        <div className="toast" role="alert">
          <CircleAlert />
          {error}
          <button title="关闭提示" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
