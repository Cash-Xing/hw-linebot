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
