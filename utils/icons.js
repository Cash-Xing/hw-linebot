// 卡片標頭的插畫小圖示（public/icons/，由 scripts/build-richmenu-image.js 從 Canva 插畫產生）
// LINE 要從公開的 HTTPS 網址讀取圖片，這裡用 GitHub 倉庫裡的檔案（倉庫是公開的，push 後才讀得到）
// 換了圖示要把 ICON_VERSION 加 1，LINE 才會重新抓，不會一直用舊的快取
const ICON_BASE =
  process.env.ICON_BASE_URL ??
  'https://raw.githubusercontent.com/Cash-Xing/hw-linebot/main/public/icons'
const ICON_VERSION = 1

// name 是 parking 或 bus
export const iconUrl = (name) => `${ICON_BASE}/${name}.png?v=${ICON_VERSION}`
