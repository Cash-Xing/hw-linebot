// 產生圖文選單圖片 richmenu/richmenu.png（2500 x 843，左右各一格）
// 圖示來自 Bootstrap Icons（MIT 授權），文字使用 Windows 內建的微軟正黑體
// 用法：node scripts/build-richmenu-image.js
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const OUTPUT = fileURLToPath(new URL('../richmenu/richmenu.png', import.meta.url))
const ICONS = fileURLToPath(new URL('../node_modules/bootstrap-icons/icons/', import.meta.url))

const WIDTH = 2500
const HEIGHT = 843
const CELL = WIDTH / 2

// 文字要和 scripts/setup-richmenu.js 的按鈕一致
const cells = [
  { icon: 'car-front-fill', label: '查詢附近汽車停車場', color: '#5C6BC0' },
  { icon: 'bus-front-fill', label: '查詢附近公車', color: '#FB8C00' },
]

// 取出 Bootstrap Icons SVG 裡的圖形（原始大小是 16 x 16）
const iconShapes = (name) => {
  const svg = readFileSync(`${ICONS}${name}.svg`, 'utf8')
  return svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
}

const ICON_SIZE = 170
const CIRCLE_R = 150
const CIRCLE_Y = 293
const LABEL_Y = 640
const FONT_SIZE = 76

const cellSvg = ({ icon, label, color }, index) => {
  const x = index * CELL
  const cx = x + CELL / 2
  const scale = ICON_SIZE / 16
  return `
    <rect x="${x}" y="0" width="${CELL}" height="${HEIGHT}" fill="${color}" />
    <circle cx="${cx}" cy="${CIRCLE_Y}" r="${CIRCLE_R}" fill="#FFFFFF" />
    <g fill="${color}" transform="translate(${cx - ICON_SIZE / 2} ${CIRCLE_Y - ICON_SIZE / 2}) scale(${scale})">
      ${iconShapes(icon)}
    </g>
    <text x="${cx}" y="${LABEL_Y}" fill="#FFFFFF" font-size="${FONT_SIZE}" text-anchor="middle"
      font-family="Microsoft JhengHei, sans-serif" font-weight="bold" letter-spacing="4">${label}</text>`
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  ${cells.map(cellSvg).join('\n')}
</svg>`

const fontFiles = ['C:/Windows/Fonts/msjh.ttc', 'C:/Windows/Fonts/msjhbd.ttc'].filter((file) =>
  existsSync(file),
)

const png = new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: {
    fontFiles,
    loadSystemFonts: fontFiles.length === 0,
    defaultFontFamily: 'Microsoft JhengHei',
  },
})
  .render()
  .asPng()

writeFileSync(OUTPUT, png)
console.log(`已產生 ${OUTPUT}（${WIDTH} x ${HEIGHT}，${(png.length / 1024).toFixed(0)} KB）`)
