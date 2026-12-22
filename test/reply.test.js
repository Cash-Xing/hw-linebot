import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkReply, prepareEvent, withDeadline } from '../utils/reply.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 假的事件：記下回覆的內容，回傳 LINE 的回應
const fakeEvent = (response = {}) => {
  const sent = []
  return {
    sent,
    replyToken: 'token',
    reply: async (message) => {
      sent.push(message)
      return response
    },
  }
}

test('LINE 回應錯誤時拋出錯誤，並附上原因', () => {
  assert.deepEqual(checkReply({}), {})
  assert.throws(() => checkReply({ message: 'Invalid reply token' }), /Invalid reply token/)
  assert.throws(
    () =>
      checkReply({
        message: 'The request body has 1 error(s)',
        details: [{ message: 'must be specified', property: 'messages[0].text' }],
      }),
    /messages\[0\]\.text must be specified/,
  )
})

test('prepareEvent：reply 失敗時拋出錯誤，並記下收到的時間', async () => {
  const event = prepareEvent(fakeEvent({ message: 'Invalid reply token' }))
  assert.ok(event.receivedAt <= Date.now())
  await assert.rejects(event.reply('hi'), /Invalid reply token/)
})

test('查詢在期限內完成：照常回覆，不會再送出逾時的訊息', async () => {
  const event = fakeEvent()
  const guarded = withDeadline({ ...event, receivedAt: Date.now() }, '太久了', 30)
  await guarded.reply('結果')
  guarded.finish()
  await sleep(50)
  assert.deepEqual(event.sent, ['結果'])
})

test('查詢超過期限：先回覆逾時的訊息，之後的結果不再回覆', async () => {
  const event = fakeEvent()
  const guarded = withDeadline({ ...event, receivedAt: Date.now() }, '太久了', 20)
  await sleep(50)
  assert.equal(await guarded.reply('結果'), null)
  guarded.finish()
  assert.deepEqual(event.sent, ['太久了'])
})

test('期限從收到訊息時起算（例如先查了地名）', async () => {
  const event = fakeEvent()
  const guarded = withDeadline({ ...event, receivedAt: Date.now() - 1000 }, '太久了', 500)
  await sleep(10)
  guarded.finish()
  assert.deepEqual(event.sent, ['太久了'])
})

test('回覆失敗（例如卡片格式不對）後，還能改回覆錯誤說明', async () => {
  const sent = []
  const event = {
    receivedAt: Date.now(),
    reply: async (message) => {
      if (message === '卡片') throw new Error('LINE 回覆失敗：卡片格式不對')
      sent.push(message)
      return {}
    },
  }
  const guarded = withDeadline(event, '太久了', 1000)
  await assert.rejects(guarded.reply('卡片'), /卡片格式不對/)
  await guarded.reply('暫時無法取得')
  guarded.finish()
  assert.deepEqual(sent, ['暫時無法取得'])
})
