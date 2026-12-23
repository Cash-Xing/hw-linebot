// 公車查詢：資料抓不到時（臺北市的到站時間連不上、新北市的資料都連不上）
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buttonsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  offline,
  offset,
  taipeiGzip,
} from './helpers/fakeApis.js'

// 抓取失敗會記錄錯誤，測試時不印出來
mock.method(console, 'error', () => {})

const near = offset(100)
fakeApis({
  'GetRoute.gz': () => {
    return taipeiGzip([
      { Id: '10001', nameZh: '307', departureZh: '板橋', destinationZh: '撫遠街' },
    ])
  },
  'GetStop.gz': () => {
    return taipeiGzip([
      {
        Id: '3072',
        stopLocationId: 'L1',
        nameZh: '台北車站(忠孝)',
        address: '忠孝西路',
        latitude: near.lat,
        longitude: near.lng,
        routeId: '10001',
        goBack: '0',
        seqNo: 1,
      },
    ])
  },
  'GetEstimateTime.gz': offline,
  'data.ntpc.gov.tw': offline,
})
const { default: commandBus } = await import('../commands/bus.js')
const { default: commandRoute } = await import('../commands/route.js')

const run = async (command, params) => {
  const event = fakeEvent()
  await command(event, params)
  assert.equal(event.replies.length, 1)
  return event.replies[0]
}

test('到站時間抓不到：說明資料更新中，附上「再查一次」，不顯示錯誤的到站時間', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei' })
  assert.equal(reply.text, '公車到站資料更新中，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
})

test('附近沒有站牌、但新北市的資料抓不到：不說附近沒有站牌', async () => {
  const far = offset(8000)
  const reply = await run(commandBus, { latitude: far.lat, longitude: far.lng, city: 'Taipei' })
  assert.equal(reply.text, '部分公車資料暫時無法取得，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
})

test('看全部路線時站牌找不到、又有資料抓不到：請稍後再試，附上「再查一次」', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', stop: 'L404' })
  assert.equal(reply.text, '部分公車資料暫時無法取得，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
})

test('路線詳細的到站時間抓不到：請稍後再試', async () => {
  const reply = await run(commandRoute, { area: 'tpe', route: '10001', dir: '0', stop: '3072' })
  assert.equal(reply, '路線資料暫時無法取得，請稍後再試')
})
