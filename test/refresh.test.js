import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRefresh, parseRoute, refreshAction, routeAction } from '../utils/refresh.js'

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
