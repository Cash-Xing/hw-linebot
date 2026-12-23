import { test } from 'node:test'
import assert from 'node:assert/strict'
import templateBus from '../templates/bus.js'
import templateParking from '../templates/parking.js'
import templateRoute from '../templates/route.js'
import { parseRefresh } from '../utils/refresh.js'

const location = { latitude: 25.0478, longitude: 121.517, city: 'Taipei' }

// 卡片裡所有的文字與按鈕
const texts = (node) => JSON.stringify(node).match(/"text":"[^"]*"/g) ?? []
const buttons = (node) => {
  const found = []
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      if (value.type === 'button') found.push(value.action)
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

test('看全部路線：列出 30 筆時，卡片仍在 LINE 的 30 KB 上限內', () => {
  const card = templateBus(stop(30), { location: { ...location, stop: '1001234' }, etaAt: 0 })
  assert.ok(Buffer.byteLength(JSON.stringify(card)) < 30 * 1000)
  // 公路客運的代號比較長，還要標示 TDX
  const value = stop(30, { source: 'tdx' })
  const detail = {
    area: 'InterCity',
    route: 'THB1619',
    dir: '0',
    stop: 'THB306088',
    sub: 'THB161901',
  }
  value.buses = value.buses.map((item) => ({ ...item, detail }))
  const intercity = templateBus(value, { location: { ...location, stop: 'THB306088' }, etaAt: 0 })
  assert.ok(Buffer.byteLength(JSON.stringify(intercity)) < 30 * 1000)
})

test('看更多站牌：5 張卡片仍在 LINE 輪播的 50 KB 上限內', () => {
  const value = stop(3, { hidden: 12, routeCount: 15, source: 'tdx' })
  const card = templateBus(value, { location: { ...location, more: true }, etaAt: 0 })
  assert.ok(Buffer.byteLength(JSON.stringify(Array(5).fill(card))) < 50 * 1000)
})

test('公車站牌：每班車有白話提示與「看車子到哪了」，按鈕是「再查一次」「帶我走過去」', () => {
  const card = templateBus(stop(2), { location, etaAt: Date.now() })
  const all = texts(card).join()
  // 站牌在 120 公尺外，步行約 2 分鐘
  assert.match(all, /300[^]*可能趕不上[^]*看車子到哪了[^]*301[^]*看車子到哪了/)
  const [again, walk] = buttons(card)
  assert.equal(again.label, '再查一次')
  assert.equal(walk.label, '帶我走過去')
  assert.match(walk.uri, /destination=25\.014600,121\.534300&travelmode=walking$/)
})

test('公車站牌：沒有班次的路線只顯示原因，沒有提示與「看車子到哪了」', () => {
  const idle = { ...bus(1), seconds: undefined, status: '末班已過', eta: '末班已過' }
  const card = templateBus(stop(0, { buses: [idle] }), { location, etaAt: Date.now() })
  const all = texts(card).join()
  assert.match(all, /末班已過/)
  assert.doesNotMatch(all, /看車子到哪了|趕不上|不用急/)
})

test('路線詳細：車子還在沒有列出來的站時說清楚', () => {
  const params = { area: 'tpe', route: '10001', dir: '0', stop: '3072' }
  const textOf = (rows) => {
    const value = {
      route: '307',
      destination: '撫遠街',
      headline: '',
      at: 0,
      hiddenBefore: 4,
      rows,
    }
    return texts(templateRoute(value, params)).join()
  }
  const before = { name: '西門', eta: '10 分鐘', seconds: 600 }
  const here = { name: '台北車站', eta: '12 分鐘', seconds: 720, isCurrent: true }
  // 後面那一站的車已經過站了，不算
  const after = { name: '善導寺', eta: '1 分鐘', seconds: 60, isAfter: true, hasBus: true }
  assert.match(textOf([before, here, after]), /車子還在更前面（前面還有 4 站）/)
  // 車子在列出來的站，或沒有車在路上：只說前面還有幾站
  assert.match(textOf([{ ...before, hasBus: true }, here]), /⋯ 前面還有 4 站/)
  const idle = { name: '台北車站', eta: '末班已過', status: '末班已過', isCurrent: true }
  assert.match(textOf([idle]), /⋯ 前面還有 4 站/)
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

test('營業狀態的標籤：休息中排在最前面，營業中排在車位後面', () => {
  const pills = (card) => {
    const row = card.body.contents[2].contents
    return row.filter((item) => item.type === 'box').map((item) => item.contents[0].text)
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
  const rows = (card) => card.body.contents.at(-2).contents.map((row) => row.contents)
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
