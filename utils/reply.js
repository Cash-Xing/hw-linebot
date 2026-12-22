// 回覆訊息的共用處理

// linebot 套件的 reply 在 LINE 回應錯誤時（例如回覆期限已過、卡片格式不對）不會拋出錯誤，
// 只會把錯誤內容當成結果回傳，查詢就以為回覆成功了。這裡改成拋出錯誤：
// 才記錄得到原因，也能改回覆一段文字（卡片格式不對時，回覆權杖還沒用掉）
export const checkReply = (result) => {
  if (result && typeof result.message === 'string') {
    const details = (result.details ?? [])
      .map((detail) => [detail.property, detail.message].filter(Boolean).join(' '))
      .join('；')
    throw new Error(`LINE 回覆失敗：${result.message}${details ? `（${details}）` : ''}`)
  }
  return result
}

// 收到事件時先記下時間，並讓 reply 失敗時拋出錯誤
export const prepareEvent = (event) => {
  const reply = event.reply
  event.receivedAt = Date.now()
  event.reply = (message) => reply(message).then(checkReply)
  return event
}

// LINE 的回覆權杖要在收到訊息後 1 分鐘內使用（官方說明這個期限可能改變，也不保證一定有 1 分鐘）
// 查詢超過這個時間還沒結果，就先回覆「請再查一次」，避免使用者什麼都收不到
export const REPLY_DEADLINE_MS = 45 * 1000

// 回傳只會回覆一次的事件：超過期限時先回覆 timeoutMessage，之後查詢的結果就不再回覆
// 查詢結束後要呼叫 finish()，取消計時
export const withDeadline = (event, timeoutMessage, deadlineMs = REPLY_DEADLINE_MS) => {
  let replied = false
  let timer = null
  const reply = (message) => {
    if (replied) return Promise.resolve(null)
    replied = true
    clearTimeout(timer)
    return event.reply(message).catch((error) => {
      // 回覆失敗（例如卡片格式不對）時權杖可能還能用，讓查詢接著回覆的錯誤說明還能送出
      replied = false
      throw error
    })
  }
  const wait = Math.max(0, (event.receivedAt ?? Date.now()) + deadlineMs - Date.now())
  timer = setTimeout(() => {
    console.warn(`查詢超過 ${deadlineMs / 1000} 秒，先回覆請使用者再查一次`)
    reply(timeoutMessage).catch((error) => console.error(error.message))
  }, wait)
  // 計時不會讓程式一直執行（例如測試結束時）
  timer.unref?.()
  return { ...event, reply, finish: () => clearTimeout(timer) }
}
