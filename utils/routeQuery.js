// 指定公車路線的查詢：
// - 「307」「紅25」「公車 307」：用上次的位置找最近的 307 站牌，直接看路線詳細
// - 「台北101 307」「307 台北101」：台北101 附近、只列出經過 307 的站牌
// 回傳 { route, place }；place 是地名，沒有地名時是空字串。不是路線查詢時回傳 null

// 統一路線名稱的寫法：全形轉半形、拿掉空白、英文大寫，例如「ｒ２５」→「R25」
export const normalizeRoute = (name) => {
  return (name ?? '').normalize('NFKC').replace(/\s+/g, '').toUpperCase()
}

// 常見的路線名稱：307、紅25、藍1、小1、F225、9F、299區、1815A、復興幹線
// 臺灣的地名很少是這種格式，「台北101」開頭不是顏色字，不會被當成路線
const ROUTE_PATTERN =
  /^(?:(?:[紅藍綠棕橘黃小]|[A-Z]{1,2})?\d{1,4}(?:[A-Z]|區|副|延|直達|快)?|[\u4e00-\u9fff]{1,4}幹線)$/
// 路線名稱前後可以加「公車」「路」，例如「307公車」「307路」「公車307」
const ROUTE_WORDS = /^(?:公車|客運)?(.+?)(?:路公車|號公車|公車|客運|路|號)?$/

export const isRouteName = (text) => ROUTE_PATTERN.test(normalizeRoute(text))

// 按鈕資料與 TDX 查詢條件裡的路線名稱：比 isRouteName 寬（例如「307莒光」「300(副)」），
// 只要是文字、數字、括號、連字號就可以（沒有引號，放進查詢條件也安全）
export const isSafeRouteName = (text) => /^[\p{L}\p{N}()-]{1,12}$/u.test(normalizeRoute(text))

const routeOf = (token) => {
  const match = ROUTE_WORDS.exec(normalizeRoute(token))
  return match && ROUTE_PATTERN.test(match[1]) ? match[1] : null
}

// 路線名稱最長幾個字（放進按鈕資料和 TDX 查詢條件前先檢查）
export const MAX_ROUTE_LENGTH = 12

// 這些組合不是路線查詢：「台北 101」是地標；有「停車」的是查停車場
const isNotRouteQuery = ({ route, place }) => {
  return (/^[台臺]北$/.test(place) && route === '101') || place.includes('停車')
}

export const parseRouteQuery = (input) => {
  // 「公車」「客運」自成一段時拿掉，例如「公車 307」「台北101 公車 307」
  const tokens = (input ?? '')
    .trim()
    .split(/\s+/)
    .filter((token) => token && !/^(公車|客運|路線)$/.test(token))
  if (tokens.length === 0) return null

  // 路線在最後面或最前面，其餘的是地名
  let query = null
  const last = routeOf(tokens.at(-1))
  if (last) query = { route: last, place: tokens.slice(0, -1).join(' ') }
  else if (tokens.length > 1 && routeOf(tokens[0])) {
    query = { route: routeOf(tokens[0]), place: tokens.slice(1).join(' ') }
  }
  if (!query || query.route.length > MAX_ROUTE_LENGTH || isNotRouteQuery(query)) return null
  return query
}
