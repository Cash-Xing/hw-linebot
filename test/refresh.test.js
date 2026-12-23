import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseRefresh,
  parseRoute,
  refreshAction,
  retryReply,
  routeAction,
} from '../utils/refresh.js'

test('按鈕資料可以還原成原本的查詢', () => {
  const query = {
    latitude: 24.1372,
    longitude: 120.6869,
    city: 'Taichung',
    radius: 5,
    sort: 'cheap',
    route: null,
  }
  const action = refreshAction('parking', query, '重新整理')
  assert.equal(
    action.data,
    'action=parking&lat=24.137200&lng=120.686900&city=Taichung&r=5&sort=cheap',
  )
  assert.deepEqual(parseRefresh(action.data), { action: 'parking', location: query })
})

test('沒有縣市、半徑、排序時省略', () => {
  const action = refreshAction('bus', { latitude: 25.0478, longitude: 121.517 }, '重新整理')
  assert.equal(action.data, 'action=bus&lat=25.047800&lng=121.517000')
  assert.deepEqual(parseRefresh(action.data).location, {
    latitude: 25.0478,
    longitude: 121.517,
    city: null,
    radius: null,
    sort: null,
    route: null,
  })
})

test('被竄改的按鈕資料：格式不對就忽略，不認得的值當作沒有', () => {
  assert.equal(parseRefresh('action=hack&lat=25&lng=121'), null)
  assert.equal(parseRefresh('action=bus&lat=&lng=121'), null)
  assert.equal(parseRefresh('action=bus&lat= &lng=121'), null)
  assert.equal(parseRefresh('action=bus&lat=95&lng=121'), null)
  assert.equal(parseRefresh('action=bus&lat=1e3&lng=121'), null)
  const { location } = parseRefresh('action=parking&lat=25&lng=121&city=Mars&r=999&sort=hack')
  assert.equal(location.city, null)
  assert.equal(location.radius, null)
  assert.equal(location.sort, null)
})

test('指定路線的按鈕資料：路線名稱統一寫法，格式不對就忽略', () => {
  const query = { latitude: 25.0339, longitude: 121.5645, route: '紅25' }
  const action = refreshAction('bus', query, '重新整理')
  assert.equal(parseRefresh(action.data).location.route, '紅25')
  assert.equal(parseRefresh('action=bus&lat=25&lng=121&line=r25').location.route, 'R25')
  assert.equal(parseRefresh("action=bus&lat=25&lng=121&line=307' or 1").location.route, null)
  // 直接查路線一定要有路線名稱
  assert.equal(parseRefresh('action=line&lat=25&lng=121&line=307').location.route, '307')
  assert.equal(parseRefresh('action=line&lat=25&lng=121'), null)
  assert.equal(parseRefresh("action=line&lat=25&lng=121&line=307'"), null)
  assert.equal(parseRefresh('action=line&lat=25&lng=121&line=307莒光').location.route, '307莒光')
})

test('看更多站牌：只有公車的按鈕會帶著', () => {
  const query = { latitude: 25.0478, longitude: 121.517, more: true }
  assert.equal(parseRefresh(refreshAction('bus', query, '看更多').data).location.more, true)
  assert.equal(
    parseRefresh(refreshAction('parking', query, '看更多').data).location.more,
    undefined,
  )
})

test('路線詳細的按鈕資料', () => {
  const params = {
    area: 'InterCity',
    route: 'THB1916',
    dir: '0',
    stop: 'THB300475',
    sub: 'THB191601',
  }
  const action = routeAction(params, '查看 1916')
  assert.deepEqual(parseRoute(action.data), params)
  assert.deepEqual(parseRoute('action=route&area=tpe&route=10891&dir=1&stop=40120'), {
    area: 'tpe',
    route: '10891',
    dir: '1',
    stop: '40120',
    sub: null,
  })
  assert.equal(parseRoute('action=route&area=Mars&route=1&dir=0&stop=1'), null)
  assert.equal(parseRoute('action=route&area=tpe&route=1&dir=3&stop=1'), null)
  assert.equal(parseRoute("action=route&area=tpe&route=1' or 1&dir=0&stop=1"), null)
})

test('機車停車場的按鈕', () => {
  const action = refreshAction('motor', { latitude: 25.0478, longitude: 121.517 }, '重新整理')
  assert.equal(parseRefresh(action.data).action, 'motor')
})

test('看某個站牌的全部路線：只有公車接受 stop，格式不對就忽略', () => {
  const query = { latitude: 25.0478, longitude: 121.517, stop: 'TXG12345' }
  const action = refreshAction('bus', query, '看全部路線')
  assert.equal(action.data, 'action=bus&lat=25.047800&lng=121.517000&stop=TXG12345')
  assert.equal(parseRefresh(action.data).location.stop, 'TXG12345')
  assert.equal(parseRefresh('action=parking&lat=25&lng=121&stop=1234').location.stop, undefined)
  assert.equal(parseRefresh('action=bus&lat=25&lng=121&stop=12%2734').location.stop, undefined)
})

test('查詢失敗或太久時，附「再查一次」按鈕', () => {
  const reply = retryReply('請稍後再試', 'parking', { latitude: 25.0478, longitude: 121.517 })
  assert.equal(reply.text, '請稍後再試')
  const [item] = reply.quickReply.items
  assert.equal(item.action.label, '再查一次')
  assert.equal(parseRefresh(item.action.data).action, 'parking')
  // 不知道位置時只回覆文字
  assert.equal(retryReply('請稍後再試', 'parking', {}), '請稍後再試')
})

test('停車費試算的時數：只有汽車停車場、而且是固定的值', () => {
  const query = { latitude: 25.0478, longitude: 121.517, hours: 3 }
  const action = refreshAction('parking', query, '估算停 3 小時的停車費')
  assert.equal(action.data, 'action=parking&lat=25.047800&lng=121.517000&h=3')
  assert.equal(parseRefresh(action.data).location.hours, 3)
  // 其他查詢不帶時數
  assert.equal(refreshAction('motor', query, '機車').data.includes('h='), false)
  assert.equal(parseRefresh('action=motor&lat=25&lng=121&h=3').location.hours, undefined)
  // 不在選項裡的時數忽略
  assert.equal(parseRefresh('action=parking&lat=25&lng=121&h=100').location.hours, undefined)
  assert.equal(parseRefresh('action=parking&lat=25&lng=121&h=2.5').location.hours, undefined)
})
