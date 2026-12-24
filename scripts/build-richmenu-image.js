// 產生圖文選單圖片 richmenu/richmenu.png（2500 x 1200，三格：停車場、公車、天氣），
// 以及卡片標頭用的小圖示 public/icons/parking.png、bus.png、weather.png（192 x 192）
// 停車場與公車的插畫是用 Canva 產生的（richmenu/art/）；天氣是自己畫的，圖文選單用 weather-menu.svg，
// 小圖示用線條比較簡單的 weather.svg。文字使用 Windows 內建的微軟正黑體
// 用法：node scripts/build-richmenu-image.js
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { GRADIENT_CENTER, THEMES } from '../templates/theme.js'
import { encodeOpaquePng } from './png.js'

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))

const WIDTH = 2500
// LINE 的中型選單高度；改高度時 scripts/setup-richmenu.js 也要一起改
const HEIGHT = 1200
// LINE 的圖片上限是 1 MB
const MAX_BYTES = 1_000_000

// 順序要和 scripts/setup-richmenu.js 的按鈕一致。三格比較窄，圖上只放短標題，字才夠大；
// 按下去送出的仍然是完整的指令（例如「查詢附近汽車停車場」）。漸層直接用卡片標頭的（templates/theme.js）
const cells = [
  {
    art: 'parking',
    label: '停車場',
    subtitle: '空位・收費・營業',
    gradient: THEMES.parking.gradient,
  },
  {
    art: 'bus',
    label: '公車',
    subtitle: '到站時間・路線',
    gradient: THEMES.bus.gradient,
  },
  {
    art: 'weather',
    label: '天氣',
    subtitle: '世界各地・預報',
    gradient: THEMES.weather.gradient,
  },
]

// 2500 不能被 3 整除，每一格的左右邊界取整數：0、833、1667、2500
const edges = [...cells, null].map((_, index) => Math.round((WIDTH * index) / cells.length))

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
  }).render()
}

// 插畫原圖是 1024 x 1024，圖案大約在中間 880 x 880 的範圍
// 圖文選單的卡片留多一點邊（MENU_CROP），小圖示裁緊一點讓圖案大一些（ICON_CROP）
const ART_SIZE = 1024
const MENU_CROP = { x: 22, y: 7, size: 980 }
const ICON_CROP = { x: 72, y: 57, size: 880 }
const artData = (name) => {
  const png =
    name === 'weather'
      ? render(readFileSync(path('../richmenu/art/weather-menu.svg'), 'utf8')).asPng()
      : readFileSync(path(`../richmenu/art/${name}.png`))
  return `data:image/png;base64,${png.toString('base64')}`
}

// 把插畫裁成正方形，畫在 (x, y)、邊長 size 的位置
const artImage = (name, x, y, size, crop) => {
  const scale = size / crop.size
  return `<image href="${artData(name)}" width="${ART_SIZE * scale}" height="${ART_SIZE * scale}"
    x="${x - crop.x * scale}" y="${y - crop.y * scale}" />`
}

const CARD = 560
const CARD_Y = 110
const CARD_RADIUS = 96
const LABEL_Y = 888
const LABEL_SIZE = 136
const SUBTITLE_Y = 1040
const SUBTITLE_SIZE = 62

// 左下角的裝飾圓不能大到墊在小字下面，底色變亮，白字會變得不清楚
const cellSvg = ({ art, label, subtitle, gradient }, index) => {
  const x = edges[index]
  const width = edges[index + 1] - x
  const cx = x + width / 2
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
        <rect x="${x}" y="0" width="${width}" height="${HEIGHT}" />
      </clipPath>
    </defs>
    <rect x="${x}" y="0" width="${width}" height="${HEIGHT}" fill="url(#bg${index})" />
    <g clip-path="url(#cell${index})" fill="#FFFFFF">
      <circle cx="${x + width - 40}" cy="40" r="360" opacity="0.08" />
      <circle cx="${x + 60}" cy="${HEIGHT - 20}" r="180" opacity="0.07" />
    </g>
    <rect x="${cardX}" y="${CARD_Y}" width="${CARD}" height="${CARD}" rx="${CARD_RADIUS}"
      fill="#FEFEFE" filter="url(#shadow)" />
    <g clip-path="url(#card${index})">${artImage(art, cardX, CARD_Y, CARD, MENU_CROP)}</g>
    <text x="${cx}" y="${LABEL_Y}" fill="#FFFFFF" font-size="${LABEL_SIZE}" text-anchor="middle"
      font-family="Microsoft JhengHei, sans-serif" font-weight="bold" letter-spacing="8">${label}</text>
    <text x="${cx}" y="${SUBTITLE_Y}" fill="#FFFFFF" font-size="${SUBTITLE_SIZE}"
      text-anchor="middle" font-family="Microsoft JhengHei, sans-serif" font-weight="bold"
      letter-spacing="2">${subtitle}</text>`
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="24" stdDeviation="28" flood-color="#000000" flood-opacity="0.22" />
    </filter>
  </defs>
  ${cells.map(cellSvg).join('\n')}
  ${edges
    .slice(1, -1)
    .map(
      (x) =>
        `<rect x="${x - 1}" y="0" width="2" height="${HEIGHT}" fill="#FFFFFF" opacity="0.35" />`,
    )
    .join('\n')}
</svg>`

const menuPath = path('../richmenu/richmenu.png')
const menu = encodeOpaquePng(render(svg))
if (menu.length > MAX_BYTES) {
  throw new Error(`圖文選單的圖片有 ${menu.length} 位元組，超過 LINE 的 1 MB 上限`)
}
writeFileSync(menuPath, menu)
console.log(`已產生 ${menuPath}（${WIDTH} x ${HEIGHT}，${(menu.length / 1024).toFixed(0)} KB）`)

// 卡片標頭的小圖示：LINE 會從 GitHub 上的網址讀取（見 utils/icons.js），改了要 push 才會生效
const ICON = 192
const iconSvg = (art) => {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON}" height="${ICON}">${artImage(art, 0, 0, ICON, ICON_CROP)}</svg>`
}
const icons = [
  ...['parking', 'bus'].map((name) => ({ name, source: iconSvg(name) })),
  { name: 'weather', source: readFileSync(path('../richmenu/art/weather.svg'), 'utf8') },
]
for (const { name, source } of icons) {
  const iconPath = path(`../public/icons/${name}.png`)
  const icon = render(source).asPng()
  writeFileSync(iconPath, icon)
  console.log(`已產生 ${iconPath}（${ICON} x ${ICON}，${(icon.length / 1024).toFixed(0)} KB）`)
}
