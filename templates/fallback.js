import { messageItem, queryButtons } from './greeting.js'

// 一對一聊天時，看不懂的文字的回覆（群組裡不回覆，避免插話）

// 只打地名（沒有說要查什麼）時：問要查這裡的什麼
// 按鈕送出「台北101 汽車停車場」這類一句話查詢，使用者看得到送出了什麼
const PLACE_CHOICES = [
  ['汽車停車場', '汽車停車場'],
  ['機車停車場', '機車停車場'],
  ['公車', '公車'],
  ['天氣', '天氣'],
]
export const templatePlaceChoice = (place) => {
  return {
    type: 'text',
    text: `要查「${place}」附近的什麼？`,
    quickReply: {
      items: PLACE_CHOICES.map(([label, keyword]) => messageItem(label, `${place} ${keyword}`)),
    },
  }
}

// 其他看不懂的文字：說明能查什麼，附上查詢按鈕
export const templateUnknown = () => {
  return {
    type: 'text',
    text: '我可以幫你查附近的停車場和公車，還有世界各地的天氣，例如輸入「台北101 停車場」「板橋車站 公車」「307」「東京天氣」，或按下面的按鈕。',
    quickReply: { items: queryButtons() },
  }
}
