import { test } from 'node:test'
import assert from 'node:assert/strict'
import templateBus, { etaPill } from '../templates/bus.js'
import templateHelp from '../templates/help.js'
import templateParking from '../templates/parking.js'
import { etaText } from '../utils/busPosition.js'
import { formatTime } from '../utils/format.js'
import { parseRefresh } from '../utils/refresh.js'

const location = { latitude: 25.0478, longitude: 121.517, city: 'Taipei' }

// 卡片裡所有的文字與按鈕
const texts = (node) => JSON.stringify(node).match(/"text":"[^"]*"/g) ?? []
const buttons = (node) => {
  const found = []
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      // 公車卡片下方的按鈕是可以點的區塊（footerButton）
      if (value.type === 'button' || (value.type === 'box' && value.action?.label)) {
        found.push(value.action)
      }
      Object.values(value).forEach(walk)
    }
  }
  walk(node)
  return found
}

const bus = (i) => ({
  route: `${300 + i}`,
  destination: '往 捷運市政府站（松壽路）',
  seconds: 60 * i,
  eta: `${i} 分`,
  detail: { area: 'ntpc', route: `1${i}2345`, dir: '0', stop: '123456', sub: undefined },
})
const stop = (count, extra = {}) => ({
  key: '1001234',
  name: '捷運公館站',
  address: '羅斯福路4段74號(向北)',
  lat: 25.0146,
  lng: 121.5343,
  distance: 0.12,
  count,
  buses: Array.from({ length: count }, (_, i) => bus(i)),
  hidden: 0,
  routeCount: count,
  ...extra,
})

test('公車站牌：路線沒有列完時，多一個「看全部路線」按鈕', () => {
  const card = templateBus(stop(5, { hidden: 12, routeCount: 15 }), { location, etaAt: Date.now() })
  const action = buttons(card).find((value) => value.label === '看全部 15 條路線')
  assert.ok(action)
  assert.equal(parseRefresh(action.data).location.stop, '1001234')
})

test('公車站牌：全部列出、已經在看全部、或指定路線時，不顯示「看全部路線」', () => {
  const has = (card) => buttons(card).some((value) => value.label.startsWith('看全部'))
  assert.equal(has(templateBus(stop(3), { location, etaAt: Date.now() })), false)
  const more = stop(5, { hidden: 12, routeCount: 15 })
  assert.equal(
    has(templateBus(more, { location: { ...location, stop: '1001234' }, etaAt: Date.now() })),
    false,
  )
  assert.equal(
    has(templateBus(more, { location: { ...location, route: '307' }, etaAt: Date.now() })),
    false,
  )
})

// 兩個顏色的對比（WCAG 的算法，一般文字建議 4.5 以上）
const contrast = (a, b) => {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const value = parseInt(hex.slice(i, i + 2), 16) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (light + 0.05) / (dark + 0.05)
}

test('到站時間的標籤：進站中、5 分鐘內、其他、沒有班次的底色都不同，在路上的班次字看得清楚', () => {
  const background = (value) => etaPill(value).backgroundColor
  assert.equal(background({ seconds: 59, eta: '進站中' }), '#D32F2F')
  assert.equal(background({ seconds: 60, eta: '1 分' }), '#FFC107')
  assert.equal(background({ seconds: 300, eta: '5 分' }), '#FFC107')
  assert.equal(background({ seconds: 360, eta: '6 分' }), '#1565C0')
  // 顯示「5 分」的一律是黃色，「6 分」的一律是藍色
  for (let seconds = 270; seconds < 390; seconds += 1) {
    const eta = etaText(seconds)
    assert.equal(
      background({ seconds, eta }),
      eta === '5 分' ? '#FFC107' : '#1565C0',
      `${seconds} 秒`,
    )
  }
  assert.equal(background({ status: '末班已過', eta: '末班已過' }), '#F5F5F5')
  for (const seconds of [30, 180, 600]) {
    const pill = etaPill({ seconds, eta: '' })
    assert.ok(contrast(pill.contents[0].color, pill.backgroundColor) >= 4.5)
  }
})

test('公車站牌：每列的到站標籤一樣寬，路線與方向才會對齊', () => {
  const buses = [
    { ...bus(0), seconds: 30, eta: '進站中' },
    { ...bus(1), seconds: 8160, eta: '136 分' },
    { route: '265', destination: '往 土城', status: '末班已過', eta: '末班已過' },
  ]
  const card = templateBus(stop(3, { buses }), { location, etaAt: 0 })
  const rows = card.body.contents.filter((node) => node.contents?.length === 3)
  assert.equal(rows.length, 3)
  assert.deepEqual([...new Set(rows.map((row) => row.contents[2].width))], ['64px'])
  // 列與列之間都有細線
  assert.equal(card.body.contents.filter((node) => node.type === 'separator').length, 4)
})

test('公車站牌：卡片白底上的文字，對比都在 4.5 以上', () => {
  const buses = [
    bus(1),
    { route: '265', destination: '往 土城', status: '末班已過', eta: '末班已過' },
  ]
  const card = templateBus(stop(2, { buses, hidden: 3, routeCount: 5 }), { location, etaAt: 0 })
  const colors = []
  const walk = (node) => {
    // 有自己底色的區塊（到站標籤）另外檢查
    if (node.backgroundColor) return
    if (node.type === 'text' || node.type === 'button') colors.push(node.color)
    node.contents?.forEach(walk)
  }
  walk(card.body)
  assert.ok(colors.length > 8)
  for (const color of colors) assert.ok(contrast(color, '#FFFFFF') >= 4.5, color)
  const ended = etaPill(buses[1])
  assert.ok(contrast(ended.contents[0].color, ended.backgroundColor) >= 4.5)
})

test('公車站牌：標頭與「重新整理」用同一個漸層，兩個按鈕一樣高', () => {
  const card = templateBus(stop(3), { location, etaAt: 0 })
  const [place, refresh] = card.footer.contents
  assert.equal(place.action.label, '站牌位置')
  assert.equal(refresh.action.label, '重新整理')
  assert.equal(parseRefresh(refresh.action.data).action, 'bus')
  assert.equal(place.height, refresh.height)
  assert.deepEqual(refresh.background, card.header.background)
  // 文字所在的那一段（中間色到結束色），白字的對比都在 3.5 以上
  const { centerColor, endColor } = refresh.background
  for (const color of [centerColor, endColor]) assert.ok(contrast('#FFFFFF', color) >= 3.5, color)
})

test('公車站牌：地址自己一行，班車數放在清單的標題列', () => {
  const card = templateBus(stop(3), { location, etaAt: 0 })
  assert.ok(texts(card).includes('"text":"羅斯福路4段74號(向北)"'))
  assert.ok(texts(card).includes('"text":"共 3 班車在路上"'))
  const empty = templateBus(stop(0), { location, etaAt: 0 })
  assert.ok(texts(empty).includes('"text":"目前沒有這個站牌的到站資訊"'))
  assert.doesNotMatch(JSON.stringify(empty), /班車在路上|點路線看詳細/)
})

test('看全部路線：列出 30 筆時，卡片仍在 LINE 的 30 KB 上限內', () => {
  const card = templateBus(stop(30), { location: { ...location, stop: '1001234' }, etaAt: 0 })
  // 上限是 30 KB，留 2 KB 給比較長的路線名稱
  assert.ok(Buffer.byteLength(JSON.stringify(card)) < 28 * 1024)
})

const place = (extra = {}) => ({
  id: 'TPE0001',
  name: '府前廣場地下停車場',
  address: '臺北市信義區松壽路1號',
  payment: '計時：小型車40元/時。計次：機車20元/次，隔日另計。',
  hours: '07:00:00-23:00:00',
  charging: false,
  lat: 25.0375,
  lng: 121.5637,
  distance: 0.3,
  available: 120,
  total: 300,
  spacesAt: Date.now(),
  ...extra,
})

test('機車停車場：標題、機車的收費、重新整理按鈕', () => {
  const card = templateParking(place(), location, 'motor')
  const all = texts(card).join()
  assert.match(all, /機車停車場/)
  assert.match(all, /20 元\/次/)
  const refresh = buttons(card).find((value) => value.label === '重新整理')
  assert.equal(parseRefresh(refresh.data).action, 'motor')
})

test('停車場：排版和公車卡片一樣，地址在名稱下面、每一列用細線隔開、按鈕用標頭的漸層', () => {
  const at = Date.now()
  const card = templateParking(place({ spacesAt: at }), location)
  const [name, address, heading] = card.body.contents
  assert.equal(name.text, '府前廣場地下停車場')
  assert.equal(address.text, '臺北市信義區松壽路1號')
  assert.deepEqual(
    heading.contents.map((node) => node.text),
    ['剩餘車位', `車位更新於 ${formatTime(at)}`],
  )
  // 剩餘車位、收費、營業三列，上下都有線
  assert.equal(card.body.contents.filter((node) => node.type === 'separator').length, 4)
  const [refresh, go] = card.footer.contents
  assert.equal(parseRefresh(refresh.action.data).action, 'parking')
  assert.equal(go.action.label, '開始導航')
  assert.match(go.action.uri, /^https:\/\/www\.google\.com\/maps\/dir\//)
  assert.equal(refresh.height, go.height)
  assert.deepEqual(go.background, card.header.background)
  for (const color of [go.background.centerColor, go.background.endColor]) {
    assert.ok(contrast('#FFFFFF', color) >= 4.5, color)
  }
})

test('車位狀態的標籤：充足、剩不多、已滿是實色底，字看得清楚；空位數字在白底上不會用到標籤的白字', () => {
  const statusOf = (available) => {
    const [spaces, pill] = templateParking(place({ available }), location).body.contents.find(
      (node) => node.layout === 'vertical',
    ).contents[0].contents
    return { number: spaces.contents?.[0].color, pill }
  }
  for (const [available, text, background] of [
    [120, '車位充足', '#2E7D32'],
    [3, '剩不多', '#FFC107'],
    [0, '已滿', '#D32F2F'],
    [null, '無即時資料', '#EEEEEE'],
  ]) {
    const { number, pill } = statusOf(available)
    assert.equal(pill.contents[0].text, text)
    assert.equal(pill.backgroundColor, background)
    assert.ok(contrast(pill.contents[0].color, background) >= 4.5, text)
    // 空位數字是大字，對比 3 以上就看得清楚
    if (available !== null) assert.ok(contrast(number, '#FFFFFF') >= 3, text)
  }
})

test('使用說明：範例點了送出同樣的文字，下方是停車場、公車與天氣的漸層按鈕，文字都看得清楚', () => {
  const card = templateHelp().contents
  const actions = buttons(card)
  assert.deepEqual(
    actions.map((action) => action.text),
    [
      ...['台北101 停車場', '西門町 機車停車場', '台北車站 公車', '台北101 307', '307', '紅25'],
      ...['台北天氣', '東京天氣'],
      ...['查詢附近汽車停車場', '查詢附近公車', '查詢天氣'],
    ],
  )
  const [parking, bus, weather] = card.footer.contents
  assert.deepEqual(parking.background, card.header.background)
  // 三個按鈕的顏色都不一樣，高度一樣
  const looks = [parking, bus, weather].map(({ background }) => JSON.stringify(background))
  assert.equal(new Set(looks).size, 3)
  assert.equal(parking.height, bus.height)
  assert.equal(weather.height, bus.height)
  // 卡片內容都在白底上
  const colors = JSON.stringify(card.body).match(/#[0-9A-F]{6}/gi)
  assert.ok(colors.length > 8)
  for (const color of colors) assert.ok(contrast(color, '#FFFFFF') >= 4.5, color)
})

test('停車場：沒有地址時不留空白的一行，沒有即時車位時不顯示更新時間', () => {
  const card = templateParking(place({ address: '', available: null, spacesAt: null }), location)
  assert.equal(card.body.contents[1].contents[0].text, '剩餘車位')
  assert.equal(card.body.contents[1].contents.length, 1)
  assert.match(texts(card).join(), /共 300 格・這座停車場沒有提供即時車位.*無即時資料/)
})

test('營業狀態的標籤：休息中排在最前面，營業中排在車位後面', () => {
  // 卡片內容裡的標籤，由上到下、由左到右
  const pills = (node) => {
    if (node.cornerRadius === 'xxl') return [node.contents[0].text]
    return (node.body ?? node).contents?.flatMap(pills) ?? []
  }
  const closed = { state: 'closed', opensAt: '07:00', closesAt: '23:00' }
  assert.deepEqual(pills(templateParking(place({ open: closed }), location)), [
    '休息中・07:00 開',
    '車位充足',
  ])
  const closing = { state: 'closing', opensAt: '07:00', closesAt: '23:00' }
  assert.deepEqual(pills(templateParking(place({ open: closing }), location)), [
    '車位充足',
    '營業到 23:00',
  ])
  assert.deepEqual(pills(templateParking(place({ open: null }), location)), ['車位充足'])
})

test('估算停車費：汽車停車場多一列「估算」，機車停車場沒有', () => {
  const rows = (card) =>
    card.body.contents.filter((node) => node.layout === 'baseline').map((row) => row.contents)
  const findRow = (card, label) => rows(card).find(([first]) => first.text === label)?.[1].text
  const query = { ...location, hours: 2 }
  assert.equal(findRow(templateParking(place(), query), '估算'), '停 2 小時：約 80 元')
  assert.equal(
    findRow(templateParking(place({ payment: '小型車月租3000元;' }), query), '估算'),
    '停 2 小時：無法估算',
  )
  assert.equal(findRow(templateParking(place(), location), '估算'), undefined)
  assert.equal(findRow(templateParking(place(), query, 'motor'), '估算'), undefined)
})
