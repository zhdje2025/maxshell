import { useEffect, useRef, useState, type ReactNode } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react'
import { defaults, mod, type Preferences, type Profile } from './model'

export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input')?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

interface EditorProps {
  initial: Profile
  profiles: Profile[]
  close: () => void
  save: (p: Profile, action: 'save' | 'connect' | 'delete') => Promise<void>
}
export function Editor({ initial, profiles, close, save }: EditorProps) {
  const [draft, setDraft] = useState(initial)
  const edit = profiles.some((p) => p.id === initial.id)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  function field(key: keyof Profile) {
    return {
      value: draft[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
        setDraft({ ...draft, [key]: e.target.value }),
    }
  }
  async function pick() {
    try {
      const identity = await open({ title: '选择 SSH 私钥文件', directory: false, multiple: false })
      if (identity) setDraft({ ...draft, identity })
    } catch (e) {
      setError(String(e))
    }
  }
  async function submit(action: 'save' | 'connect' | 'delete') {
    if (busy) return
    setBusy(true)
    const host = draft.host.trim()
    try {
      await save(
        {
          ...draft,
          port: Number(draft.port),
          host,
          user: draft.user.trim(),
          name: draft.name.trim() || host,
          group: draft.group.trim(),
          identity: draft.identity.trim(),
        },
        action,
      )
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }
  return (
    <Modal title={deleting ? '删除会话' : edit ? '编辑会话' : '新建会话'} close={close}>
      {deleting ? (
        <>
          <div className="dialog-content">
            确认删除「{initial.name}」？已打开的连接将保留。{error && <p className="error">{error}</p>}
          </div>
          <div className="actions">
            <button onClick={() => setDeleting(false)}>返回</button>
            <button disabled={busy} className="danger" onClick={() => submit('delete')}>
              确认删除
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit(
              (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'connect'
                ? 'connect'
                : 'save',
            )
          }}
        >
          <div className="dialog-content">
            <div className="fields">
              <label>
                会话名称
                <input {...field('name')} placeholder="默认为主机地址" maxLength={80} />
              </label>
              <label>
                分组
                <input {...field('group')} list="groups" placeholder="我的会话" maxLength={50} />
              </label>
              <datalist id="groups">
                {[...new Set(profiles.map((p) => p.group))].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </datalist>
            </div>
            <div className="fields host">
              <label>
                主机地址
                <input {...field('host')} required placeholder="主机名或 IP 地址" spellCheck={false} />
              </label>
              <label>
                端口
                <input {...field('port')} type="number" min={1} max={65535} required />
              </label>
            </div>
            <label>
              用户名
              <input
                {...field('user')}
                required
                autoComplete="off"
                placeholder="SSH 登录用户名"
                spellCheck={false}
              />
            </label>
            <label>
              私钥文件（可选）
              <span className="key-input">
                <KeyRound />
                <input
                  {...field('identity')}
                  placeholder="默认使用 SSH Agent、系统密钥或密码"
                  spellCheck={false}
                />
                <button type="button" onClick={pick} title="选择私钥">
                  <FolderOpen />
                </button>
              </span>
            </label>
            <small className="note">
              <ShieldCheck />
              密码和私钥口令在终端中输入，MaxShell 不会保存它们。
            </small>
            {error && <p className="error">{error}</p>}
          </div>
          <div className="actions">
            {edit && (
              <button type="button" className="delete" onClick={() => setDeleting(true)}>
                <Trash2 />
                删除
              </button>
            )}
            <span className="grow" />
            <button type="button" onClick={close}>
              取消
            </button>
            <button disabled={busy} value="save">
              保存
            </button>
            <button disabled={busy} value="connect" className="primary">
              保存并连接
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}

export function Settings({
  prefs,
  set,
  close,
}: {
  prefs: Preferences
  set: (p: Preferences) => void
  close: () => void
}) {
  return (
    <Modal title="终端设置" close={close}>
      <div className="dialog-content settings">
        <label>
          字体大小
          <input
            type="range"
            min={11}
            max={24}
            value={prefs.fontSize}
            onChange={(e) => set({ ...prefs, fontSize: Number(e.target.value) })}
          />
          {prefs.fontSize} px
        </label>
        <label>
          回滚行数
          <select
            value={prefs.scrollback}
            onChange={(e) => set({ ...prefs, scrollback: Number(e.target.value) })}
          >
            {[1000, 5000, 10000, 20000].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          光标闪烁
          <input
            type="checkbox"
            checked={prefs.cursorBlink}
            onChange={(e) => set({ ...prefs, cursorBlink: e.target.checked })}
          />
        </label>
      </div>
      <div className="actions">
        <button onClick={() => set(defaults)}>恢复默认</button>
        <button className="primary" onClick={close}>
          完成
        </button>
      </div>
    </Modal>
  )
}

export function Shortcuts({ close }: { close: () => void }) {
  return (
    <Modal title="键盘快捷键" close={close}>
      <div className="dialog-content settings">
        {Object.entries({
          N: '新建会话',
          K: '快速连接',
          T: '本地终端',
          E: '文件传输',
          F: '查找终端内容',
          B: '切换侧栏',
          W: '关闭当前标签页',
          ',': '终端设置',
        }).map(([key, label]) => (
          <div className="key-row" key={key}>
            {label}
            <kbd>
              {mod}
              {key}
            </kbd>
          </div>
        ))}
      </div>
    </Modal>
  )
}
