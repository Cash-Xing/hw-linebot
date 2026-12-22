import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickStops } from '../utils/stopOrder.js'

const stop = (name, distance, count, listed = count) => ({
  name,
  distance,
  count,
  buses: Array.from({ length: listed }, (_, i) => ({ route: `${i}` })),
})

test('有班車在路上的站牌排前面，同一類照距離', () => {
  const stops = [
    stop('轉運站月台A（沒有資料）', 0.05, 0, 0),
    stop('轉運站月台B（末班已過）', 0.06, 0, 2),
    stop('文化路', 0.3, 2),
    stop('縣民大道', 0.2, 1),
    stop('府中站', 0.8, 5),
  ]
  assert.deepEqual(
    pickStops(stops, 5).map((value) => value.name),
    ['縣民大道', '文化路', '府中站', '轉運站月台B（末班已過）', '轉運站月台A（沒有資料）'],
  )
  assert.deepEqual(
    pickStops(stops, 2).map((value) => value.name),
    ['縣民大道', '文化路'],
  )
})

test('都沒有班車在路上時（例如清晨），照距離', () => {
  const stops = [stop('遠', 0.9, 0, 3), stop('近', 0.1, 0, 3)]
  assert.deepEqual(
    pickStops(stops, 5).map((value) => value.name),
    ['近', '遠'],
  )
  // 不改動原本的陣列
  assert.equal(stops[0].name, '遠')
})
