// 一句話查詢：使用者直接輸入「台北101 停車場」「板橋車站附近的公車」，不用先按選單
// 回傳 { kind, place }：kind 是 parking、motor（機車停車場）、street 或 bus；place 是地名，沒有地名時是空字串
// 文字裡沒有查詢的關鍵字時回傳 null（當作一般聊天，不回覆）

// 關鍵字對應的查詢；比較長的寫在前面，避免「路邊停車格」「機車停車場」被當成「停車」
const KEYWORDS = [
  ['路邊停車格', 'street'],
  ['路邊停車', 'street'],
  ['機車停車場', 'motor'],
  ['機車停車格', 'motor'],
  ['機車停車位', 'motor'],
  ['機車停車', 'motor'],
  ['機車位', 'motor'],
  ['停機車', 'motor'],
  ['汽車停車場', 'parking'],
  ['停車場', 'parking'],
  ['停車位', 'parking'],
  ['停車', 'parking'],
  ['公車站牌', 'bus'],
  ['公車站', 'bus'],
  ['公車', 'bus'],
  ['客運', 'bus'],
  ['巴士', 'bus'],
  ['站牌', 'bus'],
]

// 地名前後常見的贅字，例如「查詢」「附近的」「在哪」
const PREFIX = /^(請問|請|我要|我想|幫我|查詢|查|找|搜尋)+/
const SUFFIX = /(附近|周邊|周圍|旁邊)?(的)?(有哪些|在哪裡?|呢)?[?？!！。\s]*$/
const BEFORE_KEYWORD = /(附近|周邊|周圍|旁邊)?(的|有)?(汽車|哪些)?$/
// 「我在等公車」這類聊天句子，開頭不是地名，當作沒有地名（請使用者傳位置）
const NOT_PLACE = /^(我|你|妳|他|她|在|要|想|等|去|搭|坐)/

const tidy = (text) => {
  return text.replace(/\s+/g, ' ').trim().replace(PREFIX, '').replace(SUFFIX, '').trim()
}

// 想看使用說明的訊息，例如「說明」「怎麼用」「help」
const HELP =
  /^(使用)?(說明|教學)$|^(怎麼|如何)(用|使用|查詢?)[?？]?$|^(help|幫助|功能|指令)$|^[?？]$/i
export const isHelpRequest = (input) => HELP.test((input ?? '').trim())

export const parseQuickQuery = (input) => {
  const text = (input ?? '').trim()
  for (const [keyword, kind] of KEYWORDS) {
    const at = text.indexOf(keyword)
    if (at === -1) continue
    // 關鍵字前面或後面的文字當作地名：「台北101 停車場」「停車場 台北101」
    const before = tidy(text.slice(0, at)).replace(BEFORE_KEYWORD, '').trim()
    const after = tidy(text.slice(at + keyword.length).replace(/^(在|於)/, ''))
    const place = tidy(before || after)
    return { kind, place: NOT_PLACE.test(place) ? '' : place }
  }
  return null
}
