import { useEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  File,
  Folder,
  FolderPlus,
  FolderSync,
  House,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Server,
  Unplug,
  X,
} from 'lucide-react'
import type { Tab } from './model'

interface Entry {
  name: string
  dir: boolean
  file: boolean
  size: number
  modified: number | null
}
interface Listing {
  path: string
  entries: Entry[]
}
type Side = string | null | undefined // SSH tab, local disk, or offline

function usePane(id: Side) {
  const [page, setPage] = useState<Listing>({ path: '', entries: [] })
  const [draft, setDraft] = useState('')
  const [picked, pick] = useState<Entry>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  async function load(path: string) {
    if (id === undefined) return
    const request = ++seq.current
    setBusy(true)
    setError('')
    pick(undefined)
    try {
      const next = await invoke<Listing>('list', { id, path })
      if (seq.current === request) {
        setPage(next)
        setDraft(next.path)
      }
    } catch (e) {
      if (seq.current === request) setError(String(e))
    } finally {
      if (seq.current === request) setBusy(false)
    }
  }
  useEffect(() => {
    setDraft('')
    setPage({ path: '', entries: [] })
    setError('')
    setBusy(false)
    pick(undefined)
    void load('')
    return () => {
      seq.current++
    }
  }, [id])
  return {
    id,
    page,
    picked,
    pick,
    busy,
    error,
    load,
    draft,
    setDraft,
    valid: !busy && !error && draft === page.path,
  }
}
type Pane = ReturnType<typeof usePane>
function bytes(n: number) {
  if (n < 1024) return n + ' B'
  const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(1) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
function Directory({
  pane,
  title,
  hidden,
  offline,
  report,
}: {
  pane: Pane
  title: string
  hidden: boolean
  offline: string
  report: (e: unknown) => void
}) {
  const {
    id,
    page: { path, entries },
    load,
    busy,
    error,
    pick,
    picked,
  } = pane
  const { draft, setDraft } = pane
  const [create, setCreate] = useState(false)
  const [name, setName] = useState('')
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setCreate(false)
    list.current?.scrollTo(0, 0)
  }, [path, id])
  async function makeDirectory() {
    if (!pane.valid) return report('请先确认当前目录')
    if (!name || name.includes('/') || name === '.' || name === '..') return report('请输入有效的目录名')
    try {
      await invoke('mkdir', { id, path, name })
      setCreate(false)
      await load(path)
    } catch (e) {
      report(e)
    }
  }
  const shown = entries.filter((e) => hidden || !e.name.startsWith('.'))
  return (
    <section className="directory">
      <div className="dir-title">
        {id === null ? <Monitor /> : <Server />}
        <strong>{title}</strong>
        {id != null && <small>SFTP</small>}
        <span className="grow" />
        <button
          disabled={!path || !pane.valid}
          title="新建文件夹"
          onClick={() => {
            setName('')
            setCreate(true)
          }}
        >
          <FolderPlus />
        </button>
        <button disabled={id === undefined || busy} title="刷新" onClick={() => load(path)}>
          <RefreshCw />
        </button>
      </div>
      {id === undefined ? (
        <div className="empty-pane">
          <Unplug />
          {offline}
        </div>
      ) : (
        <>
          <form
            className="path"
            onSubmit={(e) => {
              e.preventDefault()
              void load(draft)
            }}
          >
            <button type="button" title="主目录" onClick={() => load('')}>
              <House />
            </button>
            <button
              type="button"
              title="上级目录"
              disabled={!path || path === '/'}
              onClick={() => load(path.slice(0, path.lastIndexOf('/')) || '/')}
            >
              <ArrowUp />
            </button>
            <input
              aria-label={title + '路径'}
              placeholder="输入路径并回车"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setDraft(path)
              }}
            />
          </form>
          {create && (
            <form
              className="path"
              onSubmit={(e) => {
                e.preventDefault()
                void makeDirectory()
              }}
            >
              <input
                autoFocus
                placeholder="新建文件夹名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setCreate(false)
                }}
              />
              <button title="创建">
                <Check />
              </button>
              <button type="button" title="取消" onClick={() => setCreate(false)}>
                <X />
              </button>
            </form>
          )}
          {error && <div className="file-error">{error}</div>}
          <div className="item labels">
            <span>名称</span>
            <span>大小</span>
            <span>修改时间</span>
          </div>
          <div className="entries" ref={list}>
            {busy ? (
              <div className="empty-pane">正在读取…</div>
            ) : shown.length === 0 ? (
              <div className="empty-pane">{error ? '请检查路径或权限' : '此目录为空'}</div>
            ) : (
              shown.map((e) => {
                const enter = () => {
                  if (e.dir) void load(path.replace(/\/$/, '') + '/' + e.name)
                }
                return (
                  <button
                    key={e.name}
                    className={'item ' + (picked === e ? 'selected' : '')}
                    title={e.name}
                    disabled={!e.dir && !e.file}
                    onClick={() => pick(e)}
                    onDoubleClick={enter}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') enter()
                    }}
                  >
                    <span>
                      {e.dir ? <Folder className="folder" /> : <File />}
                      <bdi>{e.name}</bdi>
                    </span>
                    <span>{e.file ? bytes(e.size) : '—'}</span>
                    <span>
                      {e.modified ? new Date(e.modified * 1000).toLocaleDateString('zh-CN') : '—'}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </>
      )}
    </section>
  )
}

interface Props {
  tab?: Tab
  visible: boolean
  close: () => void
  large: boolean
  expand: () => void
  report: (e: unknown) => void
  transferring: boolean
  onTransfer: (id: string) => void
}
export function Files({ tab, visible, close, large, expand, report, transferring, onTransfer }: Props) {
  const local = usePane(null)
  const remote = usePane(visible && tab?.profile && tab.status === 'ready' ? tab.id : undefined)
  const [hidden, setHidden] = useState(false)
  const [status, setStatus] = useState('')
  const [percent, setPercent] = useState(0)
  const current = useRef({ local, remote })
  current.current = { local, remote }
  const available = !!(
    local.page.path &&
    remote.id &&
    remote.page.path &&
    local.valid &&
    remote.valid &&
    !transferring
  )
  async function transfer(upload: boolean) {
    const item = (upload ? local : remote).picked
    if (!available || !item?.file || !remote.id) return
    const label = (upload ? '上传' : '下载') + ' ' + item.name
    const progress = new Channel<[number, number]>()
    progress.onmessage = ([sent, total]) => {
      setPercent(total ? Math.floor((sent / total) * 100) : 0)
    }
    onTransfer(remote.id)
    setStatus(label)
    setPercent(0)
    try {
      await invoke('transfer', {
        id: remote.id,
        upload,
        name: item.name,
        local: local.page.path,
        remote: remote.page.path,
        progress,
      })
      setStatus('已完成 · ' + label + ' · ' + bytes(item.size))
      const dest = upload ? current.current.remote : current.current.local
      const old = upload ? remote : local
      if (dest.id === old.id && dest.page.path === old.page.path && !dest.busy)
        await dest.load(dest.page.path)
    } catch (e) {
      setStatus('失败 · ' + label)
      report(e)
    } finally {
      onTransfer('')
    }
  }
  return (
    <div className={'files' + (large ? ' large' : '')}>
      <div className="file-head">
        <FolderSync />
        文件传输
        <span className="grow" />
        <button
          title={hidden ? '隐藏点文件' : '显示点文件'}
          onClick={() => {
            setHidden(!hidden)
            local.pick(undefined)
            remote.pick(undefined)
          }}
        >
          {hidden ? <Eye /> : <EyeOff />}隐藏文件
        </button>
        {tab && (
          <button title={large ? '还原' : '最大化'} onClick={expand}>
            {large ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
        <button title="关闭文件窗口" onClick={close}>
          <X />
        </button>
      </div>
      <div className="panes">
        <Directory pane={local} title="本地" hidden={hidden} offline="" report={report} />
        <div className="transfer-buttons">
          <button disabled={!available || !local.picked?.file} onClick={() => transfer(true)}>
            <ArrowRight />
            上传
          </button>
          <button disabled={!available || !remote.picked?.file} onClick={() => transfer(false)}>
            <ArrowLeft />
            下载
          </button>
        </div>
        <Directory
          key={remote.id}
          pane={remote}
          title={tab?.profile?.name || '远程'}
          hidden={hidden}
          report={report}
          offline={
            tab?.profile && tab.status === 'pending'
              ? '请先在终端完成认证'
              : '连接 SSH 会话后即可浏览远程文件'
          }
        />
      </div>
      <div className="transfer-status">
        <span>{status || '双击打开文件夹，选中文件后上传或下载 · 不覆盖同名文件'}</span>
        {transferring && (
          <>
            <progress value={percent} max={100} />
            {percent}%
          </>
        )}
      </div>
    </div>
  )
}
