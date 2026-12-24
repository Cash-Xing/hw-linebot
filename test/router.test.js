// 收到 LINE 事件後的分派：文字、位置、按鈕、加入好友各自交給哪個查詢
// 資料來源一律抓不到（這裡只看分派，查詢本身的內容由其他測試檢查）；地名查詢用假的 OpenStreetMap 回應
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { allText, fakeApis } from './helpers/fakeApis.js'

// 假的地名查詢：q 對應到的地點；沒有的回傳空陣列，「壞掉」丟出錯誤（服務出錯）
const osmPlace = (name, lat, lon, district) => ({
  lat: String(lat),
  lon: String(lon),
  name,
  display_name: `${name}, ${district}, 臺北市`,
  address: { city: '臺北市', suburb: district },
  importance: 0.5,
})
const PLACES = {
  台北101: [osmPlace('台北101', 25.0339, 121.5645, '信義區')],
  台北車站: [osmPlace('台北車站', 25.0478, 121.517, '中正區')],
  西門町: [osmPlace('西門町', 25.0422, 121.5079, '萬華區')],
  板橋車站: [osmPlace('板橋車站', 25.0136, 121.4625, '板橋區')],
  // 好幾家分店：列出來讓使用者選
  新光三越: [
    osmPlace('新光三越', 25.0365, 121.5665, '信義區'),
    osmPlace('新光三越', 25.0925, 121.5245, '士林區'),
  ],
}
fakeApis({
  'nominatim.openstreetmap.org': ({ params }) => {
    if (params.q === '壞掉') throw new Error('連線逾時（測試）')
    return PLACES[params.q] ?? []
  },
})
// 資料抓不到的紀錄不印出來
for (const method of ['log', 'warn', 'error']) mock.method(console, method, () => {})
const { handleEvent, prompts } = await import('../router.js')
const { lastLocation } = await import('../utils/locationRequest.js')
const { refreshAction, routeAction } = await import('../utils/refresh.js')
const { sourceStatus } = await import('../utils/sourceStatus.js')

// 每個測試用不同的使用者，等待傳位置、上次的位置這些狀態才不會互相影響
let users = 0
const newUser = () => `U-router-${++users}`

// 送出一個事件，等處理完，回傳回覆的內容與顯示載入中動畫的次數
const send = async (userId, fields, sourceType = 'user') => {
  const replies = []
  let loadings = 0
  await handleEvent({
    replyToken: 'token',
    source: { type: sourceType, userId },
    ...fields,
    reply: async (message) => {
      replies.push(message)
      return {}
    },
    showLoading: async () => {
      loadings += 1
    },
  })
  return { replies, loadings }
}
const sendText = (userId, text, sourceType) => {
  return send(userId, { type: 'message', message: { type: 'text', text } }, sourceType)
}
const sendLocation = (userId, latitude, longitude, address = '100臺灣臺北市中正區北平西路3號') => {
  return send(userId, {
    type: 'message',
    message: { type: 'location', latitude, longitude, address },
  })
}
const sendPostback = (userId, data) => send(userId, { type: 'postback', postback: { data } })
// 只回覆一則時，回覆的內容
const only = ({ replies }) => {
  assert.equal(replies.length, 1, '只回覆一次')
  return replies[0]
}
const textOf = (message) => (typeof message === 'string' ? message : message.text)
const near = (location, latitude, longitude) => {
  assert.ok(location, '有記住位置')
  assert.ok(
    Math.abs(location.latitude - latitude) < 1e-6 &&
      Math.abs(location.longitude - longitude) < 1e-6,
  )
}

test('圖文選單的指令：請使用者傳位置；傳來位置就查詢，之後再傳位置要先選查詢項目', async () => {
  const user = newUser()
  const asked = only(await sendText(user, '查詢附近汽車停車場'))
  assert.equal(asked.text, prompts.parking)
  assert.ok(asked.quickReply.items.some((item) => item.action.type === 'location'))

  const result = await sendLocation(user, 25.0478, 121.517)
  assert.equal(result.loadings, 1)
  assert.match(allText(only(result)), /停車場/)
  near(lastLocation(user), 25.0478, 121.517)
  assert.equal(lastLocation(user).city, 'Taipei')

  const again = only(await sendLocation(user, 25.0478, 121.517))
  assert.equal(again.text, '請先選擇要查詢的項目，再傳送位置')
})

test('舊名稱的指令也接受：「附近公車」「附近機車停車場」', async () => {
  assert.equal(only(await sendText(newUser(), '附近公車')).text, prompts.bus)
  assert.equal(only(await sendText(newUser(), '附近機車停車場')).text, prompts.motor)
})

test('一句話查詢：「台北101 停車場」直接查台北101 附近', async () => {
  const user = newUser()
  const result = await sendText(user, '台北101 停車場')
  const [note, ...rest] = only(result)
  assert.match(note, /^以「台北101（臺北市信義區）」附近查詢\n地點資料 © OpenStreetMap 貢獻者$/)
  assert.match(allText(rest), /停車場/)
  near(lastLocation(user), 25.0339, 121.5645)
})

test('一句話查詢帶排序：「西門町 便宜的停車場」查詢時用最便宜排序', async () => {
  const reply = only(await sendText(newUser(), '西門町 便宜的停車場'))
  assert.match(JSON.stringify(reply), /sort=cheap/)
})

test('只有關鍵字「公車」：請使用者傳位置，傳來位置就查公車', async () => {
  const user = newUser()
  assert.equal(only(await sendText(user, '公車')).text, prompts.bus)
  assert.match(allText(only(await sendLocation(user, 25.0478, 121.517))), /公車/)
})

test('等待傳位置時打的字當作地名：「我在台北車站」查台北車站附近', async () => {
  const user = newUser()
  await sendText(user, '查詢附近公車')
  const [note] = only(await sendText(user, '我在台北車站'))
  assert.match(note, /^以「台北車站（臺北市中正區）」附近查詢/)
  near(lastLocation(user), 25.0478, 121.517)
})

test('地名有好幾個地點：列出來選，點了直接查詢，之後打的字不再當成地名', async () => {
  const user = newUser()
  await sendText(user, '查詢附近汽車停車場')
  const choice = only(await sendText(user, '新光三越'))
  assert.match(
    choice.text,
    /^「新光三越」找到好幾個地點，要查哪一個？\n1\. 新光三越（臺北市信義區）/,
  )
  const [first, second, location] = choice.quickReply.items.map((item) => item.action)
  assert.equal(first.label, '1. 新光三越・信義區')
  assert.equal(second.label, '2. 新光三越・士林區')
  assert.equal(location.type, 'location')

  const result = await sendPostback(user, first.data)
  assert.equal(result.loadings, 1)
  assert.match(allText(only(result)), /停車場/)
  near(lastLocation(user), 25.0365, 121.5665)
  // 已經查詢了：打「西門町」不再當成地名，而是問要查什麼
  assert.equal(only(await sendText(user, '西門町')).text, '要查「西門町」附近的什麼？')
})

test('地名查不到、太長、查詢服務出錯：請使用者換個說法或傳位置', async () => {
  const user = newUser()
  await sendText(user, '查詢附近汽車停車場')
  assert.equal(
    only(await sendText(user, '不存在的地方')).text,
    '找不到「不存在的地方」，請換個說法（例如：車站、地標、路名），或傳送你的位置',
  )
  assert.match(only(await sendText(user, '長'.repeat(60))).text, /^地名太長了/)
  assert.equal(only(await sendText(user, '壞掉')).text, '地名查詢暫時無法使用，請傳送你的位置')
  // 仍然在等傳位置：傳來位置就查停車場
  assert.match(allText(only(await sendLocation(user, 25.0478, 121.517))), /停車場/)
})

test('地名查詢服務的狀態記在 /health：出錯時是抓不到，之後查到就恢復正常', async () => {
  const user = newUser()
  await sendText(user, '查詢附近汽車停車場')
  await sendText(user, '壞掉')
  const broken = sourceStatus()['OpenStreetMap 地名查詢']
  assert.equal(broken.state, '抓不到')
  assert.equal(broken.lastError.message, '連線逾時（測試）')
  await sendText(user, '板橋車站')
  assert.equal(sourceStatus()['OpenStreetMap 地名查詢'].state, '正常')
})

test('只輸入路線「307」：沒有上次的位置時請使用者傳位置，有的話直接查', async () => {
  const user = newUser()
  const asked = only(await sendText(user, '307'))
  assert.equal(
    asked.text,
    '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找最近的 307 站牌',
  )
  const first = await sendLocation(user, 25.0478, 121.517)
  assert.equal(first.loadings, 1)
  assert.equal(first.replies.length, 1)

  // 已經有上次的位置：直接用那個位置查，前面說明用的是上次的位置
  const [note] = only(await sendText(user, '307'))
  assert.equal(note, '用你上次查詢的位置，找最近的 307 站牌')
})

test('地名加路線「台北101 307」：查台北101 附近經過 307 的站牌', async () => {
  const user = newUser()
  const [note] = only(await sendText(user, '台北101 307'))
  assert.match(note, /^以「台北101（臺北市信義區）」附近查詢/)
  near(lastLocation(user), 25.0339, 121.5645)
})

test('卡片上的按鈕：重新整理照按鈕裡的位置查詢；點路線看路線詳細', async () => {
  const user = newUser()
  const refresh = refreshAction(
    'bus',
    { latitude: 25.04, longitude: 121.5, city: 'Taipei' },
    'a',
    'b',
  )
  const result = await sendPostback(user, refresh.data)
  assert.equal(result.loadings, 1)
  assert.match(allText(only(result)), /公車/)
  near(lastLocation(user), 25.04, 121.5)

  const route = routeAction({ area: 'tpe', route: '10001', dir: '0', stop: '3072' }, 'a', 'b')
  const detail = await sendPostback(user, route.data)
  assert.equal(detail.loadings, 1)
  assert.equal(detail.replies.length, 1)
  // 看不懂的按鈕資料：不回覆
  assert.deepEqual((await sendPostback(user, 'action=unknown')).replies, [])
})

test('使用說明、加入好友：回覆使用說明', async () => {
  assert.match(only(await sendText(newUser(), '使用說明')).altText, /^使用說明/)
  assert.match(only(await send(newUser(), { type: 'follow' })).altText, /^使用說明/)
})

test('打招呼、看不懂的文字、貼圖：一對一聊天時回覆，群組裡不插話', async () => {
  assert.equal(
    textOf(only(await sendText(newUser(), '謝謝'))),
    '不客氣！要查停車場、公車或天氣時再找我。',
  )
  assert.equal(only(await sendText(newUser(), '西門町')).text, '要查「西門町」附近的什麼？')
  assert.match(only(await sendText(newUser(), 'asdf')).text, /^我可以幫你查附近的停車場和公車/)
  const sticker = { type: 'message', message: { type: 'sticker' } }
  assert.match(only(await send(newUser(), sticker)).text, /^我可以幫你查附近的停車場和公車/)

  for (const text of ['謝謝', '西門町', 'asdf']) {
    assert.deepEqual((await sendText(newUser(), text, 'group')).replies, [])
  }
  assert.deepEqual((await send(newUser(), sticker, 'group')).replies, [])
})

test('「謝謝」不會被當成地名：等待傳位置時也回覆不客氣，仍然可以接著傳位置', async () => {
  const user = newUser()
  await sendText(user, '查詢附近公車')
  assert.equal(
    textOf(only(await sendText(user, '謝謝'))),
    '不客氣！要查停車場、公車或天氣時再找我。',
  )
  assert.match(allText(only(await sendLocation(user, 25.0478, 121.517))), /公車/)
})
