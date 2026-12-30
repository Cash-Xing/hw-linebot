import { localDate } from '../sources/weather.js'
import { refreshAction } from '../utils/refresh.js'
import { cardHeader, footerButton, GRAY, infoRow, lined, listHeading, THEMES } from './theme.js'

const THEME = THEMES.weather
const SHOW_DAYS = 4

const CREDITS = {
  openweather: { text: '天氣資料：OpenWeather', uri: 'https://openweathermap.org/' },
  'open-meteo': { text: '天氣資料：Open-Meteo.com', uri: 'https://open-meteo.com/' },
}
const AQI_NOTE = 'AQI 由模型資料推算，不是測站實測值'
const OSM_CREDIT = {
  text: '地點資料 © OpenStreetMap 貢獻者',
  uri: 'https://www.openstreetmap.org/copyright',
}

// 四捨五入到整數；-0.4 會變成 -0，要改成 0
const degrees = (value) => (Number.isFinite(value) ? `${Math.round(value) || 0}°` : '－')
const percent = (value) => (Number.isFinite(value) ? `${Math.round(value)}%` : '－')
// 公尺/秒換算成時速
const windText = (value) => {
  return Number.isFinite(value) ? `時速 ${Math.round(value * 3.6)} 公里` : '－'
}

// 日期「2026-12-24」→「12/24 週四」
const WEEKDAYS = '日一二三四五六'
const dateText = (date) => date.split('-').slice(1).map(Number).join('/')
const weekday = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]
// 當地的時間，例如「12:15」
const clockText = (ms, offset) => new Date(ms + offset * 1000).toISOString().slice(11, 16)

// 目前天氣：大字的溫度，右邊是天氣狀況與體感溫度
const nowBlock = ({ temp, feels, condition }) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'lg',
    alignItems: 'center',
    paddingTop: '8px',
    paddingBottom: '8px',
    contents: [
      {
        type: 'text',
        text: degrees(temp),
        size: '3xl',
        weight: 'bold',
        color: THEME.strong,
        flex: 0,
      },
      {
        type: 'box',
        layout: 'vertical',
        contents: [
          ...(condition.text
            ? [
                {
                  type: 'text',
                  text: `${condition.icon} ${condition.text}`,
                  size: 'md',
                  weight: 'bold',
                  color: '#212121',
                },
              ]
            : []),
          { type: 'text', text: `體感 ${degrees(feels)}`, size: 'sm', color: '#424242' },
        ],
      },
    ],
  }
}

// 降雨機率到這個數字就提醒帶傘
const UMBRELLA_RAIN = 60
const rainText = (rain) => {
  return rain >= UMBRELLA_RAIN
    ? `最高 ${percent(rain)}，記得帶傘 ☂️`
    : `未來 12 小時最高 ${percent(rain)}`
}

// 未來 12 小時：每 3 小時一欄，時間、圖示、溫度、降雨機率
const hourColumn = ({ at, temp, rain, condition }, offset) => {
  const line = (text, extra = {}) => {
    return { type: 'text', text, size: 'xs', color: GRAY, align: 'center', ...extra }
  }
  return {
    type: 'box',
    layout: 'vertical',
    flex: 1,
    spacing: 'xs',
    contents: [
      line(clockText(at, offset)),
      line(condition.icon || '－', { size: 'lg' }),
      line(degrees(temp), { size: 'sm', weight: 'bold', color: '#212121' }),
      line(percent(rain), { color: THEME.strong }),
    ],
  }
}
const hoursBlock = (hours, offset) => {
  return {
    type: 'box',
    layout: 'horizontal',
    paddingTop: '8px',
    paddingBottom: '8px',
    contents: hours.map((hour) => hourColumn(hour, offset)),
  }
}

// 一天一列：日期、天氣狀況、最低～最高溫、降雨機率
// 欄寬照最長的內容分配（「12/28 一」「晴時多雲」「-15～-8°」「100%」），才不會被截斷
const dayRow = ({ date, min, max, rain, condition }) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    alignItems: 'center',
    paddingTop: '8px',
    paddingBottom: '8px',
    contents: [
      {
        type: 'text',
        text: `${dateText(date)} ${weekday(date)}`,
        size: 'sm',
        color: '#212121',
        flex: 8,
      },
      {
        type: 'text',
        text: `${condition.icon} ${condition.text}`.trim() || '－',
        size: 'sm',
        color: '#212121',
        flex: 11,
      },
      {
        type: 'text',
        text: `${degrees(min).replace('°', '')}～${degrees(max)}`,
        size: 'sm',
        weight: 'bold',
        color: '#212121',
        align: 'end',
        flex: 9,
      },
      { type: 'text', text: percent(rain), size: 'sm', color: THEME.strong, align: 'end', flex: 6 },
    ],
  }
}

const creditLine = ({ text, uri }) => {
  return {
    type: 'text',
    text,
    size: 'xxs',
    color: GRAY,
    margin: 'md',
    action: { type: 'uri', label: '資料來源', uri },
  }
}

// 通知與聊天列表的預覽文字，例如「東京天氣：晴 14°，體感 12°，未來 12 小時降雨機率 0%」
export const weatherSummary = (weather, place) => {
  const { temp, feels, rain, condition } = weather
  const now = [condition.text, degrees(temp)].filter(Boolean).join(' ')
  return `${place.name}天氣：${now}，體感 ${degrees(feels)}，未來 12 小時降雨機率 ${percent(rain)}`
}

// weather 是 sources/weather.js 的 loadWeather 回傳的資料；place 是 { name, area, osm }
// query 是查詢的位置，給「重新整理」用；now 是現在的時間（測試用）
export default (weather, place, query, now = Date.now()) => {
  const { offset, observedAt, humidity, wind, rain, aqi } = weather
  const today = localDate(now, offset)
  // 資料快取 10 分鐘，已經過去的時段不列
  const hours = (weather.hours ?? []).filter((hour) => hour.at > now)
  const days = weather.days.filter((day) => day.date > today).slice(0, SHOW_DAYS)

  return {
    type: 'bubble',
    header: cardHeader(
      THEME,
      '天氣預報',
      `當地時間 ${dateText(today)} 週${weekday(today)} ${clockText(now, offset)}`,
    ),
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '16px',
      paddingBottom: '12px',
      contents: [
        {
          type: 'text',
          text: place.name,
          weight: 'bold',
          size: 'lg',
          wrap: true,
          color: '#212121',
        },
        ...(place.area
          ? [{ type: 'text', text: place.area, size: 'xs', color: GRAY, margin: 'xs', wrap: true }]
          : []),
        listHeading('目前天氣', `當地 ${clockText(observedAt, offset)} 的資料`),
        ...lined([
          nowBlock(weather),
          infoRow('降雨', rainText(rain)),
          ...(aqi ? [infoRow('空氣', `${aqi.icon} AQI 約 ${aqi.value}・${aqi.text}`)] : []),
          infoRow('濕度', percent(humidity)),
          infoRow('風速', windText(wind)),
        ]),
        ...(hours.length > 0
          ? [listHeading('未來 12 小時', '溫度・降雨機率'), ...lined([hoursBlock(hours, offset)])]
          : []),
        ...(days.length > 0
          ? [
              listHeading(`未來 ${days.length} 天`, '最低～最高溫・降雨機率'),
              ...lined(days.map(dayRow)),
            ]
          : []),
        creditLine(CREDITS[weather.source]),
        ...(aqi
          ? [{ type: 'text', text: AQI_NOTE, size: 'xxs', color: GRAY, margin: 'xs', wrap: true }]
          : []),
        ...(place.osm ? [{ ...creditLine(OSM_CREDIT), margin: 'xs' }] : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        footerButton(refreshAction('weather', query, `重新整理${place.name}的天氣`)),
        footerButton({ type: 'message', label: '查其他地方', text: '查詢天氣' }, THEME),
      ],
    },
  }
}
