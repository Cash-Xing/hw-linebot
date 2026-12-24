import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countryName, findCity, isCountry } from '../utils/cities.js'

const nameOf = (text) => findCity(text)?.name

test('常用城市：各種寫法都找得到', () => {
  for (const text of ['台北', '臺北', '臺北市', '台北市']) assert.equal(nameOf(text), '台北', text)
  for (const text of ['東京', '日本東京', '日本 東京']) assert.equal(nameOf(text), '東京', text)
  assert.equal(nameOf('巴里島'), '峇里島')
  assert.equal(nameOf('京都市'), '京都')
  assert.equal(findCity('西雅圖塔科馬'), null)
})

test('範圍大的地方用代表城市，並寫出是哪個城市', () => {
  assert.deepEqual(findCity('北海道'), {
    name: '北海道・札幌',
    area: '日本',
    latitude: 43.07,
    longitude: 141.35,
  })
  assert.equal(findCity('冰島').name, '冰島・雷克雅維克')
  assert.equal(findCity('冰島').area, '')
  assert.equal(findCity('香港').area, '')
})

test('國家：天氣差很多的大國不當成城市', () => {
  for (const text of ['美國', '中國', '澳洲', '加拿大', '俄羅斯', '越南']) {
    assert.equal(isCountry(text), true, text)
    assert.equal(findCity(text), null, text)
  }
  for (const text of ['東京', '加州', '台北101']) assert.equal(isCountry(text), false, text)
  assert.equal(countryName('us'), '美國')
  assert.equal(countryName('HK'), '香港')
  assert.equal(countryName(undefined), '')
})
