// 卡片上共用的文字格式

// 1 公里內用公尺，比較直覺；超過用公里，取一位小數
export const formatDistance = (km) => {
  return km < 1 ? `${Math.round(km * 1000)} 公尺` : `${km.toFixed(1)} 公里`
}

// 步行時間：以每分鐘走 80 公尺估算；超過 30 分鐘就不顯示（太遠了，通常不會用走的）
const WALK_METERS_PER_MINUTE = 80
const MAX_WALK_MINUTES = 30
export const formatWalk = (km) => {
  const minutes = Math.max(1, Math.round((km * 1000) / WALK_METERS_PER_MINUTE))
  return minutes > MAX_WALK_MINUTES ? '' : `步行約 ${minutes} 分鐘`
}

// 卡片頂端的距離，例如「350 公尺・步行約 4 分鐘」
export const formatDistanceWalk = (km) => {
  return [formatDistance(km), formatWalk(km)].filter(Boolean).join('・')
}

// 開車時間（停車場用）：沒有用導航服務，從直線距離估算
// 實際道路會繞路，直線距離乘 1.3 倍，再用市區平均時速 25 公里換算；塞車、紅綠燈多時會更久
const DRIVE_DETOUR = 1.3
const DRIVE_KM_PER_HOUR = 25
export const formatDrive = (km) => {
  const minutes = Math.max(1, Math.round(((km * DRIVE_DETOUR) / DRIVE_KM_PER_HOUR) * 60))
  return `開車約 ${minutes} 分鐘`
}

// 停車場卡片頂端的距離，例如「1.2 公里・開車約 4 分鐘」
export const formatDistanceDrive = (km) => `${formatDistance(km)}・${formatDrive(km)}`

// 伺服器（Render）的時區是 UTC，要指定臺灣時間
const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const formatTime = (ms) => timeFormat.format(new Date(ms))

// 停車場的營業時間：常見的寫法整理成「24 小時」「07:00～23:00」，其他寫法原樣顯示，太長就截斷
const MAX_HOURS_LENGTH = 30
const pad = (hour) => String(hour).padStart(2, '0')
export const formatServiceTime = (text) => {
  const value = (text ?? '').trim()
  if (!value) return ''
  // 00:00:00-23:59:59、00:00-24:00、0~24時、0~24時(其他詳如登記證所載)
  if (/^(00:00(:00)?-(23:59(:59)?|24:00(:00)?)|0~24時(\(.*\))?|24小時)$/.test(value))
    return '24 小時'
  // 07:00:00-23:00:00
  let match = /^(\d{2}):(\d{2})(?::\d{2})?-(\d{2}):(\d{2})(?::\d{2})?$/.exec(value)
  if (match) return `${match[1]}:${match[2]}～${match[3]}:${match[4]}`
  // 8~22時
  match = /^(\d{1,2})~(\d{1,2})時$/.exec(value)
  if (match) return `${pad(match[1])}:00～${pad(match[2])}:00`
  return value.length > MAX_HOURS_LENGTH ? `${value.slice(0, MAX_HOURS_LENGTH)}…` : value
}

// LINE 通知與聊天列表顯示的預覽文字，上限 400 字
export const altText = (text) => (text.length > 400 ? `${text.slice(0, 399)}…` : text)
