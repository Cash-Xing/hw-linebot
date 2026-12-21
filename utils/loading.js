import axios from 'axios'

// 在聊天室顯示「載入中」動畫，機器人回覆後就會自動消失
// 只能用在一對一聊天；顯示失敗不影響查詢，記錄錯誤就好
// 秒數只能是 5～60 之間 5 的倍數；公車到站資料更新中時最多會等 40 秒，所以設 60 秒
export const showLoading = async (event) => {
  if (event.source.type !== 'user') return
  try {
    await axios.post(
      'https://api.line.me/v2/bot/chat/loading/start',
      { chatId: event.source.userId, loadingSeconds: 60 },
      { headers: { Authorization: `Bearer ${process.env.CHANNEL_ACCESS_TOKEN}` } },
    )
  } catch (error) {
    console.error('載入中動畫顯示失敗', error.response?.status ?? error.message)
  }
}
