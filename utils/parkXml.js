import { distance } from './distance.js'

// 臺北市停車場的 XML：<DATA><PARK><ID>…</ID><NAME>…</NAME>…</PARK>…</DATA>
// 格式很單純（沒有屬性、沒有 CDATA），只抓需要的欄位，比用通用的 XML 解析套件省很多記憶體
// （1,800 筆的停車場資料，通用套件解析時會多用約 100 MB）
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (text) => {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (name[0] !== '#') return ENTITIES[name] ?? entity
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return String.fromCodePoint(code)
  })
}

// 從整份 XML 切出來的字串會一直參照整份 XML，複製一份才不會把整份 XML 留在記憶體裡
const copy = (text) => Buffer.from(text, 'utf8').toString('utf8')

// 回傳 [{ 欄位: 值 }]，值一律是字串；沒有的欄位不會出現在物件裡
export const parseParks = (xml, fields) => {
  const patterns = fields.map((field) => [field, new RegExp(`<${field}>([\\s\\S]*?)</${field}>`)])
  const parks = []
  for (const [, body] of xml.matchAll(/<PARK>([\s\S]*?)<\/PARK>/g)) {
    const park = {}
    for (const [field, pattern] of patterns) {
      const match = pattern.exec(body)
      if (match) park[field] = copy(decode(match[1].trim()))
    }
    parks.push(park)
  }
  return parks
}

// 剩餘車位的 XML 開頭寫的更新時間，例如 <UPDATETIME>Wed Dec 23 15:35:00 CST 2026</UPDATETIME>，回傳毫秒
// CST 是臺灣時間（UTC+8）；Date.parse 會當成美國中部時間，所以自己解析。沒有或看不懂時回傳 null
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const parseUpdateTime = (xml) => {
  const match =
    /<UPDATETIME>\s*\w{3} (\w{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) CST (\d{4})\s*<\/UPDATETIME>/.exec(
      xml,
    )
  const month = MONTHS.indexOf(match?.[1])
  if (month === -1) return null
  const [day, hour, minute, second, year] = match.slice(2).map(Number)
  return Date.UTC(year, month, day, hour - 8, minute, second)
}

// 臺北市停車場的入口座標：<EntranceCoord><EntrancecoordInfo><Xcod>緯度</Xcod><Ycod>經度</Ycod>…
// （大型停車場可能有好幾個入口）。資料裡有錯誤的座標：0,0，或是只有一個入口的小停車場入口在 1 公里外；
// 河濱、高架橋下這種長條形的停車場，入口則可能分布在 1 公里以上的範圍
// 所以最近的入口要在 300 公尺內才採用這份入口資料，而且只留 1.5 公里內的入口；回傳 [{ lat, lng }]
const NEAREST_ENTRANCE_KM = 0.3
const MAX_ENTRANCE_KM = 1.5
export const parseEntrances = (xml, lat, lng) => {
  const entrances = []
  for (const [, body] of (xml ?? '').matchAll(
    /<EntrancecoordInfo>([\s\S]*?)<\/EntrancecoordInfo>/g,
  )) {
    const entrance = {
      lat: Number(/<Xcod>([^<]*)<\/Xcod>/.exec(body)?.[1]),
      lng: Number(/<Ycod>([^<]*)<\/Ycod>/.exec(body)?.[1]),
    }
    const inTaiwan =
      entrance.lat > 21 && entrance.lat < 27 && entrance.lng > 118 && entrance.lng < 123
    if (inTaiwan)
      entrances.push({ ...entrance, km: distance(entrance.lat, entrance.lng, lat, lng, 'K') })
  }
  if (!entrances.some((entrance) => entrance.km <= NEAREST_ENTRANCE_KM)) return []
  return entrances
    .filter((entrance) => entrance.km <= MAX_ENTRANCE_KM)
    .map((entrance) => ({ lat: entrance.lat, lng: entrance.lng }))
}
