import { test } from 'node:test'
import assert from 'node:assert/strict'
import { districtOf, pickPlaces } from '../utils/geocode.js'

const place = (name, district, latitude, longitude, importance = 0) => {
  return {
    name,
    district,
    label: `${name}（臺北市${district}）`,
    latitude,
    longitude,
    importance,
  }
}

test('同名的不同地點都列出來，1 公里內或名稱與行政區相同的算同一個', () => {
  const picked = pickPlaces([
    place('新光三越', '士林區', 25.1177, 121.534),
    place('新光三越', '士林區', 25.1172, 121.5339),
    place('新光三越', '大安區', 25.0413, 121.5421),
    place('中正路', '士林區', 25.0962, 121.5301),
    // 同一條路的另一段，2 公里外
    place('中正路', '士林區', 25.0869, 121.5105),
  ])
  assert.deepEqual(
    picked.map((value) => value.label),
    ['新光三越（臺北市士林區）', '新光三越（臺北市大安區）', '中正路（臺北市士林區）'],
  )
})

test('知名度不到第一個一半的地點不列出，最多 4 個', () => {
  const picked = pickPlaces([
    place('公館', '大安區', 25.0149, 121.5343, 0.373),
    place('公館', '壯圍鄉', 24.7353, 121.8165, 0.147),
  ])
  assert.equal(picked.length, 1)
  const many = Array.from({ length: 6 }, (_, i) => place(`店${i}`, '大安區', 25 + i * 0.1, 121.5))
  assert.equal(pickPlaces(many).length, 4)
  assert.deepEqual(pickPlaces([]), [])
})

test('行政區：取「區、鄉、鎮、市」那一層，不取「里」', () => {
  assert.equal(districtOf({ suburb: '士林區', city: '臺北市' }), '士林區')
  assert.equal(districtOf({ suburb: '武陵里', town: '桃園區', city: '桃園市' }), '桃園區')
  assert.equal(districtOf({ town: '壯圍鄉', county: '宜蘭縣' }), '壯圍鄉')
  assert.equal(districtOf({ city: '臺北市' }), '')
  assert.equal(districtOf(undefined), '')
})
