import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shareUri } from '../utils/share.js'

const decode = (uri) => decodeURIComponent(uri.replace('https://line.me/R/share?text=', ''))

test('分享網址：每一行用換行分開，空的行略過', () => {
  const uri = shareUri([{ text: '🅿️ 台北101停車場' }, { text: '' }, { text: '地址：信義路' }])
  assert.ok(uri.startsWith('https://line.me/R/share?text='))
  assert.equal(decode(uri), '🅿️ 台北101停車場\n地址：信義路')
})

test('網址太長時先拿掉可省略的行，再截短，不超過 1000 字', () => {
  const long = '很長的地址'.repeat(30)
  const uri = shareUri([
    { text: '🅿️ 停車場' },
    { text: `地址：${long}`, optional: true },
    { text: '導航：https://www.google.com/maps' },
  ])
  assert.ok(uri.length <= 1000)
  assert.equal(decode(uri), '🅿️ 停車場\n導航：https://www.google.com/maps')

  const tooLong = shareUri([{ text: '名'.repeat(200) }])
  assert.ok(tooLong.length <= 1000)
  assert.ok(decode(tooLong).endsWith('…'))
})
