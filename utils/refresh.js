// 卡片上的「重新整理」按鈕：postback 資料裡帶著當初查詢的位置，按下後不用再傳一次位置
// 資料格式：action=bus&lat=25.047800&lng=121.517000&city=Taichung（city 是 TDX 縣市代碼，可省略）
import { CITY_CODES } from './tdx.js'

const ACTIONS = ['parking', 'bus']

// 產生按鈕的 postback action；displayText 會以使用者的名義顯示在聊天室
export const refreshAction = (action, { latitude, longitude, city }, displayText) => {
  return {
    type: 'postback',
    label: '重新整理',
    displayText,
    data: new URLSearchParams({
      action,
      lat: latitude.toFixed(6),
      lng: longitude.toFixed(6),
      ...(city ? { city } : {}),
    }).toString(),
  }
}

// 解析 postback 資料；格式不對（例如被竄改）時回傳 null
export const parseRefresh = (data) => {
  const params = new URLSearchParams(data)
  const action = params.get('action')
  const lat = params.get('lat')
  const lng = params.get('lng')
  // 只接受一般的小數；空字串或空白用 Number() 轉換會變成 0，不能直接轉
  const isNumber = (text) => /^-?\d{1,3}(\.\d{1,8})?$/.test(text ?? '')
  if (!ACTIONS.includes(action) || !isNumber(lat) || !isNumber(lng)) return null

  const latitude = Number(lat)
  const longitude = Number(lng)
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null

  // 縣市只接受已知的代碼，不認得就當作沒有
  const city = CITY_CODES.includes(params.get('city')) ? params.get('city') : null
  return { action, location: { latitude, longitude, city } }
}
