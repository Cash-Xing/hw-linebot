import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  anyOfFilter,
  boundsFilter,
  busPath,
  cellBounds,
  detectCity,
  TdxUnavailableError,
  tdxUnavailableText,
} from '../utils/tdx.js'

test('從中文地址判斷縣市（台、臺都可以）', () => {
  assert.equal(detectCity('100台灣台北市中正區北平西路3號'), 'Taipei')
  assert.equal(detectCity('台灣新北市板橋區縣民大道2段7號'), 'NewTaipei')
  assert.equal(detectCity('400台灣台中市中區台灣大道一段1號'), 'Taichung')
  assert.equal(detectCity('新竹縣竹北市'), 'HsinchuCounty')
  assert.equal(detectCity('新竹市東區'), 'Hsinchu')
  assert.equal(detectCity('桃園縣中壢市'), 'Taoyuan')
})

test('從英文地址判斷縣市（New Taipei City 不會被當成 Taipei City）', () => {
  assert.equal(
    detectCity('No. 1, Taiwan Blvd, Central District, Taichung City, Taiwan'),
    'Taichung',
  )
  assert.equal(
    detectCity('No. 7, Xianmin Blvd, Banqiao District, New Taipei City, Taiwan'),
    'NewTaipei',
  )
})

test('判斷不出縣市時回傳 null', () => {
  assert.equal(detectCity('Tokyo'), null)
  assert.equal(detectCity(''), null)
  assert.equal(detectCity(undefined), null)
})

test('OData 條件：ID 只接受英數字與 -_，避免被插入其他條件', () => {
  assert.equal(anyOfFilter('StopUID', ['TXG1', 'TXG2']), "StopUID eq 'TXG1' or StopUID eq 'TXG2'")
  assert.equal(anyOfFilter('StopUID', ["x' or 1 eq 1 or 'a", 'OK_1']), "StopUID eq 'OK_1'")
})

test('經緯度範圍條件與格子', () => {
  const bounds = cellBounds({ latitude: 24.1372, longitude: 120.6869 }, 1)
  assert.ok(bounds.south < 24.1372 && bounds.north > 24.1372)
  assert.ok(bounds.west < 120.6869 && bounds.east > 120.6869)
  // 同一個格子裡的兩個位置共用同一份快取
  assert.equal(cellBounds({ latitude: 24.1373, longitude: 120.687 }, 1).key, bounds.key)
  assert.match(boundsFilter('StopPosition', bounds), /^StopPosition\/PositionLat ge [\d.]+ and/)
})

test('公車資料的路徑：市區公車與公路客運', () => {
  assert.equal(busPath('Stop', 'Taichung'), '/v2/Bus/Stop/City/Taichung')
  assert.equal(busPath('Stop', 'InterCity'), '/v2/Bus/Stop/InterCity')
})

test('TDX 查不到時說明原因', () => {
  const busy = new TdxUnavailableError('太多', 'busy')
  const budget = new TdxUnavailableError('上限', 'budget')
  assert.equal(
    tdxUnavailableText('路線資料', busy),
    '路線資料暫時查不到（查詢的人比較多），請稍後再試',
  )
  assert.match(tdxUnavailableText('路線資料', budget), /今天的免費查詢次數已用完/)
  assert.equal(tdxUnavailableText('路線資料', new Error('x')), '路線資料暫時查不到，請稍後再試')
})
