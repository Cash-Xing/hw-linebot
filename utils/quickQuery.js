// 一句話查詢：使用者直接輸入「台北101 停車場」「板橋車站附近的公車」「東京天氣」，不用先按選單
// 回傳 { kind, place, sort }：kind 是 parking、motor（機車停車場）、street、bus 或 weather（天氣）；place 是地名，沒有地名時是空字串；
// sort 是句子裡的排序條件（「便宜」是 cheap、「有空位」是 available、「充電」是 charging），沒有就不會有這個欄位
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
  // 「停車格」「停車費」要整個當關鍵字，不然只輸入這三個字時，「格」「費」會被當成地名
  ['停車格', 'parking'],
  ['停車費', 'parking'],
  ['停車', 'parking'],
  ['公車站牌', 'bus'],
  ['公車站', 'bus'],
  ['公車', 'bus'],
  ['客運', 'bus'],
  ['巴士', 'bus'],
  ['站牌', 'bus'],
]

// 地名前後常見的贅字，例如「你好」「查詢」「我想去」「附近的」「在哪」
const PREFIX =
  /^((你好|您好|哈囉|嗨|hi|hello|謝謝|感謝)[\s,，!！~～]*|請問|請|我在|我要|我想|幫我|查詢|查|找|搜尋|去|到)+/i
const SUFFIX = /(附近|周邊|周圍|旁邊)?(的)?(有哪些|在哪(裡|邊)?|呢|嗎)*[?？!！。\s]*$/
// 關鍵字前面的問句，例如「哪裡可以停車」「板橋車站有什麼公車」「板橋車站搭公車」「台北車站要找停車位」
const BEFORE_KEYWORD =
  /(附近|周邊|周圍|旁邊)?(的)?(哪裡|哪邊|哪)?(有沒有|有什麼|有哪些|有)?(可以|能|要|想)?(找|停|搭|坐|等)?(的)?(汽車|哪些)?$/
// 關鍵字後面的贅字，例如「停車場在台北101」「停車的地方」
const AFTER_KEYWORD = /^(在|於|的地方)/
// 「我在等公車」這類聊天句子，開頭不是地名，當作沒有地名（請使用者傳位置）
const NOT_PLACE = /^(我|你|妳|他|她|在|要|想|等|去|搭|坐|哪)/

// 句子裡的排序條件：「便宜的停車場」照價格排、「有空位的停車場」只看有空位的；找到後從句子裡拿掉
const SORT_WORDS = [
  ['cheap', /(最|比較)?(便宜|省錢|平價)(一點|點)?的?/g],
  ['available', /(還有|有)(空位|空車位|車位|位子)的?|空位的?/g],
  ['charging', /(可以|可|能|有)?(電動車)?充電(樁|站|柱|座)?的?/g],
]
// 每種查詢可以用的排序：機車停車場沒有「最便宜」，公車與路邊停車格沒有排序
const SORT_KINDS = { parking: ['cheap', 'available', 'charging'], motor: ['available'] }

const takeSorts = (text) => {
  const sorts = []
  let rest = text
  for (const [sort, pattern] of SORT_WORDS) {
    const next = rest.replace(pattern, ' ')
    if (next !== rest) sorts.push(sort)
    rest = next
  }
  return { sorts, rest }
}

const tidy = (text) => {
  return text.replace(/\s+/g, ' ').trim().replace(PREFIX, '').replace(SUFFIX, '').trim()
}

// 天氣查詢，例如「東京天氣」「天氣 東京」「明天台北的天氣如何」；只有「天氣」時 place 是空字串
// 聊天很常提到天氣，所以要整句都是在問天氣才算：「今天天氣真好」「天氣好熱」不是查詢，回傳 null
const WEATHER_WORD = /天氣預報|天氣|氣溫/
const WEATHER_ASK =
  /^(的)?(預報|概況|狀況|情況|資訊)?(如何|怎麼樣|怎樣|怎麼|好嗎|好不好|幾度|多少)?(呢|嗎|啊|呀)?[?？!！。~～\s]*$/
// 時間：卡片本來就有今天與未來幾天，所以直接拿掉
const TIME_WORDS =
  '(?:今天|今日|今晚|明天|明日|後天|現在|目前|最近|這幾天|這週|這周|本週|下週|週末|周末|早上|下午|晚上|未來)'
const TIME_BEFORE = new RegExp(`^(?:${TIME_WORDS}(?:的)?\\s*)+`)
const TIME_AFTER = new RegExp(`(?:\\s*${TIME_WORDS}(?:的)?)+$`)
// 沒有說出地名的地方：請使用者傳位置
const HERE = /^(這|那)(裡|裏|邊|兒)?$|^(外面|戶外|附近|當地)$/
// 「好天氣」「什麼天氣」「這種天氣」：在聊天，不是地名
const NOT_WEATHER_PLACE = /什麼|甚麼|怎麼|^(這|那)(種|樣|個)/

const parseWeather = (text) => {
  const match = WEATHER_WORD.exec(text)
  if (!match) return null
  const before = tidy(text.slice(0, match.index))
  const rest = text.slice(match.index + match[0].length)
  let place
  if (WEATHER_ASK.test(rest)) place = before
  // 地名寫在後面時，中間要有空白，例如「天氣 東京」
  else if (!before && /^\s/.test(rest)) place = tidy(rest)
  else return null

  place = tidy(place.replace(TIME_BEFORE, '').replace(TIME_AFTER, ''))
  if (!place || HERE.test(place)) return { kind: 'weather', place: '' }
  if (NOT_WEATHER_PLACE.test(place) || place.length < 2) return null
  return { kind: 'weather', place: NOT_PLACE.test(place) ? '' : place }
}

// 想看使用說明的訊息，例如「說明」「怎麼用」「help」
const HELP =
  /^(使用)?(說明|教學)$|^(怎麼|如何)(用|使用|查詢?)[?？]?$|^(help|幫助|功能|指令)$|^[?？]$/i
export const isHelpRequest = (input) => HELP.test((input ?? '').trim())

export const parseQuickQuery = (input) => {
  const weather = parseWeather((input ?? '').trim())
  if (weather) return weather
  const { sorts, rest: text } = takeSorts((input ?? '').trim())
  for (const [keyword, kind] of KEYWORDS) {
    const at = text.indexOf(keyword)
    if (at === -1) continue
    // 關鍵字前面或後面的文字當作地名：「台北101 停車場」「停車場 台北101」
    const before = tidy(text.slice(0, at)).replace(BEFORE_KEYWORD, '').trim()
    const after = tidy(
      text
        .slice(at + keyword.length)
        .trim()
        .replace(AFTER_KEYWORD, ''),
    )
    const place = tidy(before || after)
    const sort = sorts.find((name) => SORT_KINDS[kind]?.includes(name))
    return { kind, place: NOT_PLACE.test(place) ? '' : place, ...(sort ? { sort } : {}) }
  }
  return null
}

// 請使用者傳位置之後打的地名：拿掉「我在」「在哪」這類贅字，例如「中山站在哪」查中山站
// 整句都是贅字時（例如「在哪」）照原本的文字查
export const cleanPlace = (input) => {
  const text = (input ?? '').trim()
  return tidy(text) || text
}

// 沒有查詢關鍵字的文字，猜猜看是不是地名，例如「台北101」「西門町」「我在台北車站」
// 像聊天的句子（問句、語助詞、沒有中文字、太短或太長、開頭是「我」「你」）回傳 null
// 猜錯的代價不大：只是多問一句「要查○○附近的什麼？」，所以不用列出所有聊天用語
const CHAT =
  /什麼|甚麼|怎麼|為什麼|如何|好吃|好玩|天氣|嗎|呢|啦|啊|哈哈|呵|嘿|嗯|欸|唉|喔|哦|耶|笑|讚|好的|好吧|好喔|收到|了解|知道|可以|不用|不要|沒事|算了|取消|測試|無聊|厲害|機器人/
const MAX_PLACE = 20
export const guessPlace = (input) => {
  const text = tidy(input ?? '')
  if (text.length < 2 || text.length > MAX_PLACE) return null
  if (!/\p{Script=Han}/u.test(text) || CHAT.test(text) || NOT_PLACE.test(text)) return null
  return text
}

// 打招呼、道謝、道別：整句都是招呼語才算（「你好 台北101 停車場」仍然是查詢）
// 回傳 morning、hello、thanks、night、bye；不是招呼語時回傳 null（「88」可能是公車路線，不當成掰掰）
const GREETINGS = [
  ['morning', /^(早安|早|早上好|早啊)$/],
  [
    'hello',
    /^((你|妳|您)好(嗎|呀|啊|喔)?|哈[囉嘍摟]|嗨+|安安|hi+|hello|hey|午安|晚上好|在嗎|有人嗎)$/,
  ],
  [
    'thanks',
    /^(謝謝|感謝|多謝|感恩|謝啦|謝了|thx|thanks?|thankyou|tks|3q)(你|妳|您|啦|喔|囉|哦)*$/,
  ],
  ['night', /^晚安(啦|囉|喔)?$/],
  ['bye', /^(掰掰?|拜拜|再見|bye(bye)?)(啦|囉|喔)*$/],
]
export const greetingOf = (input) => {
  // 統一全形半形與大小寫，拿掉標點、空白與表情符號，例如「哈囉～」「Hi!」「謝謝 🙏」
  const text = (input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
  return GREETINGS.find(([, pattern]) => pattern.test(text))?.[0] ?? null
}
