// 產生圖文選單圖片 richmenu/richmenu.png（2500 x 1200，左右各一格），
// 以及卡片標頭用的小圖示 public/icons/parking.png、bus.png、weather.png（192 x 192）
// 插畫是用 Canva 產生的（richmenu/art/；天氣的圖示是自己畫的 weather.svg，圖文選單沒有用到），文字使用 Windows 內建的微軟正黑體
// 用法：node scripts/build-richmenu-image.js
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { GRADIENT_CENTER, THEMES } from '../templates/theme.js'

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))

const WIDTH = 2500
// LINE 的中型選單高度；改高度時 scripts/setup-richmenu.js 也要一起改
const HEIGHT = 1200
const CELL = WIDTH / 2

// 文字要和 scripts/setup-richmenu.js 的按鈕一致；漸層直接用卡片標頭的（templates/theme.js）
const cells = [
  {
    art: 'parking',
    label: '查詢附近汽車停車場',
    subtitle: '即時空位・收費・營業時間',
    gradient: THEMES.parking.gradient,
  },
  {
    art: 'bus',
    label: '查詢附近公車',
    subtitle: '到站時間・路線動態',
    gradient: THEMES.bus.gradient,
  },
]

// 插畫原圖是 1024 x 1024，圖案大約在中間 880 x 880 的範圍
// 圖文選單的卡片留多一點邊（MENU_CROP），小圖示裁緊一點讓圖案大一些（ICON_CROP）
const ART_SIZE = 1024
const MENU_CROP = { x: 22, y: 7, size: 980 }
const ICON_CROP = { x: 72, y: 57, size: 880 }
const artData = (name) => {
  const png = readFileSync(path(`../richmenu/art/${name}.png`))
  return `data:image/png;base64,${png.toString('base64')}`
}

// 把插畫裁成正方形，畫在 (x, y)、邊長 size 的位置
const artImage = (name, x, y, size, crop) => {
  const scale = size / crop.size
  return `<image href="${artData(name)}" width="${ART_SIZE * scale}" height="${ART_SIZE * scale}"
    x="${x - crop.x * scale}" y="${y - crop.y * scale}" />`
}

const CARD = 620
const CARD_Y = 125
const CARD_RADIUS = 110
const LABEL_Y = 912
const LABEL_SIZE = 104
const SUBTITLE_Y = 1042
const SUBTITLE_SIZE = 56

const cellSvg = ({ art, label, subtitle, gradient }, index) => {
  const x = index * CELL
  const cx = x + CELL / 2
  const cardX = cx - CARD / 2
  const [startColor, centerColor, endColor] = gradient
  return `
    <defs>
      <linearGradient id="bg${index}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${startColor}" />
        <stop offset="${GRADIENT_CENTER}" stop-color="${centerColor}" />
        <stop offset="1" stop-color="${endColor}" />
      </linearGradient>
      <clipPath id="card${index}">
        <rect x="${cardX}" y="${CARD_Y}" width="${CARD}" height="${CARD}" rx="${CARD_RADIUS}" />
      </clipPath>
      <clipPath id="cell${index}">
        <rect x="${x}" y="0" width="${CELL}" height="${HEIGHT}" />
      </clipPath>
    </defs>
    <rect x="${x}" y="0" width="${CELL}" height="${HEIGHT}" fill="url(#bg${index})" />
    <g clip-path="url(#cell${index})" fill="#FFFFFF">
      <circle cx="${x + CELL - 60}" cy="40" r="440" opacity="0.08" />
      <circle cx="${x + 90}" cy="${HEIGHT - 20}" r="300" opacity="0.07" />
      <circle cx="${x + 190}" cy="190" r="60" opacity="0.10" />
    </g>
    <rect x="${cardX}" y="${CARD_Y}" width="${CARD}" height="${CARD}" rx="${CARD_RADIUS}"
      fill="#FEFEFE" filter="url(#shadow)" />
    <g clip-path="url(#card${index})">${artImage(art, cardX, CARD_Y, CARD, MENU_CROP)}</g>
    <text x="${cx}" y="${LABEL_Y}" fill="#FFFFFF" font-size="${LABEL_SIZE}" text-anchor="middle"
      font-family="Microsoft JhengHei, sans-serif" font-weight="bold" letter-spacing="6">${label}</text>
    <text x="${cx}" y="${SUBTITLE_Y}" fill="#FFFFFF" font-size="${SUBTITLE_SIZE}"
      text-anchor="middle" font-family="Microsoft JhengHei, sans-serif" letter-spacing="3">${subtitle}</text>`
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="24" stdDeviation="28" flood-color="#000000" flood-opacity="0.22" />
    </filter>
  </defs>
  ${cells.map(cellSvg).join('\n')}
  <rect x="${CELL - 1}" y="0" width="2" height="${HEIGHT}" fill="#FFFFFF" opacity="0.35" />
</svg>`

const fontFiles = ['C:/Windows/Fonts/msjh.ttc', 'C:/Windows/Fonts/msjhbd.ttc'].filter((file) =>
  existsSync(file),
)
const render = (source) => {
  return new Resvg(source, {
    fitTo: { mode: 'original' },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: 'Microsoft JhengHei',
    },
  })
    .render()
    .asPng()
}

const menuPath = path('../richmenu/richmenu.png')
const menu = render(svg)
writeFileSync(menuPath, menu)
console.log(`已產生 ${menuPath}（${WIDTH} x ${HEIGHT}，${(menu.length / 1024).toFixed(0)} KB）`)

// 卡片標頭的小圖示：LINE 會從 GitHub 上的網址讀取（見 utils/icons.js），改了要 push 才會生效
const ICON = 192
const iconSvg = (art) => {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON}" height="${ICON}">${artImage(art, 0, 0, ICON, ICON_CROP)}</svg>`
}
const icons = [
  ...cells.map(({ art }) => ({ name: art, source: iconSvg(art) })),
  { name: 'weather', source: readFileSync(path('../richmenu/art/weather.svg'), 'utf8') },
]
for (const { name, source } of icons) {
  const iconPath = path(`../public/icons/${name}.png`)
  const icon = render(source)
  writeFileSync(iconPath, icon)
  console.log(`已產生 ${iconPath}（${ICON} x ${ICON}，${(icon.length / 1024).toFixed(0)} KB）`)
}
