// 從停車場的收費說明裡抓出汽車（小型車）每小時的價格
// 收費說明是自由文字，兩個城市寫法不同，例如：
//   新北市：「小型車計時20元;小型車計時30元;小型車月租3000元;機車計次10元;」
//   臺北市：「計時：機車10元/時，…，小型車（含大型重型機車）：30元/時(0730-2130)、10元/時(2130-0730)」

const VEHICLES = ['小型車', '汽車', '機車', '大客車', '大型車', '大客', '身障']
const CAR_VEHICLES = ['小型車', '汽車']
const SHORT_LENGTH = 30

// 價格前面最近提到的車種；同一句（以 ; 或 。分隔）裡沒有提到車種時回傳 null
const vehicleBefore = (text, index) => {
  const sentenceStart = Math.max(text.lastIndexOf(';', index), text.lastIndexOf('。', index)) + 1
  const before = text.slice(sentenceStart, index)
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

const hourlyPrices = (text) => {
  const prices = new Set()
  for (const [pattern, times] of PRICE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const vehicle = vehicleBefore(text, match.index)
      if (vehicle === null || CAR_VEHICLES.includes(vehicle)) {
        prices.add(Number(match[1].replace(/,/g, '')) * times)
      }
    }
  }
  return [...prices].filter((price) => price > 0).sort((a, b) => a - b)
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

// 汽車每小時最低的價格，給「最便宜」排序用；抓不到時回傳 null
export const hourlyPrice = (payment) => {
  if (!payment) return null
  return hourlyPrices(cleanFee(payment))[0] ?? null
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

  // 抓不到時，顯示第一句；太長就截斷。只有標點符號（例如「;」）時當作沒有提供
  const first = text.split(/[;。]/).find((part) => part.trim()) ?? ''
  const short = first.trim()
  if (!/[\p{L}\p{N}]/u.test(short)) return { label: '收費', text: '未提供' }
  return {
    label: '收費',
    text: short.length > SHORT_LENGTH ? `${short.slice(0, SHORT_LENGTH)}…` : short,
  }
}
