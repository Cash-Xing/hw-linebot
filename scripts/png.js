// 把不透明的圖片存成比較小的 PNG，畫質不變：
// resvg 輸出的 PNG 每個像素都帶透明度，圖文選單用不到；拿掉之後再用最高的壓縮等級重新編碼
import { crc32, deflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const RGB = 3

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

const paeth = (left, up, corner) => {
  const estimate = left + up - corner
  const toLeft = Math.abs(estimate - left)
  const toUp = Math.abs(estimate - up)
  const toCorner = Math.abs(estimate - corner)
  if (toLeft <= toUp && toLeft <= toCorner) return left
  return toUp <= toCorner ? up : corner
}

// PNG 規定的五種濾波方式：存「和旁邊像素的差」，漸層會變成一長串小數字，比較好壓縮
const FILTERS = [() => 0, (left) => left, (left, up) => up, (left, up) => (left + up) >> 1, paeth]

// 每一列都試五種，選差值總和最小的
const filterRow = (row, previous) => {
  let best = null
  let bestScore = Infinity
  FILTERS.forEach((predict, type) => {
    const line = Buffer.alloc(row.length + 1)
    line[0] = type
    let score = 0
    for (let i = 0; i < row.length; i++) {
      const left = i >= RGB ? row[i - RGB] : 0
      const corner = i >= RGB ? previous[i - RGB] : 0
      const value = (row[i] - predict(left, previous[i], corner)) & 0xff
      line[i + 1] = value
      score += value < 128 ? value : 256 - value
    }
    if (score < bestScore) {
      best = line
      bestScore = score
    }
  })
  return best
}

// pixels 是 RGBA，每個像素都要是不透明的
export const encodeOpaquePng = ({ width, height, pixels }) => {
  const lines = []
  let previous = Buffer.alloc(width * RGB)
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width * RGB)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4
      if (pixels[from + 3] !== 255) throw new Error(`(${x}, ${y}) 是透明的，不能拿掉透明度`)
      row[x * RGB] = pixels[from]
      row[x * RGB + 1] = pixels[from + 1]
      row[x * RGB + 2] = pixels[from + 2]
    }
    lines.push(filterRow(row, previous))
    previous = row
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // 每個顏色 8 位元、RGB（沒有透明度）
  header[8] = 8
  header[9] = 2

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(lines), { level: 9, memLevel: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
