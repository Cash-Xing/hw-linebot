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

// 事件發生的時間：LINE 在每個事件附上的 timestamp（毫秒）
// Render 免費方案休眠後要約 1 分鐘才醒來，這段時間回覆期限也在算，所以不能等伺服器收到才開始算
// 伺服器的時鐘比 LINE 慢時 timestamp 會比現在晚，這時改用現在的時間
export const eventTime = (event, now = Date.now()) => {
  const timestamp = Number(event.timestamp)
  return Number.isFinite(timestamp) && timestamp > 0 ? Math.min(timestamp, now) : now
}

// 晚了這麼久才收到事件時，寫一行紀錄（多半是伺服器剛從休眠醒來）
const LATE_EVENT_MS = 10 * 1000

// 收到事件時先記下事件發生的時間，並讓 reply 失敗時拋出錯誤
export const prepareEvent = (event) => {
  const reply = event.reply
  const now = Date.now()
  event.eventAt = eventTime(event, now)
  if (now - event.eventAt >= LATE_EVENT_MS) {
    console.warn(
      `收到 ${Math.round((now - event.eventAt) / 1000)} 秒前的事件（伺服器可能剛從休眠醒來）`,
    )
  }
  event.reply = (message) => reply(message).then(checkReply)
  return event
}

// LINE 的回覆權杖要在 1 分鐘內使用（官方說明這個期限可能改變，也不保證一定有 1 分鐘）
// 從事件發生起超過這個時間還沒結果，就先回覆「請再查一次」，避免使用者什麼都收不到
// 伺服器剛醒來、時間已經不夠時會馬上回覆；查詢仍在背景跑完並存進快取，再查一次就快了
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
  const wait = Math.max(0, (event.eventAt ?? Date.now()) + deadlineMs - Date.now())
  timer = setTimeout(() => {
    console.warn(`事件發生後已超過 ${deadlineMs / 1000} 秒，先回覆請使用者再查一次`)
    reply(timeoutMessage).catch((error) => console.error(error.message))
  }, wait)
  // 計時不會讓程式一直執行（例如測試結束時）
  timer.unref?.()
  return { ...event, reply, finish: () => clearTimeout(timer) }
}
