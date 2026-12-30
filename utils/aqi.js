// 空氣品質指標 AQI：用過去 12 小時每小時的污染物濃度，照環境部「即時 AQI」的算法換算
// 對照表與算法（2025-01-01 起的版本）：
// https://airtw.moenv.gov.tw/CHT/Information/Standard/AirQualityIndicatorNew.aspx
// 注意：同一個網站的 AirQualityIndicator.aspx 是舊版的表，PM2.5 與 PM10 的數字不同

// 每一級的 AQI 範圍與名稱
const LEVELS = [
  { low: 0, high: 50, text: '良好', icon: '🟢' },
  { low: 51, high: 100, text: '普通', icon: '🟡' },
  { low: 101, high: 150, text: '對敏感族群不健康', icon: '🟠' },
  { low: 151, high: 200, text: '對所有族群不健康', icon: '🔴' },
  { low: 201, high: 300, text: '非常不健康', icon: '🟣' },
  { low: 301, high: 400, text: '危害', icon: '🟤' },
  { low: 401, high: 500, text: '危害', icon: '🟤' },
]

// 每種污染物各級的濃度上限（從 LEVELS 的第 first 級開始，預設第 0 級）；step 是表上濃度的最小單位
const TABLES = {
  pm25: { step: 0.1, tops: [12.4, 30.4, 50.4, 125.4, 225.4, 325.4, 500.4] },
  pm10: { step: 1, tops: [30, 75, 190, 354, 424, 504, 604] },
  // 臭氧：8 小時平均只到 300，更高的只看小時值；小時值從 101 開始才有
  o3Avg: { step: 0.001, tops: [0.054, 0.07, 0.085, 0.105, 0.2] },
  o3: { step: 0.001, tops: [0.134, 0.204, 0.404, 0.504, 0.604], first: 2, from: 0.101 },
  co: { step: 0.1, tops: [4.4, 9.4, 12.4, 15.4, 30.4, 40.4, 50.4] },
  // 二氧化硫的小時值只用到 200，更高的要看 24 小時平均（沒有抓這麼長的資料）
  so2: { step: 1, tops: [8, 65, 160, 304] },
  no2: { step: 1, tops: [21, 100, 360, 649, 1249, 1649, 2049] },
}

// 某種污染物的 AQI；沒有資料、或低於表上的最小值時回傳 null，超過表上的最大值時是最高那一級的上限
export const subIndex = (name, value) => {
  const { step, tops, first = 0, from = 0 } = TABLES[name]
  if (!Number.isFinite(value) || value < 0) return null
  // 換算成最小單位的整數再比較，避免小數的誤差
  const units = (number) => Math.round(number / step)
  const amount = units(value)
  if (amount < units(from)) return null
  const found = tops.findIndex((top) => amount <= units(top))
  if (found === -1) return LEVELS[first + tops.length - 1].high
  const { low, high } = LEVELS[first + found]
  const bottom = found === 0 ? units(from) : units(tops[found - 1]) + 1
  return Math.round(((amount - bottom) / (units(tops[found]) - bottom)) * (high - low) + low)
}

// 資料的單位都是 μg/m³；對照表的氣體是 ppb 或 ppm，用 25°C、1 大氣壓換算
const MOLAR_VOLUME = 24.45
const toPpb = (value, weight) => (value * MOLAR_VOLUME) / weight

const HOUR_MS = 60 * 60 * 1000
// 最近一筆超過這麼久就不算「即時」
const MAX_AGE_MS = 3 * HOUR_MS

// records 是每小時一筆的 { at, pm25, pm10, o3, no2, so2, co }（at 是毫秒，濃度是 μg/m³）
// 回傳 { value, text, icon }；資料不夠時回傳 null
export const realtimeAqi = (records, now = Date.now()) => {
  const sorted = records.filter(({ at }) => at <= now).sort((a, b) => b.at - a.at)
  const [latest] = sorted
  if (!latest || now - latest.at > MAX_AGE_MS) return null

  // 最近 hours 小時的平均，有效的筆數不夠時是 null
  const average = (name, hours, least) => {
    const values = sorted
      .filter(({ at }) => at > latest.at - hours * HOUR_MS)
      .map((record) => record[name])
      .filter((value) => Number.isFinite(value) && value >= 0)
    if (values.length < least) return null
    return values.reduce((sum, value) => sum + value, 0) / values.length
  }
  // PM2.5 與 PM10：前 12 小時平均與前 4 小時平均各一半
  const moving = (name) => {
    const long = average(name, 12, 6)
    const short = average(name, 4, 2)
    return long === null || short === null ? null : (long + short) / 2
  }
  const gas = (value, weight, scale = 1) => {
    return Number.isFinite(value) ? toPpb(value, weight) / scale : null
  }

  const particles = [subIndex('pm25', moving('pm25')), subIndex('pm10', moving('pm10'))]
  // 懸浮微粒是最常見的主要污染物，沒有的話算出來的 AQI 會偏低，不如不顯示
  if (particles.includes(null)) return null
  const value = Math.max(
    ...particles,
    ...[
      subIndex('o3Avg', gas(average('o3', 8, 6), 48, 1000)),
      subIndex('o3', gas(latest.o3, 48, 1000)),
      subIndex('co', gas(average('co', 8, 6), 28.01, 1000)),
      subIndex('so2', gas(latest.so2, 64.07)),
      subIndex('no2', gas(latest.no2, 46.01)),
    ].filter((index) => index !== null),
  )
  const { text, icon } = LEVELS.find(({ high }) => value <= high)
  return { value, text, icon }
}
