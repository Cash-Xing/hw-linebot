// 打招呼、道謝、道別的回覆；type 是 utils/quickQuery.js 的 greetingOf 回傳的種類
// 打招呼時順便介紹能查什麼，附上查詢按鈕，第一次用的人不用先找選單
const QUERY_BUTTONS = [
  '查詢附近汽車停車場',
  '查詢附近機車停車場',
  '查詢附近公車',
  '查詢天氣',
  '使用說明',
]

// 送出一句話的快速回覆按鈕
export const messageItem = (label, text = label) => {
  return { type: 'action', action: { type: 'message', label, text } }
}
export const queryButtons = () => QUERY_BUTTONS.map((text) => messageItem(text))
const OPENINGS = { morning: '早安！', hello: '你好！' }
const REPLIES = {
  thanks: '不客氣！要查停車場、公車或天氣時再找我。',
  night: '晚安！明天出門前要查停車場、公車或天氣，再找我。',
  bye: '掰掰，路上小心！',
}

export default (type) => {
  if (REPLIES[type]) return { type: 'text', text: REPLIES[type] }
  return {
    type: 'text',
    text: [
      `${OPENINGS[type] ?? '你好！'}我可以幫你查附近的停車場（汽車、機車）、公車到站時間，以及世界各地的天氣。`,
      '直接輸入「台北101 停車場」「板橋車站 公車」「307」「東京天氣」，或按下面的按鈕開始。',
    ].join('\n'),
    quickReply: { items: queryButtons() },
  }
}
