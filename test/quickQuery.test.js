import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanPlace,
  greetingOf,
  guessPlace,
  isHelpRequest,
  parseQuickQuery,
} from '../utils/quickQuery.js'

test('一句話查詢：地名在前或在後都可以', () => {
  assert.deepEqual(parseQuickQuery('台北101 停車場'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('台北101停車場'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('停車場 台北101'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('板橋車站附近的公車'), { kind: 'bus', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('新竹車站客運'), { kind: 'bus', place: '新竹車站' })
})

test('拿掉常見的贅字', () => {
  assert.deepEqual(parseQuickQuery('查詢台北101附近的停車場'), {
    kind: 'parking',
    place: '台北101',
  })
  assert.deepEqual(parseQuickQuery('請問西門町附近停車場在哪'), {
    kind: 'parking',
    place: '西門町',
  })
  assert.deepEqual(parseQuickQuery('台中車站有哪些公車？'), { kind: 'bus', place: '台中車站' })
  assert.deepEqual(parseQuickQuery('台北101附近有哪些停車位'), {
    kind: 'parking',
    place: '台北101',
  })
})

test('路邊停車格不會被當成停車場', () => {
  assert.deepEqual(parseQuickQuery('台北101 路邊停車格'), { kind: 'street', place: '台北101' })
})

test('只有關鍵字或像聊天的句子：沒有地名', () => {
  assert.deepEqual(parseQuickQuery('公車'), { kind: 'bus', place: '' })
  assert.deepEqual(parseQuickQuery('我在等公車'), { kind: 'bus', place: '' })
})

test('沒有關鍵字時不是查詢', () => {
  assert.equal(parseQuickQuery('你好'), null)
  assert.equal(parseQuickQuery('謝謝'), null)
  assert.equal(parseQuickQuery(''), null)
})

test('使用說明的觸發文字', () => {
  for (const text of [
    '說明',
    '使用說明',
    '怎麼用',
    '如何使用',
    '怎麼查？',
    'help',
    'HELP',
    '功能',
    '?',
    '？',
  ]) {
    assert.equal(isHelpRequest(text), true, text)
  }
  for (const text of ['說明書', '台北101 停車場', '307', '你好', '']) {
    assert.equal(isHelpRequest(text), false, text)
  }
})

test('機車停車場不會被當成汽車停車場', () => {
  assert.deepEqual(parseQuickQuery('西門町 機車停車場'), { kind: 'motor', place: '西門町' })
  assert.deepEqual(parseQuickQuery('台北101附近的機車停車位'), { kind: 'motor', place: '台北101' })
  assert.deepEqual(parseQuickQuery('板橋車站 機車位'), { kind: 'motor', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('我要停機車'), { kind: 'motor', place: '' })
  assert.deepEqual(parseQuickQuery('台北101 汽車停車場'), { kind: 'parking', place: '台北101' })
})

test('問句裡的贅字不會被當成地名', () => {
  assert.deepEqual(parseQuickQuery('哪裡可以停車'), { kind: 'parking', place: '' })
  assert.deepEqual(parseQuickQuery('台北101附近哪裡可以停車'), {
    kind: 'parking',
    place: '台北101',
  })
  assert.deepEqual(parseQuickQuery('板橋車站有什麼公車'), { kind: 'bus', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('板橋車站搭公車'), { kind: 'bus', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('我在台北車站要找停車位'), {
    kind: 'parking',
    place: '台北車站',
  })
  assert.deepEqual(parseQuickQuery('國父紀念館附近有沒有停車場'), {
    kind: 'parking',
    place: '國父紀念館',
  })
  assert.deepEqual(parseQuickQuery('你好 台北101 停車場'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('我要搭公車'), { kind: 'bus', place: '' })
})

test('「停車費」「停車格」只有關鍵字時沒有地名', () => {
  assert.deepEqual(parseQuickQuery('停車費'), { kind: 'parking', place: '' })
  assert.deepEqual(parseQuickQuery('停車格'), { kind: 'parking', place: '' })
  assert.deepEqual(parseQuickQuery('台北101停車費'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('停車的地方'), { kind: 'parking', place: '' })
})

test('地名的結尾不會被誤刪', () => {
  for (const place of ['高等法院', '好市多', '饒河街夜市', '大安森林公園', '南港展覽館']) {
    assert.deepEqual(parseQuickQuery(`${place} 停車場`), { kind: 'parking', place }, place)
  }
})

test('「便宜」「有空位」直接當成排序條件', () => {
  assert.deepEqual(parseQuickQuery('台北車站 便宜的停車場'), {
    kind: 'parking',
    place: '台北車站',
    sort: 'cheap',
  })
  assert.deepEqual(parseQuickQuery('台北101 最便宜停車場'), {
    kind: 'parking',
    place: '台北101',
    sort: 'cheap',
  })
  assert.deepEqual(parseQuickQuery('西門町有空位的停車場'), {
    kind: 'parking',
    place: '西門町',
    sort: 'available',
  })
  assert.deepEqual(parseQuickQuery('還有空位的停車場嗎'), {
    kind: 'parking',
    place: '',
    sort: 'available',
  })
  assert.deepEqual(parseQuickQuery('有空位的機車停車場'), {
    kind: 'motor',
    place: '',
    sort: 'available',
  })
})

test('機車停車場沒有「最便宜」，公車沒有排序', () => {
  assert.deepEqual(parseQuickQuery('比較便宜的機車停車場'), { kind: 'motor', place: '' })
  assert.deepEqual(parseQuickQuery('台北車站 有空位的公車'), { kind: 'bus', place: '台北車站' })
})

test('天氣：地名在前或在後，拿掉時間與贅字', () => {
  const cases = {
    東京天氣: '東京',
    '天氣 東京': '東京',
    '明天東京的天氣如何？': '東京',
    東京明天的天氣: '東京',
    台北101附近的天氣: '台北101',
    請問倫敦天氣怎麼樣: '倫敦',
    紐約氣溫: '紐約',
    台北天氣預報: '台北',
    天氣: '',
    今天天氣如何: '',
    這裡天氣: '',
    我家天氣: '',
  }
  for (const [text, place] of Object.entries(cases)) {
    assert.deepEqual(parseQuickQuery(text), { kind: 'weather', place }, text)
  }
})

test('聊到天氣的句子不是查詢', () => {
  for (const text of ['今天天氣真好', '天氣好熱', '好天氣', '什麼天氣', '這種天氣', '天氣不錯']) {
    assert.equal(parseQuickQuery(text), null, text)
  }
})

test('打招呼、道謝、道別', () => {
  const cases = {
    hello: ['你好', '哈囉～', 'Hi!', 'HELLO', '嗨嗨', '午安', '你好嗎', '在嗎？', '安安'],
    morning: ['早安', '早'],
    thanks: ['謝謝', '謝謝你！', '感謝您 🙏', 'Thanks', '3Q'],
    night: ['晚安'],
    bye: ['掰掰', 'Bye bye', '再見'],
  }
  for (const [type, texts] of Object.entries(cases)) {
    for (const text of texts) assert.equal(greetingOf(text), type, text)
  }
})

test('不是單純的招呼語：仍然照原本的方式處理', () => {
  for (const text of [
    '你好 台北101 停車場',
    '謝謝 台北101',
    '好',
    '早餐',
    '88',
    '307',
    '',
    '說明',
  ]) {
    assert.equal(greetingOf(text), null, text)
  }
})

test('只打地名：猜出地名，拿掉前後的贅字', () => {
  const cases = {
    台北101: '台北101',
    西門町: '西門町',
    哈密街: '哈密街',
    '新光三越 信義店': '新光三越 信義店',
    我在台北車站: '台北車站',
    '台北101在哪裡呢？': '台北101',
    我想去淡水老街: '淡水老街',
    '謝謝 台北101': '台北101',
  }
  for (const [text, place] of Object.entries(cases)) assert.equal(guessPlace(text), place, text)
})

test('像聊天的句子不當成地名', () => {
  for (const text of [
    '附近有什麼好吃的',
    '今天天氣好嗎',
    '哈哈',
    '好',
    '好吧',
    'ok',
    '測試',
    '你是誰',
    '我家',
    '去哪裡',
    '到底',
    '12345',
    '😀',
    '',
    '這是一段很長很長很長很長很長很長很長的文字不像地名',
  ]) {
    assert.equal(guessPlace(text), null, text)
  }
})

test('請使用者傳位置之後打的地名：先拿掉贅字', () => {
  assert.equal(cleanPlace('中山站在哪'), '中山站')
  assert.equal(cleanPlace('我在台北車站'), '台北車站')
  assert.equal(cleanPlace('請問板橋車站'), '板橋車站')
  assert.equal(cleanPlace(' 台北101 '), '台北101')
  // 整句都是贅字時照原本的文字查
  assert.equal(cleanPlace('在哪'), '在哪')
})

test('句子裡有「充電」：只看有充電樁的停車場', () => {
  for (const text of [
    '台北101 充電停車場',
    '台北101 有充電樁的停車場',
    '台北101附近可以充電的停車場',
  ]) {
    assert.deepEqual(parseQuickQuery(text), { kind: 'parking', place: '台北101', sort: 'charging' })
  }
  assert.equal(parseQuickQuery('手機要充電'), null)
})
