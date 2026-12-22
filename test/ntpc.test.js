// 新北市開放資料的分頁抓取：平行抓幾頁、遇到不滿 1000 筆的頁就停
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeApis } from './helpers/fakeApis.js'

// 假的資料：共 total 筆，每筆是 { id: 序號 }；記下抓了哪幾頁
const pages = []
let total = 0
let slowFirstPage = false
fakeApis({
  'data.ntpc.gov.tw': async (options) => {
    const { page, size } = options.params
    pages.push(page)
    // 第 0 頁比較慢：確認結果仍然依頁的順序排
    if (slowFirstPage && page === 0) await new Promise((resolve) => setTimeout(resolve, 20))
    const from = page * size
    return Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => ({
      id: from + i,
    }))
  },
})
const { fetchNtpc } = await import('../sources/ntpc.js')

const URL = 'https://data.ntpc.gov.tw/api/datasets/test/json'
const fetchAll = async (count, options = {}) => {
  total = count
  pages.length = 0
  const rows = await fetchNtpc(URL, { map: (value) => value, timeout: 1000, ...options })
  return rows.map((row) => row.id)
}

test('1,333 筆、一次 2 頁：一輪就抓完，不用再抓空頁確認', async () => {
  const rows = await fetchAll(1333)
  assert.equal(rows.length, 1333)
  assert.deepEqual(pages.sort(), [0, 1])
})

test('剛好 2,000 筆：下一輪抓到空頁才停', async () => {
  const rows = await fetchAll(2000)
  assert.equal(rows.length, 2000)
  assert.deepEqual(
    pages.sort((a, b) => a - b),
    [0, 1, 2, 3],
  )
})

test('一次 8 頁：資料依頁的順序排，不是依抓完的先後', async () => {
  slowFirstPage = true
  const rows = await fetchAll(2500, { parallel: 8 })
  slowFirstPage = false
  assert.equal(rows.length, 2500)
  assert.deepEqual(rows.slice(995, 1005), [995, 996, 997, 998, 999, 1000, 1001, 1002, 1003, 1004])
  assert.equal(pages.length, 8)
})

test('map 回傳 null 的資料略過', async () => {
  const rows = await fetchAll(10)
  total = 10
  const odd = await fetchNtpc(URL, {
    map: (value) => (value.id % 2 ? value.id : null),
    timeout: 1000,
  })
  assert.equal(rows.length, 10)
  assert.deepEqual(odd, [1, 3, 5, 7, 9])
})
