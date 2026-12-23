// 從停車場的收費說明裡抓出汽車（小型車）每小時的價格
// 收費說明是自由文字，兩個城市寫法不同，例如：
//   新北市：「小型車計時20元;小型車計時30元;小型車月租3000元;機車計次10元;」
//   臺北市：「計時：機車10元/時，…，小型車（含大型重型機車）：30元/時(0730-2130)、10元/時(2130-0730)」

const VEHICLES = ['小型車', '汽車', '機車', '大客車', '大型車', '大客', '身障']
const CAR_VEHICLES = ['小型車', '汽車']
const SHORT_LENGTH = 30
// 每小時超過這個價格的當成資料寫錯（例如新北市有「小型車計時2200元」，其實是月租）；臺北市最貴約 300 元/時
const MAX_HOURLY = 500

// 同一句（以 ; 或 。分隔）裡，index 前面的文字
const sentenceBefore = (text, index) => {
  const sentenceStart = Math.max(text.lastIndexOf(';', index), text.lastIndexOf('。', index)) + 1
  return text.slice(sentenceStart, index)
}

// 價格前面最近提到的車種；同一句裡沒有提到車種時回傳 null
const vehicleBefore = (text, index) => {
  const before = sentenceBefore(text, index)
  let nearest = null
  let nearestAt = -1
  for (const vehicle of VEHICLES) {
    const at = before.lastIndexOf(vehicle)
    if (at > nearestAt) {
      nearest = vehicle
      nearestAt = at
    }
  }
  return nearest
}

// [寫法, 換算成每小時的倍數]；其他縣市常寫「15元/半小時」「每小時新台幣50元」
const PRICE_PATTERNS = [
  [/計時\s*[:：]?\s*(\d[\d,]*)\s*元(?!\s*\/\s*半)/g, 1],
  [/(\d[\d,]*)\s*元\s*\/\s*小?時/g, 1],
  [/(\d[\d,]*)\s*元\s*\/\s*半小?時/g, 2],
  [/每小時\s*(?:新[臺台]幣)?\s*(\d[\d,]*)\s*元/g, 1],
  [/每半小?時\s*(?:新[臺台]幣)?\s*(\d[\d,]*)\s*元/g, 2],
]

// 臺北市有些停車場沒有寫「/時」，例如「計時：小型車40元(0700-2130)、10元(2130-0700)，全程以半小時計」
// 同樣寫「全程以半小時計」的其他停車場都是「元/時」，所以當成每小時的價格（用在拿掉括號之後的文字）
const NO_UNIT_PATTERN =
  /計時\s*[:：]\s*(?:小型車|汽車)\s*[:：]?\s*(\d[\d,]*\s*元(?:\s*、\s*\d[\d,]*\s*元)*)(?!\s*[/、])/g

const hourlyPrices = (text) => {
  const prices = new Set()
  for (const [, list] of text.matchAll(NO_UNIT_PATTERN)) {
    for (const [price] of list.matchAll(/\d[\d,]*/g)) prices.add(Number(price.replace(/,/g, '')))
  }
  for (const [pattern, times] of PRICE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const vehicle = vehicleBefore(text, match.index)
      if (vehicle === null || CAR_VEHICLES.includes(vehicle)) {
        prices.add(Number(match[1].replace(/,/g, '')) * times)
      }
    }
  }
  return [...prices].filter((price) => price > 0 && price <= MAX_HOURLY).sort((a, b) => a - b)
}

// 統一全形分號，並拿掉括號裡的補充說明（例如「（含大型重型機車）」會干擾車種判斷）
const cleanFee = (payment) => {
  return (
    payment
      .replace(/；/g, ';')
      // 「大型重型機車」可以停汽車位，不要被當成機車
      .replace(/大型重型機車|重型機車/g, '重機')
      .replace(/[（(][^（）()]*[）)]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

// 汽車每小時最低的價格；抓不到時回傳 null
export const hourlyPrice = (payment) => {
  if (!payment) return null
  return hourlyPrices(cleanFee(payment))[0] ?? null
}

// 汽車每小時價格的中間值，給「最便宜」排序用；抓不到時回傳 null
// 分時段計費時最低價常常是夜間價格（例如「10～60 元/時」），只看最低價會讓白天很貴的排到前面
export const hourlyMidPrice = (payment) => {
  if (!payment) return null
  const prices = hourlyPrices(cleanFee(payment))
  if (prices.length === 0) return null
  return (prices[0] + prices[prices.length - 1]) / 2
}

// 回傳 { label, text }：抓得到每小時價格時是「計時 30 元/時」，否則是縮短的收費說明
export const summarizeFee = (payment) => {
  if (!payment) return { label: '收費', text: '未提供' }

  const text = cleanFee(payment)
  const prices = hourlyPrices(text)
  if (prices.length === 1) return { label: '計時', text: `${prices[0]} 元/時` }
  if (prices.length > 1) {
    return { label: '計時', text: `${prices[0]}～${prices[prices.length - 1]} 元/時` }
  }

  return shortFee(carPart(text))
}

// 第一句以其他車種開頭時（例如「大型車計時100元;小型車計次200元」），改用寫小型車的那一句，先找不是月租的
const carPart = (text) => {
  const parts = text.split(/[;。]/).filter((part) => part.trim())
  const mentions = (part, vehicles) => vehicles.some((vehicle) => part.includes(vehicle))
  const first = parts[0]?.trim() ?? ''
  const isOther = VEHICLES.some((vehicle) => first.startsWith(vehicle))
  if (!isOther || mentions(first, CAR_VEHICLES)) return text
  const cars = parts.filter((part) => mentions(part, CAR_VEHICLES))
  return cars.find((part) => !/月租|季租/.test(part)) ?? cars[0] ?? text
}

// 抓不到價格時，顯示第一句；太長就截斷。只有標點符號（例如「;」）時當作沒有提供
const shortFee = (text) => {
  const first = text.split(/[;。]/).find((part) => part.trim()) ?? ''
  const short = first.trim()
  if (!/[\p{L}\p{N}]/u.test(short)) return { label: '收費', text: '未提供' }
  return {
    label: '收費',
    text: short.length > SHORT_LENGTH ? `${short.slice(0, SHORT_LENGTH)}…` : short,
  }
}

// ---- 機車的收費 ----
// 寫法很多種，例如：
//   新北市：「機車計次20元;機車月租300元」「機車計時10元」「機車免費」
//   臺北市：「機車：20元/次，隔日另計」「計次：機車20元/次」「計時：小型車150元/時，機車30元/時」
//          「機車10元/時，當日單次最高收費上限20元/次」「免費停車：機車」「機車：免費停車」
// 找「機車」後面到下一個車種（或月租、句尾）之間最先出現的價格；月租、季租不顯示
const MOTOR_PART_END = /小型車|汽車|大客車|大型車|大客|重機|身障|月租|季租|[;。]/
const MOTOR_PRICES = [
  {
    label: '計次',
    unit: '元/次',
    pattern: /計次\s*[:：]?\s*(\d[\d,]*)\s*元|(\d[\d,]*)\s*元\s*\/\s*次/,
  },
  {
    label: '計時',
    unit: '元/時',
    pattern: /計時\s*[:：]?\s*(\d[\d,]*)\s*元|(\d[\d,]*)\s*元\s*\/\s*小?時/,
  },
]

// 回傳 { label, text }，例如 { label: '計次', text: '20 元/次' }、{ label: '收費', text: '免費' }
export const summarizeMotorFee = (payment) => {
  const none = { label: '收費', text: '未提供' }
  if (!payment) return none
  const text = cleanFee(payment)
  if (/免費停車\s*[:：]\s*機車/.test(text)) return { label: '收費', text: '免費' }
  for (const match of text.matchAll(/機車/g)) {
    const rest = text.slice(match.index + match[0].length)
    const end = rest.search(MOTOR_PART_END)
    const part = end === -1 ? rest : rest.slice(0, end)
    // 同一段有計時和計次時（例如「10元/時，當日上限20元/次」），用先出現的
    const found = MOTOR_PRICES.map(({ label, unit, pattern }) => {
      const price = pattern.exec(part)
      return price && { label, unit, at: price.index, value: price[1] ?? price[2] }
    })
      .filter(Boolean)
      .sort((a, b) => a.at - b.at)[0]
    if (found) {
      return { label: found.label, text: `${Number(found.value.replace(/,/g, ''))} ${found.unit}` }
    }
    if (/免費/.test(part)) return { label: '收費', text: '免費' }
  }
  return none
}

// ---- 停車費試算 ----
// 汽車的計次價格，例如新北市「小型車計次100元」、臺北市「計次：小型車100元/次」
const PER_ENTRY_PATTERN = /計次\s*[:：]?\s*(\d[\d,]*)\s*元|(\d[\d,]*)\s*元\s*\/\s*次/g
// 只在特定情況開放，例如「計次：30元/次(限團體租借本校場地時臨時使用)」
const RESTRICTED_PATTERN = /限[^;。；]{0,12}(?:團體|活動)/
// 汽車的當日最高收費，例如「當日單次停車最高收費上限150元/日」「當日最高上限230元」
const DAILY_CAP_PATTERN = /(?:最高|上限)[^\d;。]{0,10}?(\d[\d,]*)\s*元/g

// 汽車（或沒寫車種）的金額，由小到大；機車、大客車等其他車種的不算
// strict 時，同一句前面提到重機（重型機車）的也不算：計時的重機常和汽車同價，計次的不一定
const carAmounts = (text, pattern, { strict = false } = {}) => {
  const amounts = []
  for (const match of text.matchAll(pattern)) {
    const vehicle = vehicleBefore(text, match.index)
    if (strict && vehicle === null && sentenceBefore(text, match.index).includes('重機')) continue
    if (vehicle === null || CAR_VEHICLES.includes(vehicle)) {
      amounts.push(Number((match[1] ?? match[2]).replace(/,/g, '')))
    }
  }
  return amounts.filter((amount) => amount > 0).sort((a, b) => a - b)
}

const range = (low, high) => (low === high ? `${low}` : `${low}～${high}`)

// 汽車停 hours 小時大約要多少錢，回傳 { low, high, text }；抓不到價格時回傳 null
// - 計時：每小時價格乘上時數；分時段、平假日價格不同時是一個範圍，有當日最高收費時不超過上限
// - 沒有計時、只有計次：計次的價格（隔日另計，一天內只算一次）
// 首小時另計、未滿 1 小時怎麼算、免費時段這些規則不考慮，只是估計
export const estimateFee = (payment, hours) => {
  if (!payment || !(hours > 0)) return null
  const text = cleanFee(payment)

  const prices = hourlyPrices(text)
  if (prices.length > 0) {
    const cap = carAmounts(text, DAILY_CAP_PATTERN)[0] ?? Infinity
    const low = Math.min(prices[0] * hours, cap)
    const high = Math.min(prices[prices.length - 1] * hours, cap)
    if (high < cap) return { low, high, text: `約 ${range(low, high)} 元` }
    if (low === high) return { low, high, text: `${cap} 元（當日最高）` }
    return { low, high, text: `約 ${range(low, high)} 元（當日最高 ${cap} 元）` }
  }

  // 限團體活動等特定情況才開放的計次（例如學校停車場），一般人不能用，不算
  const restricted = RESTRICTED_PATTERN.test(payment)
  const entries = restricted ? [] : carAmounts(text, PER_ENTRY_PATTERN, { strict: true })
  if (entries.length > 0) {
    const [low, high] = [entries[0], entries[entries.length - 1]]
    return { low, high, text: `${range(low, high)} 元（計次）` }
  }

  if (/(?:小型車|汽車)\s*[:：]?\s*免費/.test(text)) return { low: 0, high: 0, text: '免費' }
  return null
}
