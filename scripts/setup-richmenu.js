// 建立 LINE 圖文選單（Rich Menu）並設為所有使用者的預設選單
// 用法：
//   node scripts/setup-richmenu.js --dry-run   只印出要送出的設定，不呼叫 LINE API
//   node scripts/setup-richmenu.js             建立選單、上傳圖片，並設為預設（會影響所有使用者）
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import axios from 'axios'

const IMAGE_PATH = fileURLToPath(new URL('../richmenu/richmenu.png', import.meta.url))
const API = 'https://api.line.me/v2/bot'
const DATA_API = 'https://api-data.line.me/v2/bot'

// 圖片是 2500 x 1200（LINE 的中型選單），三格；位置與順序要和 scripts/build-richmenu-image.js 一致
const body = {
  size: { width: 2500, height: 1200 },
  selected: true,
  name: '主功能選單',
  chatBarText: '功能選單',
  areas: [
    {
      bounds: { x: 0, y: 0, width: 833, height: 1200 },
      action: { type: 'message', label: '查詢附近汽車停車場', text: '查詢附近汽車停車場' },
    },
    {
      bounds: { x: 833, y: 0, width: 834, height: 1200 },
      action: { type: 'message', label: '查詢附近公車', text: '查詢附近公車' },
    },
    {
      bounds: { x: 1667, y: 0, width: 833, height: 1200 },
      action: { type: 'message', label: '查詢天氣', text: '查詢天氣' },
    },
  ],
}

if (process.argv.includes('--dry-run')) {
  console.log(JSON.stringify(body, null, 2))
  console.log(`圖片：${IMAGE_PATH}`)
  process.exit(0)
}

const token = process.env.CHANNEL_ACCESS_TOKEN
if (!token) {
  console.error('CHANNEL_ACCESS_TOKEN 未設定，請先確認 .env')
  process.exit(1)
}
const auth = { Authorization: `Bearer ${token}` }

try {
  const { data } = await axios.post(`${API}/richmenu`, body, { headers: auth })
  const richMenuId = data.richMenuId

  await axios.post(`${DATA_API}/richmenu/${richMenuId}/content`, readFileSync(IMAGE_PATH), {
    headers: { ...auth, 'Content-Type': 'image/png' },
  })
  await axios.post(`${API}/user/all/richmenu/${richMenuId}`, null, { headers: auth })

  console.log(`選單已建立並設為預設：${richMenuId}`)
} catch (error) {
  // 不直接印出 error 物件，避免 request header 裡的權杖被寫進輸出
  console.error(
    '建立圖文選單失敗',
    error.response?.status ?? error.message,
    error.response?.data ?? '',
  )
  process.exit(1)
}
