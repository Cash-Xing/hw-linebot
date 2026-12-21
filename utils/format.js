// 卡片上共用的文字格式

// 1 公里內用公尺，比較直覺；超過用公里，取一位小數
export const formatDistance = (km) => {
  return km < 1 ? `${Math.round(km * 1000)} 公尺` : `${km.toFixed(1)} 公里`
}

// 伺服器（Render）的時區是 UTC，要指定臺灣時間
const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const formatTime = (ms) => timeFormat.format(new Date(ms))

// LINE 通知與聊天列表顯示的預覽文字，上限 400 字
export const altText = (text) => (text.length > 400 ? `${text.slice(0, 399)}…` : text)
