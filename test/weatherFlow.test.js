// 查天氣的完整流程：從收到的文字到回覆的卡片；天氣與地名都用假的回應
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { allText, buttonsOf, cardsOf, fakeApis, httpError, offline } from './helpers/fakeApis.js'
import { airData, openMeteoData, openWeatherData } from './helpers/weatherData.js'

process.env.OPENWEATHER_API_KEY = 'test-key'

const osm = (name, country, latitude, longitude, importance, extra = {}) => ({
  lat: String(latitude),
  lon: String(longitude),
  name,
  display_name: name,
  addresstype: 'city',
  address: { country_code: country, ...extra.address },
  namedetails: { name, ...extra.names },
  importance,
})
// 台灣的地點（countrycodes=tw）與全世界的地點分開準備
const TAIWAN = {
  板橋: [
    osm('板橋', 'tw', 25.0151, 121.4646, 0.44, { address: { city: '新北市', suburb: '板橋區' } }),
  ],
  // 名稱對不上，不能用
  鹿特丹: [osm('鹿特丹酒吧', 'tw', 25.03, 121.55, 0.0001)],
}
const WORLD = {
  鹿特丹: [osm('鹿特丹', 'nl', 51.92, 4.48, 0.73)],
  劍橋: [
    osm('剑桥', 'gb', 52.2, 0.14, 0.7, { names: { 'name:zh-Hant': '劍橋' } }),
    osm('劍橋', 'us', 42.37, -71.1, 0.67),
  ],
  // 只有幾個字相同的地點：知名度低的不採用，高的顯示地圖上的名稱
  不存在的瀑布: [osm('内华达瀑布', 'us', 37.7, -119.5, 0.37)],
  布萊頓: [osm('布莱顿', 'gb', 50.82, -0.14, 0.65)],
}
let openWeather = () => openWeatherData()
let air = () => airData()
let openMeteo = () => openMeteoData()
const asked = []
const requests = fakeApis({
  'nominatim.openstreetmap.org': ({ params }) => {
    if (params.q === '壞掉') throw new Error('連線逾時（測試）')
    return (params.countrycodes === 'tw' ? TAIWAN : WORLD)[params.q] ?? []
  },
  'openweathermap.org/data/2.5/weather': (options) => {
    asked.push(options.params)
    return openWeather().current
  },
  'openweathermap.org/data/2.5/air_pollution/history': () => air(),
  'openweathermap.org/data/2.5/forecast': () => openWeather().forecast,
  'api.open-meteo.com': (options) => {
    asked.push(options.params)
    return openMeteo()
  },
})
const errors = mock.method(console, 'error', () => {})
for (const method of ['log', 'warn']) mock.method(console, method, () => {})
const { handleEvent, prompts } = await import('../router.js')
const { lastLocation } = await import('../utils/locationRequest.js')
const { sourceStatus } = await import('../utils/sourceStatus.js')

let users = 0
const newUser = () => `U-weather-${++users}`
const send = async (userId, fields, sourceType = 'user') => {
  const replies = []
  await handleEvent({
    source: { type: sourceType, userId },
    ...fields,
    reply: async (message) => replies.push(message),
    showLoading: async () => {},
  })
  return replies
}
const sendText = (userId, text, sourceType) => {
  return send(userId, { type: 'message', message: { type: 'text', text } }, sourceType)
}
const called = (host) => requests.filter((url) => url.includes(host)).length

test('「東京天氣」：內建的城市直接查，不用問 OpenStreetMap', async () => {
  const user = newUser()
  const [reply, ...others] = await sendText(user, '東京天氣')
  assert.equal(others.length, 0)
  assert.match(reply.altText, /^東京天氣：晴 14°/)
  assert.match(allText(cardsOf(reply)[0]), /日本[\s\S]*天氣資料：OpenWeather/)
  assert.equal(called('nominatim'), 0)
  assert.equal(called('open-meteo'), 0)
  assert.equal(asked.at(-1).appid, 'test-key')
  // 查別的地方的天氣，不能變成停車場、公車「用上次的位置」
  assert.equal(lastLocation(user), null)
})

test('空氣品質：顯示 AQI 並說明是推算的；抓不到時天氣照常顯示', async () => {
  const [reply] = await sendText(newUser(), '曼谷天氣')
  const text = allText(cardsOf(reply)[0])
  assert.match(text, /🟡 AQI 約 72・普通/)
  assert.match(text, /不是測站實測值/)
  air = () => {
    throw httpError(500)
  }
  const [without] = await sendText(newUser(), '巴黎天氣')
  air = () => airData()
  assert.match(allText(cardsOf(without)[0]), /天氣資料：OpenWeather/)
  assert.doesNotMatch(allText(cardsOf(without)[0]), /AQI/)
  // 空氣品質抓不到，不會讓天氣改用備援
  assert.equal(sourceStatus()['OpenWeather 天氣'].state, '正常')
  assert.equal(sourceStatus()['OpenWeather 空氣品質'].state, '抓不到')
})

test('10 分鐘內查同一個地方：用快取，不重抓', async () => {
  const before = requests.length
  await sendText(newUser(), '天氣 東京')
  assert.equal(requests.length, before)
})

test('台灣的地點與國外的地點', async () => {
  const [local] = await sendText(newUser(), '板橋的天氣')
  assert.match(allText(cardsOf(local)[0]), /板橋\n[\s\S]*新北市板橋區[\s\S]*OpenStreetMap/)
  const [foreign] = await sendText(newUser(), '鹿特丹天氣')
  assert.match(allText(cardsOf(foreign)[0]), /鹿特丹\n[\s\S]*荷蘭/)
  assert.equal(asked.at(-1).lat, 51.92)
})

test('同名的城市：列出來選，點了直接看那裡的天氣', async () => {
  const user = newUser()
  const [choice] = await sendText(user, '劍橋天氣')
  assert.match(choice.text, /1\. 劍橋（英國）\n2\. 劍橋（美國）/)
  assert.deepEqual(buttonsOf(choice), ['1. 劍橋・英國', '2. 劍橋・美國', '傳送位置'])
  const { data, displayText } = choice.quickReply.items[1].action
  assert.equal(displayText, '查詢「劍橋（美國）」的天氣')
  const [reply] = await send(user, { type: 'postback', postback: { data } })
  assert.match(allText(cardsOf(reply)[0]), /劍橋\n[\s\S]*美國/)
})

test('地圖上找到的名稱對不上：不熱門的當作找不到，熱門的顯示地圖上的名稱', async () => {
  const [missing] = await sendText(newUser(), '不存在的瀑布天氣')
  assert.match(missing.text, /^找不到「不存在的瀑布」這個地方，請輸入城市名稱/)
  const [found] = await sendText(newUser(), '布萊頓天氣')
  assert.match(found.altText, /^布莱顿天氣/)
})

test('大國的範圍太大：請使用者輸入城市，之後打的字當作城市', async () => {
  const user = newUser()
  const before = called('nominatim')
  const [asking] = await sendText(user, '美國天氣')
  assert.match(asking.text, /^找不到「美國」/)
  assert.equal(called('nominatim'), before)
  const [reply] = await sendText(user, '紐約')
  assert.match(reply.altText, /^紐約天氣/)
})

test('「查詢天氣」：請使用者傳位置，傳來位置就查，顯示縣市名稱', async () => {
  const user = newUser()
  const [asking] = await sendText(user, '查詢天氣')
  assert.equal(asking.text, prompts.weather)
  const location = { type: 'location', latitude: 25.0339, longitude: 121.5645 }
  const [reply] = await send(user, {
    type: 'message',
    message: { ...location, address: '110台灣台北市信義區' },
  })
  assert.match(reply.altText, /^臺北市天氣/)
  // 送出去的座標只到小數點後 2 位
  assert.equal(asked.at(-1).lat, 25.03)
  assert.equal(asked.at(-1).lon, 121.56)

  await sendText(user, '查詢天氣')
  const abroad = {
    type: 'location',
    latitude: 48.8584,
    longitude: 2.2945,
    address: 'Paris, France',
  }
  const [other] = await send(user, { type: 'message', message: abroad })
  assert.match(other.altText, /^你選的位置天氣/)
})

test('地名查詢服務出錯：請使用者傳位置', async () => {
  const [reply] = await sendText(newUser(), '壞掉 天氣')
  assert.equal(reply.text, '地名查詢暫時無法使用，請傳送你的位置')
})

test('群組裡聊到天氣：有說地名才回覆', async () => {
  for (const text of ['今天天氣如何', '天氣', '今天天氣真好', '天氣好熱']) {
    assert.deepEqual(await sendText(newUser(), text, 'group'), [], text)
  }
  assert.equal((await sendText(newUser(), '大阪天氣', 'group')).length, 1)
  assert.equal((await sendText(newUser(), '查詢天氣', 'group')).length, 1)
})

test('OpenWeather 抓不到：改用 Open-Meteo，接下來幾分鐘不再試；金鑰不會寫進紀錄', async () => {
  openWeather = () => {
    throw httpError(401)
  }
  const [reply] = await sendText(newUser(), '倫敦天氣')
  assert.match(allText(cardsOf(reply)[0]), /天氣資料：Open-Meteo\.com/)
  const status = sourceStatus()['OpenWeather 天氣']
  assert.equal(status.state, '抓不到')
  assert.equal(status.lastError.message, 'Request failed with status code 401')
  assert.ok(!JSON.stringify(errors.mock.calls.map((call) => call.arguments)).includes('test-key'))

  const before = called('openweathermap')
  await sendText(newUser(), '首爾天氣')
  assert.equal(called('openweathermap'), before)
})

test('兩個來源都抓不到：說明原因，附「再查一次」按鈕', async () => {
  openMeteo = offline
  const [reply] = await sendText(newUser(), '雪梨天氣')
  assert.equal(reply.text, '天氣資料暫時無法取得，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
  assert.match(decodeURIComponent(reply.quickReply.items[0].action.data), /name=雪梨&area=澳洲/)
})
