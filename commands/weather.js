// 天氣：目前天氣與未來 4 天的預報，全世界都可以查（資料的抓法見 sources/weather.js）
import { loadWeather } from '../sources/weather.js'
import templateWeather, { weatherSummary } from '../templates/weather.js'
import { altText } from '../utils/format.js'
import { retryReply } from '../utils/refresh.js'
import { cityName } from '../utils/tdx.js'

// query 是 { latitude, longitude, name, area, osm, city }
// 用地名查詢時有 name（地名）、area（國家或縣市）；傳送位置時沒有，改用縣市名稱
export default async (event, query) => {
  const place = {
    name: query.name || cityName(query.city) || '你選的位置',
    area: query.area ?? '',
    osm: Boolean(query.osm),
  }
  try {
    const weather = await loadWeather(query)
    await event.reply({
      type: 'flex',
      altText: altText(weatherSummary(weather, place)),
      contents: templateWeather(weather, place, query),
    })
  } catch (error) {
    console.error('天氣查詢失敗', error.message)
    const reply = retryReply('天氣資料暫時無法取得，請稍後再試', 'weather', query)
    await event.reply(reply).catch(() => {})
  }
}
