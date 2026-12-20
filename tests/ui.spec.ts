import { test, expect } from '@playwright/test'

// Exercise the actual UI, including xterm and the Tauri Channel protocol.
// Real PTY, SSH and file I/O are covered separately by Rust tests.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let serial = 0
    const callbacks = new Map<number, (event: unknown) => void>()
    const terminals = new Map<string, number>()
    const emit = (channel: number, index: number, message: unknown) =>
      callbacks.get(channel)!({ message, index })
    const file = { name: '示例.txt', size: 1024, file: true, dir: false, modified: null }
    let uploaded = false
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        transformCallback(fn: (event: unknown) => void) {
          callbacks.set(++serial, fn)
          return serial
        },
        unregisterCallback(id: number) {
          callbacks.delete(id)
        },
        async invoke(cmd: string, a: any) {
          switch (cmd) {
            case 'profiles':
              return JSON.parse(localStorage.getItem('testProfiles') || '[]')
            case 'save':
              localStorage.setItem('testProfiles', JSON.stringify(a.profiles))
              return
            case 'connect':
              terminals.set(a.id, a.events.id)
              emit(a.events.id, 0, { type: 'ready' })
              emit(a.events.id, 1, {
                type: 'data',
                bytes: [...new TextEncoder().encode('test session $ ')],
              })
              return
            case 'input':
            case 'resize':
              return
            case 'disconnect':
              emit(terminals.get(a.id)!, 2, { type: 'exit', code: 0 })
              return
            case 'list':
              return {
                path: a.path || (a.id ? '/srv' : '/home'),
                entries: a.id && !uploaded ? [] : [file],
              }
            case 'transfer':
              if (!a.upload || a.name !== file.name || a.local !== '/home' || a.remote !== '/srv')
                throw Error('wrong transfer')
              uploaded = true
              emit(a.progress.id, 0, [1024, 1024])
              return
            default:
              throw Error('unexpected ' + cmd)
          }
        },
      },
    })
  })
  await page.goto('/')
})

test('create, persist, filter, edit and delete profiles', async ({ page }) => {
  await page.getByTitle('添加会话').click()
  await page.getByLabel('会话名称').fill('测试主机')
  await page.getByLabel('分组').fill('开发环境')
  await page.getByLabel('主机地址', { exact: true }).fill('test.example')
  await page.getByLabel('用户名', { exact: true }).fill('dev')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const server = page.getByTitle('连接 dev@test.example:22')
  await expect(server).toBeVisible()
  await page.reload()
  await expect(server).toBeVisible()
  await page.getByPlaceholder('搜索会话').fill('none')
  await expect(server).toHaveCount(0)
  await page.getByTitle('清除搜索').click()
  await server.hover()
  await page.getByTitle('编辑 测试主机').click()
  await page.getByLabel('会话名称').fill('本地测试')
  await page.getByRole('button', { name: '保存并连接' }).click()
  await expect(page.locator('footer')).toContainText('已连接')
  await server.hover()
  await page.getByTitle('编辑 本地测试').click()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(server).toHaveCount(0)
  await expect(page.locator('.tab.active')).toContainText('本地测试')
})

test('quick connect, file selection, transfer, disconnect and reconnect', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 620 })
  await page.getByLabel('SSH 地址').fill('bad')
  await page.getByRole('button', { name: '连接', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('SSH 地址').fill('test@[::1]:2222')
  await page.getByLabel('SSH 地址').press('Enter')
  await expect(page.locator('footer')).toContainText('test@[::1]:2222')
  await expect(page.locator('.xterm-rows')).toContainText('test session')
  await page.locator('header').getByText('文件传输').click()
  await page.getByText('示例.txt').click()
  const destination = page.getByLabel('::1路径')
  await destination.fill('/unconfirmed')
  await expect(page.getByRole('button', { name: '上传' })).toBeDisabled()
  await destination.press('Escape')
  await page.getByRole('button', { name: '上传' }).click()
  await expect(page.locator('.transfer-status')).toContainText('已完成')
  await expect(page.locator('.directory').last()).toContainText('示例.txt')
  await page.getByTitle('断开连接').click()
  await page.getByRole('button', { name: '确定' }).click()
  await expect(page.locator('footer')).toContainText('已断开')
  await page.locator('.exit button').click()
  await expect(page.locator('footer')).toContainText('已连接')
  await page.getByTitle('新开本地终端').click()
  await expect(page.locator('.tab')).toHaveCount(3)
  await page.getByTitle('关闭 本地终端').click()
  await page.getByRole('button', { name: '确定' }).click()
  await expect(page.locator('.tab')).toHaveCount(2)
})
