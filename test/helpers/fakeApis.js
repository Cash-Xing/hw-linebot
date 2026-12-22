// 查詢流程測試用的工具：假的資料來源、假的 LINE 事件，以及雙北開放資料格式的假資料
// 不會連到真的網站：所有資料都經過 axios 抓（utils/http.js 與 utils/tdx.js），測試時把 axios.get 換掉
import { mock } from 'node:test'
import { gzipSync } from 'node:zlib'
import axios from 'axios'
import proj4 from 'proj4'

// 測試一律當作沒有 TDX 金鑰：只用雙北的開放資料，不會呼叫 TDX
delete process.env.TDX_CLIENT_ID
delete process.env.TDX_CLIENT_SECRET

// 攔截 axios.get：網址包含 handlers 的某個 key 時，用對應的函式產生回應（options 是 axios 的選項）
// 函式丟出錯誤就是抓取失敗；沒有準備的網址也當作失敗。回傳抓過的網址，可以檢查抓了哪些資料
// 要在 import 查詢流程（commands/*.js）之前呼叫：那些檔案一載入就會開始預先抓資料
export const fakeApis = (handlers) => {
  const requests = []
  mock.method(axios, 'get', async (url, options = {}) => {
    requests.push(url)
    const key = Object.keys(handlers).find((part) => url.includes(part))
    if (!key) throw new Error(`測試沒有準備這個網址的資料：${url}`)
    return { data: await handlers[key](options) }
  })
  mock.method(axios, 'post', async (url) => {
    throw new Error(`測試不應該連到 ${url}`)
  })
  return requests
}

// 連不上的錯誤（沒有 response，和真的連線逾時一樣）
export const offline = () => {
  throw new Error('連線逾時（測試）')
}

// 新北市的 API 是分頁的：第 0 頁回傳資料，之後回傳空陣列
export const ntpcPages = (rows) => (options) => (options.params?.page === 0 ? rows : [])

// 臺北市停車場的 XML
const escapeXml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
export const taipeiXml = (parks) => {
  const body = parks
    .map((park) => {
      const fields = Object.entries(park).map(([key, value]) => {
        return `<${key}>${escapeXml(value)}</${key}>`
      })
      return `<PARK>${fields.join('')}</PARK>`
    })
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?><DATA>${body}</DATA>`
}

// 臺北市公車的資料：gzip 壓縮的 JSON，資料放在 BusInfo
export const taipeiGzip = (rows) => gzipSync(Buffer.from(JSON.stringify({ BusInfo: rows })))

// 停車場的座標是 TWD97 平面座標（和 commands/parking.js 同樣的定義）
proj4.defs(
  'EPSG:3826',
  '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
)
export const toTwd97 = ({ lat, lng }) => {
  const [x, y] = proj4('EPSG:4326', 'EPSG:3826', [lng, lat])
  return { TW97X: x.toFixed(3), TW97Y: y.toFixed(3) }
}

// 從查詢位置往北（north）、往東（east）移動幾公尺的座標
export const CENTER = { latitude: 25.0478, longitude: 121.517 }
export const offset = (north, east = 0) => {
  const lat = CENTER.latitude + north / 111320
  const lng = CENTER.longitude + east / (111320 * Math.cos((CENTER.latitude * Math.PI) / 180))
  return { lat, lng }
}

// 假的 LINE 事件：記下回覆的訊息
export const fakeEvent = () => {
  const replies = []
  return {
    replies,
    source: { type: 'user', userId: 'U-test' },
    reply: async (message) => {
      replies.push(message)
      return {}
    },
  }
}

// 一則回覆裡的所有文字（包含 Flex 卡片裡的文字、altText、快速回覆按鈕），方便檢查有沒有出現某段字
export const allText = (node) => {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(allText).join('\n')
  if (!node || typeof node !== 'object') return ''
  return Object.entries(node)
    .map(([key, value]) => {
      if (['text', 'altText', 'label', 'displayText'].includes(key) && typeof value === 'string') {
        return value
      }
      return typeof value === 'object' ? allText(value) : ''
    })
    .filter(Boolean)
    .join('\n')
}

// 回覆裡的卡片（輪播的每一張）；回覆可能是 [說明文字, 卡片]
export const cardsOf = (reply) => {
  const flex = [].concat(reply).find((message) => message?.type === 'flex')
  if (!flex) return []
  return flex.contents.type === 'carousel' ? flex.contents.contents : [flex.contents]
}

// 回覆下方快速回覆按鈕的文字
export const buttonsOf = (reply) => {
  const message = [].concat(reply).findLast((value) => value?.quickReply)
  return message ? message.quickReply.items.map((item) => item.action.label) : []
}

// 每張卡片是 names 裡的哪一個（卡片的文字裡出現的名稱），回傳依卡片順序的名稱
export const cardNames = (reply, names) => {
  return cardsOf(reply).map((card) => {
    const text = allText(card)
    return names.find((name) => text.includes(name)) ?? null
  })
}
