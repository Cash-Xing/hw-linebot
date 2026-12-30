// 天氣資料的整理（兩個來源）與天氣卡片
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  localDate,
  openWeatherText,
  parseOpenMeteo,
  parseOpenWeather,
  wmoText,
} from '../sources/weather.js'
import templateWeather, { weatherSummary } from '../templates/weather.js'
import { parseRefresh, refreshAction } from '../utils/refresh.js'
import { allText } from './helpers/fakeApis.js'
import { openMeteoData, openWeatherData } from './helpers/weatherData.js'

// 東京 2026-12-24 12:15（UTC+9）
const NOW = Date.UTC(2026, 11, 24, 3, 15)
const TOKYO = { latitude: 35.69, longitude: 139.69 }
const place = { name: '東京', area: '日本', osm: false }

const query = { ...TOKYO, ...place }

// 兩個顏色的對比（WCAG 的算法，一般文字建議 4.5 以上）
const contrast = (a, b) => {
  const luminance = (hex) => {
    const [red, green, blue] = [1, 3, 5].map((i) => {
      const value = parseInt(hex.slice(i, i + 2), 16) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

test('OpenWeather：每 3 小時的預報整理成一天一筆，不完整的日子不列', () => {
  const { current, forecast } = openWeatherData({ now: NOW, offset: 9 * 3600 })
  // 12/25 有一個時段下大雨、降雨機率 80%；最低 2 度、最高 11 度
  const day = forecast.list.filter((slot) => localDate(slot.dt * 1000, 9 * 3600) === '2026-12-25')
  assert.equal(day.length, 8)
  Object.assign(day[2], { pop: 0.8, weather: [{ id: 502, icon: '10d' }] })
  day[0].main.temp_min = 2
  day[5].main.temp_max = 11

  const weather = parseOpenWeather(current, forecast)
  assert.equal(weather.source, 'openweather')
  assert.equal(weather.offset, 9 * 3600)
  assert.equal(weather.temp, 14.2)
  assert.equal(weather.condition.text, '晴')
  // 今天與第 6 天都不完整
  assert.deepEqual(
    weather.days.map((value) => value.date),
    ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'],
  )
  assert.deepEqual(weather.days[0], {
    date: '2026-12-25',
    min: 2,
    max: 11,
    rain: 80,
    condition: { text: '大雨', icon: '🌧️' },
  })
})

test('OpenWeather：一天的天氣狀況以降雨機率高的時段為主', () => {
  const { current, forecast } = openWeatherData({ now: NOW, offset: 0 })
  const day = forecast.list.filter((slot) => localDate(slot.dt * 1000, 0) === '2026-12-25')
  Object.assign(day[4], { pop: 0.97, weather: [{ id: 500 }] })
  Object.assign(day[7], { pop: 0.2, weather: [{ id: 600 }] })
  const [first, second] = parseOpenWeather(current, forecast).days
  assert.equal(first.condition.text, '小雨')
  assert.equal(first.rain, 97)
  // 整天都不會下雨：照各時段的天氣
  assert.equal(second.condition.text, '陰')
})

test('OpenWeather：降雨機率只看未來 12 小時（4 個時段）', () => {
  const { current, forecast } = openWeatherData({ now: NOW, offset: 0 })
  forecast.list[3].pop = 0.35
  forecast.list[4].pop = 1
  assert.equal(parseOpenWeather(current, forecast).rain, 35)
})

test('未來 12 小時：每 3 小時一筆，兩個來源格式相同', () => {
  const { current, forecast } = openWeatherData({ now: NOW, offset: 9 * 3600 })
  Object.assign(forecast.list[1], { pop: 0.7, weather: [{ id: 500, icon: '10n' }] })
  const { hours } = parseOpenWeather(current, forecast)
  assert.equal(hours.length, 4)
  assert.deepEqual(hours[1], {
    at: forecast.list[1].dt * 1000,
    temp: 6,
    rain: 70,
    condition: { text: '小雨', icon: '🌧️' },
  })
  // Open-Meteo 每小時一筆：降雨機率取 3 小時裡最高的
  assert.deepEqual(parseOpenMeteo(openMeteoData()).hours, [
    { at: NOW + 105 * 60 * 1000, temp: 12.7, rain: 40, condition: { text: '陰', icon: '☁️' } },
  ])
})

test('天氣卡片：未來 12 小時的時段；會下雨時提醒帶傘，過去的時段不列', () => {
  const { current, forecast } = openWeatherData({ now: NOW, offset: 9 * 3600 })
  const dry = allText(templateWeather(parseOpenWeather(current, forecast), place, query, NOW))
  assert.ok(dry.includes('未來 12 小時\n'))
  assert.ok(dry.includes('15:00') && dry.includes('00:00'))
  assert.ok(!dry.includes('帶傘'))
  forecast.list[0].pop = 0.6
  const weather = parseOpenWeather(current, forecast)
  assert.match(allText(templateWeather(weather, place, query, NOW)), /最高 60%，記得帶傘/)
  const later = allText(templateWeather(weather, place, query, NOW + 3 * 60 * 60 * 1000))
  assert.ok(!later.includes('15:00\n'))
})

test('Open-Meteo：當地時間換算成正確的時刻，降雨機率取最高的', () => {
  const weather = parseOpenMeteo(openMeteoData())
  assert.equal(weather.source, 'open-meteo')
  assert.equal(weather.observedAt, NOW)
  assert.equal(weather.rain, 40)
  assert.deepEqual(weather.days[1], {
    date: '2026-12-25',
    min: 3.6,
    max: 7,
    rain: 100,
    condition: { text: '中雨', icon: '🌧️' },
  })
})

test('晚上的晴天顯示月亮', () => {
  const data = openMeteoData()
  data.current.is_day = 0
  assert.deepEqual(parseOpenMeteo(data).condition, { text: '晴', icon: '🌙' })
  const { current, forecast } = openWeatherData({ now: NOW, offset: 0 })
  current.weather = [{ id: 800, icon: '01n' }]
  assert.equal(parseOpenWeather(current, forecast).condition.icon, '🌙')
})

test('天氣代碼：官方列出的代碼都有對應的文字', () => {
  const openWeather = [
    ...[200, 201, 202, 210, 211, 212, 221, 230, 231, 232],
    ...[300, 301, 302, 310, 311, 312, 313, 314, 321],
    ...[500, 501, 502, 503, 504, 511, 520, 521, 522, 531],
    ...[600, 601, 602, 611, 612, 613, 615, 616, 620, 621, 622],
    ...[701, 711, 721, 731, 741, 751, 761, 762, 771, 781, 800, 801, 802, 803, 804],
  ]
  for (const id of openWeather) assert.ok(openWeatherText(id), `OpenWeather ${id}`)
  const wmo = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77]
  for (const code of [...wmo, 80, 81, 82, 85, 86, 95, 96, 97, 99]) {
    assert.ok(wmoText(code), `WMO ${code}`)
  }
  assert.equal(openWeatherText(999), null)
  assert.equal(wmoText(undefined), null)
})

test('沒有溫度的資料當作抓取失敗；不認得的天氣代碼仍然顯示溫度', () => {
  assert.throws(() => parseOpenMeteo({}), /格式不對/)
  assert.throws(() => parseOpenWeather({ dt: 1 }, {}), /格式不對/)
  const data = openMeteoData()
  data.current.weather_code = 1234
  const weather = parseOpenMeteo(data)
  assert.equal(weather.condition.text, '')
  assert.match(weatherSummary(weather, place), /^東京天氣：14°，體感 13°/)
})

test('天氣卡片：地名、當地時間、目前天氣、未來 4 天與資料來源', () => {
  const card = templateWeather(parseOpenMeteo(openMeteoData()), place, query, NOW)
  const text = allText(card)
  for (const part of [
    '當地時間 12/24 週四 12:15',
    '東京',
    '日本',
    '14°',
    '☀️ 晴',
    '體感 13°',
    '未來 12 小時最高 40%',
    '時速 14 公里',
    '未來 4 天',
    '12/25 五',
    '4～7°',
    '12/28 一',
    '天氣資料：Open-Meteo.com',
  ]) {
    assert.ok(text.includes(part), part)
  }
  // 今天不列在未來幾天裡；內建的城市不用標示 OpenStreetMap
  assert.ok(!text.includes('12/24 四'))
  assert.ok(!text.includes('OpenStreetMap'))
  const fromMap = templateWeather(
    parseOpenMeteo(openMeteoData()),
    { ...place, osm: true },
    query,
    NOW,
  )
  assert.match(allText(fromMap), /地點資料 © OpenStreetMap 貢獻者/)
})

test('天氣卡片：文字都看得清楚，下方的按鈕是重新整理與查其他地方', () => {
  const card = templateWeather(parseOpenMeteo(openMeteoData()), place, query, NOW)
  // 卡片內容都在白底上；標頭與按鈕的白字在漸層的中間色到結束色
  const colors = JSON.stringify(card.body).match(/#[0-9A-F]{6}/gi)
  assert.ok(colors.length > 8)
  for (const color of colors) assert.ok(contrast(color, '#FFFFFF') >= 4.5, color)
  const { centerColor, endColor } = card.header.background
  for (const color of [centerColor, endColor]) assert.ok(contrast('#FFFFFF', color) >= 4.5, color)

  const [refresh, other] = card.footer.contents
  assert.equal(parseRefresh(refresh.action.data).action, 'weather')
  assert.equal(other.action.text, '查詢天氣')
  assert.deepEqual(other.background, card.header.background)
})

test('天氣卡片：快取跨過當地的午夜時，已經變成今天的那一天不再列為未來', () => {
  const weather = parseOpenMeteo(openMeteoData())
  const text = allText(templateWeather(weather, place, query, NOW + 12 * 60 * 60 * 1000))
  assert.match(text, /當地時間 12\/25 週五 00:15/)
  assert.match(text, /未來 3 天/)
})

test('天氣卡片：零下的溫度與 -0 度', () => {
  const data = openMeteoData()
  Object.assign(data.current, { temperature_2m: -0.4, apparent_temperature: -5.6 })
  data.daily.temperature_2m_min[1] = -3.4
  const text = allText(templateWeather(parseOpenMeteo(data), place, query, NOW))
  assert.match(text, /^0°$/m)
  assert.match(text, /體感 -6°/)
  assert.match(text, /-3～7°/)
})

test('重新整理按鈕：帶著地名，資料不超過 LINE 的 300 字', () => {
  const { location } = parseRefresh(refreshAction('weather', query, 'a').data)
  assert.equal(location.name, '東京')
  assert.equal(location.area, '日本')
  assert.equal(location.osm, false)

  const long = refreshAction(
    'weather',
    {
      latitude: -89.123456,
      longitude: -179.123456,
      name: '很長的地名'.repeat(10),
      area: '很長的行政區'.repeat(10),
      osm: true,
    },
    'a',
  )
  assert.ok(long.data.length <= 300, String(long.data.length))
  assert.equal(parseRefresh(long.data).location.osm, true)
  // 其他查詢不帶地名
  const bus = refreshAction('bus', query, 'a').data
  assert.ok(!bus.includes('name='))
  assert.equal(parseRefresh(bus).location.name, undefined)
})
