import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEntrances, parseParks, parseUpdateTime } from '../utils/parkXml.js'

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<DATA>
  <UPDATETIME>Mon Dec 21 23:30:00 CST 2026</UPDATETIME>
  <PARK>
    <ID>TPE0001</ID>
    <NAME>A&amp;B 停車場</NAME>
    <TOTALCAR>17</TOTALCAR>
    <FareInfo/>
  </PARK>
  <PARK>
    <ID>TPE0002</ID>
    <NAME> 第二座 &#x41; </NAME>
  </PARK>
</DATA>`

test('只抓需要的欄位，並還原特殊字元', () => {
  assert.deepEqual(parseParks(xml, ['ID', 'NAME', 'TOTALCAR']), [
    { ID: 'TPE0001', NAME: 'A&B 停車場', TOTALCAR: '17' },
    { ID: 'TPE0002', NAME: '第二座 A' },
  ])
})

test('更新時間：CST 是臺灣時間；沒有或看不懂時是 null', () => {
  assert.equal(parseUpdateTime(xml), Date.UTC(2026, 11, 21, 15, 30, 0))
  // 臺灣的凌晨是 UTC 的前一天
  assert.equal(
    parseUpdateTime('<UPDATETIME>Fri Jan 1 00:05:09 CST 2027</UPDATETIME>'),
    Date.UTC(2026, 11, 31, 16, 5, 9),
  )
  assert.equal(parseUpdateTime('<DATA></DATA>'), null)
  assert.equal(parseUpdateTime('<UPDATETIME>2026-12-21 23:30:00</UPDATETIME>'), null)
  assert.equal(parseUpdateTime('<UPDATETIME>Mon Foo 21 23:30:00 CST 2026</UPDATETIME>'), null)
})

test('入口座標：最近的入口在 300 公尺內才採用，只留 1.5 公里內的入口', () => {
  const entrance = (lat, lng) => {
    return `<EntrancecoordInfo><Xcod>${lat}</Xcod><Ycod>${lng}</Ycod><Address>入口</Address></EntrancecoordInfo>`
  }
  const center = [25.0354, 121.5175]
  const xml = [
    entrance(25.0374, 121.5202),
    entrance(25.0339, 121.5192),
    // 錯誤的座標：0,0、離停車場 2 公里
    entrance(0, 0),
    entrance(25.0534, 121.5175),
  ].join('')
  // 兩廳院地下停車場的兩個入口：241 公尺與 351 公尺
  assert.deepEqual(parseEntrances(xml, ...center), [
    { lat: 25.0374, lng: 121.5202 },
    { lat: 25.0339, lng: 121.5192 },
  ])
  // 只有一個入口，而且在 1.2 公里外：當作錯誤的資料
  assert.deepEqual(parseEntrances(entrance(25.0462, 121.5175), ...center), [])
  assert.deepEqual(parseEntrances(undefined, ...center), [])
  assert.deepEqual(parseEntrances('', ...center), [])
})
