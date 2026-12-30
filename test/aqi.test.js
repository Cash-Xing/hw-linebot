// 空氣品質指標 AQI 的換算（環境部 2025 年起的對照表）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realtimeAqi, subIndex } from '../utils/aqi.js'

const NOW = Date.UTC(2026, 11, 30, 8, 20)
const HOUR = 60 * 60 * 1000
const CLEAN = { pm25: 5, pm10: 10, o3: 40, no2: 10, so2: 5, co: 200 }
// 最近 count 小時，每小時一筆；change 依「幾小時前」改數值
const hourly = (count, change = () => ({})) => {
  return Array.from({ length: count }, (_, i) => ({
    at: NOW - 20 * 60 * 1000 - i * HOUR,
    ...CLEAN,
    ...change(i),
  }))
}

test('每一級的上下限和環境部的表相同', () => {
  const cases = [
    ['pm25', 0, 0],
    ['pm25', 12.4, 50],
    ['pm25', 12.5, 51],
    ['pm25', 30.4, 100],
    ['pm25', 30.5, 101],
    ['pm25', 50.4, 150],
    ['pm25', 125.4, 200],
    ['pm25', 500.4, 500],
    ['pm25', 900, 500],
    ['pm10', 30, 50],
    ['pm10', 31, 51],
    ['pm10', 190, 150],
    ['o3Avg', 0.055, 51],
    ['o3Avg', 0.085, 150],
    ['o3', 0.1, null],
    ['o3', 0.101, 101],
    ['o3', 0.604, 500],
    ['co', 9.4, 100],
    ['so2', 9, 51],
    ['so2', 9999, 200],
    ['no2', 100, 100],
    ['no2', 101, 101],
    ['pm25', null, null],
    ['pm25', -1, null],
  ]
  for (const [name, value, expected] of cases) {
    assert.equal(subIndex(name, value), expected, `${name} ${value}`)
  }
})

test('PM2.5：前 12 小時與前 4 小時的平均各一半', () => {
  // 最近 4 小時 50、之前 20：12 小時平均 30、4 小時平均 50 → 40 → AQI 124
  const aqi = realtimeAqi(
    hourly(12, (i) => ({ pm25: i < 4 ? 50 : 20 })),
    NOW,
  )
  assert.deepEqual(aqi, { value: 124, text: '對敏感族群不健康', icon: '🟠' })
})

test('取最高的污染物；氣體從 μg/m³ 換算成 ppb', () => {
  assert.equal(realtimeAqi(hourly(12), NOW).text, '良好')
  // 二氧化氮 207 μg/m³ 約 110 ppb
  const no2 = realtimeAqi(
    hourly(12, (i) => (i === 0 ? { no2: 207 } : {})),
    NOW,
  )
  assert.equal(no2.value, subIndex('no2', 110))
  assert.equal(no2.text, '對敏感族群不健康')
})

test('資料不夠、太舊或沒有資料：不顯示 AQI', () => {
  assert.equal(realtimeAqi([], NOW), null)
  assert.equal(realtimeAqi(hourly(5), NOW), null)
  assert.ok(realtimeAqi(hourly(6), NOW))
  assert.equal(realtimeAqi(hourly(12), NOW + 4 * HOUR), null)
  assert.equal(
    realtimeAqi(
      hourly(12, () => ({ pm25: undefined })),
      NOW,
    ),
    null,
  )
})
