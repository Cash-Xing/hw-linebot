import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSafeRouteName, normalizeRoute, parseRouteQuery } from '../utils/routeQuery.js'

test('只有路線名稱：直接查路線', () => {
  for (const [text, route] of [
    ['307', '307'],
    ['紅25', '紅25'],
    ['小1', '小1'],
    ['299區', '299區'],
    ['復興幹線', '復興幹線'],
    ['1916', '1916'],
    ['F225', 'F225'],
  ]) {
    assert.deepEqual(parseRouteQuery(text), { route, place: '' }, text)
  }
})

test('路線名稱前後的「公車」「路」', () => {
  assert.deepEqual(parseRouteQuery('公車 307'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('307公車'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('307路'), { route: '307', place: '' })
})

test('地名加路線：路線在前或在後都可以', () => {
  assert.deepEqual(parseRouteQuery('台北101 307'), { route: '307', place: '台北101' })
  assert.deepEqual(parseRouteQuery('307 台北101'), { route: '307', place: '台北101' })
  assert.deepEqual(parseRouteQuery('板橋車站 藍1'), { route: '藍1', place: '板橋車站' })
  assert.deepEqual(parseRouteQuery('台中車站 300'), { route: '300', place: '台中車站' })
  assert.deepEqual(parseRouteQuery('台北101 公車 307'), { route: '307', place: '台北101' })
})

test('全形與小寫統一寫法', () => {
  assert.equal(normalizeRoute('ｒ２５'), 'R25')
  assert.deepEqual(parseRouteQuery('３０７'), { route: '307', place: '' })
})

test('不是路線查詢', () => {
  for (const text of [
    '台北101',
    '台北 101',
    '臺北 101',
    '台北101 停車場',
    '停車場 307',
    '信義路5段',
    '板橋車站附近的公車',
    '公車',
    '你好',
    '',
  ]) {
    assert.equal(parseRouteQuery(text), null, text)
  }
})

test('按鈕資料裡的路線名稱：可以有括號與中文，不能有引號', () => {
  assert.equal(isSafeRouteName('307莒光'), true)
  assert.equal(isSafeRouteName('300(副)'), true)
  assert.equal(isSafeRouteName('紅25'), true)
  assert.equal(isSafeRouteName("307' or 1"), false)
  assert.equal(isSafeRouteName(''), false)
  assert.equal(isSafeRouteName('一二三四五六七八九十一二三'), false)
})

test('問公車到哪、多久來的問句', () => {
  assert.deepEqual(parseRouteQuery('307 到哪了'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('307還要多久'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('紅25在哪'), { route: '紅25', place: '' })
  assert.deepEqual(parseRouteQuery('307公車到哪裡了？'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('我在等307'), { route: '307', place: '' })
  assert.deepEqual(parseRouteQuery('請問 紅25 還要等多久'), { route: '紅25', place: '' })
  assert.deepEqual(parseRouteQuery('台北車站 307 什麼時候來'), {
    route: '307',
    place: '台北車站',
  })
  assert.deepEqual(parseRouteQuery('板橋 307 公車 幾分來'), { route: '307', place: '板橋' })
})

test('沒有路線的問句不是路線查詢', () => {
  for (const text of [
    '台北101 在哪',
    '台北 101 在哪',
    '台北車站 公車 什麼時候來',
    '在哪',
    '到哪了',
  ]) {
    assert.equal(parseRouteQuery(text), null, text)
  }
})
