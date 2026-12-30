// 全世界的天氣：目前天氣與未來幾天的預報
// - OpenWeather：主要來源，要設定 OPENWEATHER_API_KEY（免費方案每分鐘 60 次、每月 100 萬次，資料採 ODbL 授權）
// - Open-Meteo：不用金鑰，OpenWeather 沒有設定金鑰或抓不到時使用。免費版只能用在非商業用途，
//   而且照 IP 位址限制次數，條款說 Render 這類共用 IP 的主機可能提早被限制，所以不當主要來源
import { realtimeAqi } from '../utils/aqi.js'
import { createCache } from '../utils/cached.js'
import { getData } from '../utils/http.js'
import { recordFailure, recordSuccess, registerSource } from '../utils/sourceStatus.js'

const OPENWEATHER_URL = 'https://api.openweathermap.org/data/2.5'
const OPENWEATHER_TIMEOUT_MS = 8 * 1000
// 空氣品質只是附加的資訊，不要為了它等太久
const AIR_TIMEOUT_MS = 5 * 1000
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'

const OPENWEATHER = 'OpenWeather 天氣'
const OPENWEATHER_AIR = 'OpenWeather 空氣品質'
const OPEN_METEO = 'Open-Meteo 天氣（備援）'
const openWeatherKey = () => process.env.OPENWEATHER_API_KEY?.trim()
// 沒有設定金鑰時不列在 GET /health，才不會一直顯示「還沒抓過」
if (openWeatherKey()) {
  registerSource(OPENWEATHER)
  registerSource(OPENWEATHER_AIR)
}
registerSource(OPEN_METEO)

// 同一個地點（約 1 公里內）10 分鐘內不重抓
const CACHE_MS = 10 * 60 * 1000
const cache = createCache(CACHE_MS, 500)
// OpenWeather 抓不到時（例如金鑰還沒生效），這段時間直接用備援，不用每次都等它失敗
const PAUSE_MS = 5 * 60 * 1000
let pausedUntil = 0

const RAIN_HOURS = 12
// 未來 12 小時的分時預報：每 3 小時一筆，共 4 筆
const HOUR_STEP = 3
const HOUR_SLOTS = RAIN_HOURS / HOUR_STEP

// ---- 天氣狀況 ----
// 兩個來源的代碼統一成這些文字；越後面越嚴重，一天裡有好幾種時顯示最嚴重的那一種
// night 是晚上用的圖示（沒有太陽）
const CONDITIONS = [
  { text: '晴', icon: '☀️', night: '🌙' },
  { text: '晴時多雲', icon: '🌤️', night: '🌙' },
  { text: '多雲', icon: '⛅', night: '☁️' },
  { text: '陰', icon: '☁️' },
  { text: '霾', icon: '🌫️' },
  { text: '霧', icon: '🌫️' },
  { text: '沙塵', icon: '🌫️' },
  { text: '毛毛雨', icon: '🌦️', night: '🌧️' },
  { text: '小雨', icon: '🌦️', night: '🌧️' },
  { text: '陣雨', icon: '🌦️', night: '🌧️' },
  { text: '中雨', icon: '🌧️' },
  { text: '大雨', icon: '🌧️' },
  { text: '凍雨', icon: '🌧️' },
  { text: '雨夾雪', icon: '🌨️' },
  { text: '小雪', icon: '🌨️' },
  { text: '下雪', icon: '🌨️' },
  { text: '大雪', icon: '❄️' },
  { text: '強風', icon: '💨' },
  { text: '雷雨', icon: '⛈️' },
  { text: '龍捲風', icon: '🌪️' },
]
const levelOf = (text) => CONDITIONS.findIndex((condition) => condition.text === text)

// OpenWeather 的代碼：https://openweathermap.org/weather-conditions
const OPENWEATHER_CODES = [
  ['龍捲風', [781]],
  ['強風', [771]],
  ['沙塵', [731, 751, 761, 762]],
  ['霾', [711, 721]],
  ['霧', [701, 741]],
  ['晴', [800]],
  ['晴時多雲', [801]],
  ['多雲', [802, 803]],
  ['陰', [804]],
  ['小雨', [500]],
  ['中雨', [501]],
  ['大雨', [502, 503, 504, 522]],
  ['凍雨', [511]],
  ['陣雨', [520, 521, 531]],
  ['小雪', [600, 620]],
  ['下雪', [601, 621]],
  ['大雪', [602, 622]],
  ['雨夾雪', [611, 612, 613, 615, 616]],
]
export const openWeatherText = (id) => {
  if (id >= 200 && id < 300) return '雷雨'
  if (id >= 300 && id < 400) return '毛毛雨'
  return OPENWEATHER_CODES.find(([, ids]) => ids.includes(id))?.[0] ?? null
}

// Open-Meteo 用 WMO 的代碼：https://open-meteo.com/en/docs
const WMO_CODES = [
  ['晴', [0]],
  ['晴時多雲', [1]],
  ['多雲', [2]],
  ['陰', [3]],
  ['霧', [45, 48]],
  ['毛毛雨', [51, 53, 55]],
  ['凍雨', [56, 57, 66, 67]],
  ['小雨', [61]],
  ['中雨', [63]],
  ['大雨', [65, 82]],
  ['陣雨', [80, 81]],
  ['小雪', [71, 77, 85]],
  ['下雪', [73]],
  ['大雪', [75, 86]],
  ['雷雨', [95, 96, 97, 99]],
]
export const wmoText = (code) => WMO_CODES.find(([, codes]) => codes.includes(code))?.[0] ?? null

// 不認得的代碼（例如以後新增的）只是不顯示天氣狀況，溫度仍然看得到
const conditionOf = (text, isNight = false) => {
  const condition = CONDITIONS[levelOf(text)]
  if (!condition) return { text: '', icon: '' }
  return { text, icon: (isNight && condition.night) || condition.icon }
}

// ---- 共用 ----
// 加上時差後用 UTC 的方式讀，就是當地的日期，例如「2026-12-24」
export const localDate = (ms, offset) => new Date(ms + offset * 1000).toISOString().slice(0, 10)

const highest = (values) => {
  const numbers = values.filter(Number.isFinite)
  return numbers.length > 0 ? Math.max(...numbers) : null
}

// 沒有溫度就是資料有問題，當作抓取失敗
const checked = (weather) => {
  if (!Number.isFinite(weather.temp)) throw new Error('天氣資料的格式不對')
  return weather
}

// ---- OpenWeather ----
// 預報是每 3 小時一筆、共 5 天，要自己整理成一天一筆；不完整的那幾天（今天、最後一天）不列
const SLOTS_PER_DAY = 8
// 一天的天氣狀況：取最嚴重的，但只看降雨機率有當天最高的一半以上的時段，
// 不然白天 97% 會下小雨、晚上 20% 會飄雪的日子，會顯示成「小雪 97%」
const worstText = (list) => {
  const limit = (highest(list.map((slot) => slot.pop)) ?? 0) / 2
  return list
    .filter((slot) => (slot.pop ?? 0) >= limit)
    .map((slot) => openWeatherText(slot.weather?.[0]?.id))
    .reduce((a, b) => (levelOf(b) > levelOf(a) ? b : a))
}
const openWeatherDays = (slots, offset) => {
  const days = Map.groupBy(slots, (slot) => localDate(slot.dt * 1000, offset))
  return [...days]
    .filter(([, list]) => list.length === SLOTS_PER_DAY)
    .map(([date, list]) => {
      return {
        date,
        min: Math.min(...list.map((slot) => slot.main.temp_min ?? slot.main.temp)),
        max: Math.max(...list.map((slot) => slot.main.temp_max ?? slot.main.temp)),
        rain: Math.round((highest(list.map((slot) => slot.pop)) ?? 0) * 100),
        condition: conditionOf(worstText(list)),
      }
    })
}

export const parseOpenWeather = (current, forecast) => {
  const offset = current.timezone ?? 0
  const sky = current.weather?.[0]
  const slots = forecast.list ?? []
  const soon = slots.slice(0, HOUR_SLOTS)
  return checked({
    source: 'openweather',
    offset,
    observedAt: current.dt * 1000,
    temp: current.main?.temp,
    feels: current.main?.feels_like,
    humidity: current.main?.humidity,
    // 公尺/秒
    wind: current.wind?.speed,
    rain: Math.round((highest(soon.map((slot) => slot.pop)) ?? 0) * 100),
    condition: conditionOf(openWeatherText(sky?.id), sky?.icon?.endsWith('n')),
    hours: soon.map((slot) => ({
      at: slot.dt * 1000,
      temp: slot.main?.temp,
      rain: Math.round((slot.pop ?? 0) * 100),
      condition: conditionOf(
        openWeatherText(slot.weather?.[0]?.id),
        slot.weather?.[0]?.icon?.endsWith('n'),
      ),
    })),
    days: openWeatherDays(slots, offset),
  })
}

const loadOpenWeather = async ({ latitude, longitude }) => {
  const options = {
    params: { lat: latitude, lon: longitude, units: 'metric', appid: openWeatherKey() },
    timeout: OPENWEATHER_TIMEOUT_MS,
  }
  const [current, forecast] = await Promise.all([
    getData(`${OPENWEATHER_URL}/weather`, options),
    getData(`${OPENWEATHER_URL}/forecast`, options),
  ])
  return parseOpenWeather(current, forecast)
}

// ---- Open-Meteo ----
// 每小時一筆的預報，每 3 小時取一筆；第一筆是現在這個小時，所以從第 3 筆之後開始取
// 降雨機率取這 3 小時裡最高的，才不會漏掉中間會下雨的那個小時
const openMeteoHours = (hourly, offset) => {
  const times = hourly.time ?? []
  return Array.from({ length: HOUR_SLOTS }, (_, i) => (i + 1) * HOUR_STEP - 1)
    .filter((at) => at < times.length)
    .map((at) => ({
      at: Date.parse(`${times[at]}Z`) - offset * 1000,
      temp: hourly.temperature_2m?.[at],
      rain: highest((hourly.precipitation_probability ?? []).slice(at - HOUR_STEP + 1, at + 1)),
      condition: conditionOf(wmoText(hourly.weather_code?.[at]), hourly.is_day?.[at] === 0),
    }))
}

export const parseOpenMeteo = (data) => {
  const { current = {}, hourly = {}, daily = {} } = data
  const offset = data.utc_offset_seconds ?? 0
  return checked({
    source: 'open-meteo',
    offset,
    // 時間是當地時間，沒有時區，例如「2026-12-24T12:15」
    observedAt: Date.parse(`${current.time}Z`) - offset * 1000,
    temp: current.temperature_2m,
    feels: current.apparent_temperature,
    humidity: current.relative_humidity_2m,
    wind: current.wind_speed_10m,
    rain: highest(hourly.precipitation_probability ?? []),
    condition: conditionOf(wmoText(current.weather_code), current.is_day === 0),
    hours: openMeteoHours(hourly, offset),
    days: (daily.time ?? []).map((date, i) => ({
      date,
      min: daily.temperature_2m_min[i],
      max: daily.temperature_2m_max[i],
      rain: daily.precipitation_probability_max[i],
      condition: conditionOf(wmoText(daily.weather_code[i])),
    })),
  })
}

const loadOpenMeteo = async ({ latitude, longitude }) => {
  const data = await getData(OPEN_METEO_URL, {
    params: {
      latitude,
      longitude,
      timezone: 'auto',
      forecast_days: 5,
      forecast_hours: RAIN_HOURS,
      wind_speed_unit: 'ms',
      current:
        'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
      hourly: 'precipitation_probability,temperature_2m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    },
  })
  return parseOpenMeteo(data)
}

// 抓取成功或失敗都記下來，顯示在 GET /health
const tracked = async (name, load) => {
  try {
    const weather = await load()
    recordSuccess(name)
    return weather
  } catch (error) {
    recordFailure(name, error)
    throw error
  }
}

// 空氣品質：抓過去 12 小時每小時的濃度（1 次呼叫）換算成 AQI；抓不到時回傳 null，天氣照常顯示
// 不用 OpenWeather 自己的指數：它只有 1～5 級，和台灣常見的 0～500 不同
const AIR_HOURS = 12
export const parseAir = (data, now = Date.now()) => {
  const records = (data.list ?? []).map(({ dt, components = {} }) => ({
    at: dt * 1000,
    pm25: components.pm2_5,
    pm10: components.pm10,
    o3: components.o3,
    no2: components.no2,
    so2: components.so2,
    co: components.co,
  }))
  return realtimeAqi(records, now)
}
const loadAir = async ({ latitude, longitude }) => {
  try {
    const end = Math.floor(Date.now() / 1000)
    const start = end - (AIR_HOURS + 1) * 60 * 60
    const data = await tracked(OPENWEATHER_AIR, () => {
      return getData(`${OPENWEATHER_URL}/air_pollution/history`, {
        params: { lat: latitude, lon: longitude, start, end, appid: openWeatherKey() },
        timeout: AIR_TIMEOUT_MS,
      })
    })
    return parseAir(data)
  } catch (error) {
    console.error('空氣品質抓取失敗，天氣卡片不顯示 AQI', error.message)
    return null
  }
}

const load = async (location) => {
  if (openWeatherKey() && Date.now() >= pausedUntil) {
    try {
      const [weather, aqi] = await Promise.all([
        tracked(OPENWEATHER, () => loadOpenWeather(location)),
        loadAir(location),
      ])
      return { ...weather, aqi }
    } catch (error) {
      pausedUntil = Date.now() + PAUSE_MS
      console.error('OpenWeather 抓取失敗，改用 Open-Meteo', error.message)
    }
  }
  return tracked(OPEN_METEO, () => loadOpenMeteo(location))
}

// 回傳 { source, offset, observedAt, temp, feels, humidity, wind, rain, condition, hours, days, aqi }
// aqi 是 { value, text, icon }（見 utils/aqi.js），抓不到或用 Open-Meteo 時沒有
// offset 是當地和 UTC 的時差（秒）；rain 是未來 12 小時最高的降雨機率（%），沒有資料時是 null
// hours 是未來 12 小時每 3 小時的 { at, temp, rain, condition }，at 是毫秒
// days 是每天的 { date, min, max, rain, condition }；兩個來源都抓不到時拋出錯誤
export const loadWeather = async ({ latitude, longitude }) => {
  // 取到小數點後 2 位（約 1 公里），附近的查詢可以共用，也不把精確的位置送出去
  const location = {
    latitude: Number(latitude.toFixed(2)),
    longitude: Number(longitude.toFixed(2)),
  }
  const key = `${location.latitude},${location.longitude}`
  const saved = cache.get(key)
  if (saved) return saved
  const weather = await load(location)
  cache.set(key, weather)
  return weather
}
