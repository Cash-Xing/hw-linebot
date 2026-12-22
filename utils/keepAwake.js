// 不讓 Render 免費方案休眠：
// Render 的免費服務 15 分鐘沒有連進來的請求就會休眠，下次有請求時要約 1 分鐘才醒來，
// 休眠後第一次查詢可能超過 LINE 的回覆期限。伺服器每 10 分鐘連一次自己的公開網址，算是有人連進來，就不會休眠
// 注意：Render 每個帳號每月有 750 小時的免費時數，這個服務整個月不休眠約用 744 小時；
// 帳號裡還有其他免費服務時可能不夠，時數用完所有免費服務都會被暫停到下個月。不需要時設定 KEEP_AWAKE=false 關閉

import { sourceStatus } from './sourceStatus.js'
import { tdxStatus } from './tdx.js'

export const HEALTH_PATH = '/health'
export const KEEP_AWAKE_MS = 10 * 60 * 1000
const PING_TIMEOUT_MS = 30 * 1000

// 要連的網址；不在 Render 上（本機開發）或設定 KEEP_AWAKE=false 時回傳 null
// RENDER_EXTERNAL_URL 是 Render 自動設定的服務網址，例如 https://myapp.onrender.com
export const keepAwakeUrl = (env = process.env) => {
  const base = env.RENDER_EXTERNAL_URL?.trim().replace(/\/+$/, '')
  if (!base || env.KEEP_AWAKE?.trim().toLowerCase() === 'false') return null
  return `${base}${HEALTH_PATH}`
}

// GET /health 的回應：commit 是 Render 部署的版本（RENDER_GIT_COMMIT），uptime 是這次啟動後過了幾秒
// 用瀏覽器打開就能確認部署的是哪個版本、伺服器有沒有中途休眠重啟（uptime 會歸零）
// sources 是各資料來源最近抓不抓得到（utils/sourceStatus.js）；tdx 是 TDX 今天的用量
// 只顯示記憶體裡已經有的紀錄，不會為了這個網頁去抓資料
export const healthStatus = (env = process.env) => ({
  ok: true,
  commit: env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
  uptime: Math.round(process.uptime()),
  sources: sourceStatus(),
  tdx: tdxStatus(),
})

// webhook 的伺服器（utils/webhook.js）只處理 POST /（LINE 的 webhook），其他網址都回 404
// 這裡在它前面加上 GET /health，其他請求照樣交給原本的處理
export const addHealthCheck = (server, env = process.env) => {
  const handlers = server.listeners('request')
  server.removeAllListeners('request')
  server.on('request', (req, res) => {
    const path = req.url?.split('?')[0]
    if ((req.method === 'GET' || req.method === 'HEAD') && path === HEALTH_PATH) {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(healthStatus(env)))
      return
    }
    handlers.forEach((handler) => handler.call(server, req, res))
  })
  return server
}

// 每隔 intervalMs 連一次 url；連不到只記錄，不影響機器人
export const keepAwake = (url, { intervalMs = KEEP_AWAKE_MS, fetchImpl = fetch } = {}) => {
  if (!url) return null
  const ping = async () => {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(PING_TIMEOUT_MS) })
      if (!response.ok) console.warn(`保持清醒的連線回應 ${response.status}`)
    } catch (error) {
      console.warn('保持清醒的連線失敗', error.message)
    }
  }
  const timer = setInterval(ping, intervalMs)
  // 計時不會讓程式一直執行（伺服器本身會讓程式持續執行）
  timer.unref?.()
  console.log(`保持清醒：每 ${Math.round(intervalMs / 60000)} 分鐘連一次 ${url}`)
  return timer
}
