import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseParks } from '../utils/parkXml.js'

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
