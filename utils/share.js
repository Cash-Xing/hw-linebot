// 「分享」按鈕：用 LINE 的分享網址，讓使用者選朋友或群組，把停車場或站牌的資訊傳過去
// https://line.me/R/share?text=… 在手機的 LINE 裡會打開選擇聊天室的畫面
const SHARE_URL = 'https://line.me/R/share?text='
// Flex 按鈕網址最長 1000 字（中文編碼後一個字約 9 個字元）
const MAX_URI_LENGTH = 1000

// 分享連結裡的經緯度只留 6 位小數（約 10 公分），網址短一點
export const coords = ({ lat, lng }) => `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`

// lines 是要分享的每一行；optional 為 true 的行在網址太長時先拿掉（從後面開始）
// 回傳網址；全部必要的行都放不下時，把文字截短
export const shareUri = (lines) => {
  const kept = lines.filter((line) => line.text)
  const build = (list) => SHARE_URL + encodeURIComponent(list.map((line) => line.text).join('\n'))
  let uri = build(kept)
  while (uri.length > MAX_URI_LENGTH) {
    const index = kept.findLastIndex((line) => line.optional)
    if (index === -1) break
    kept.splice(index, 1)
    uri = build(kept)
  }
  // 還是太長：從最後一行開始截短
  let text = kept.map((line) => line.text).join('\n')
  while (uri.length > MAX_URI_LENGTH && text.length > 0) {
    text = text.slice(0, -1)
    uri = SHARE_URL + encodeURIComponent(`${text}…`)
  }
  return uri
}
