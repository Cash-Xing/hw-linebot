import { distance } from '../utils/distance.js'
import { formatDistanceDrive, formatServiceTime, formatTime } from '../utils/format.js'
import { summarizeFee } from '../utils/parkingFee.js'
import { refreshAction } from '../utils/refresh.js'
import { coords, shareUri } from '../utils/share.js'
import tdxCredit from './tdxCredit.js'
import { cardHeader, panel, THEMES } from './theme.js'

const THEME = THEMES.parking

// 車位狀態：文字、文字顏色、標籤底色
const STATUS = {
  plenty: { text: '車位充足', color: '#2E7D32', background: '#E8F5E9' },
  few: { text: '剩不多', color: '#B26A00', background: '#FFF4E0' },
  full: { text: '已滿', color: '#C62828', background: '#FDECEA' },
  unknown: { text: '無即時資料', color: '#616161', background: '#EEEEEE' },
}

// 剩 0 格是已滿；剩 3 格以下，或少於總車位一成，算剩不多
export const parkingStatus = (availableCar, totalCar) => {
  if (availableCar === null) return STATUS.unknown
  const available = Number(availableCar)
  if (available === 0) return STATUS.full
  const total = Number(totalCar)
  const fewLimit = Math.max(3, total > 0 ? Math.ceil(total * 0.1) : 0)
  return available <= fewLimit ? STATUS.few : STATUS.plenty
}

const pill = ({ text, color, background }) => {
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    backgroundColor: background,
    cornerRadius: 'xxl',
    paddingStart: '10px',
    paddingEnd: '10px',
    paddingTop: '2px',
    paddingBottom: '2px',
    contents: [{ type: 'text', text, color, size: 'xs', weight: 'bold' }],
  }
}

// 有充電樁的停車場多一個標籤
const CHARGING = { text: '⚡ 充電樁', color: '#00796B', background: '#E0F2F1' }

const row = (label, text) => {
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      { type: 'text', text: label, color: '#9E9E9E', size: 'sm', flex: 2 },
      { type: 'text', text, wrap: true, color: '#424242', size: 'sm', flex: 6 },
    ],
  }
}

// 剩餘車位用大字；剩餘比總車位多（資料有誤）時不顯示總車位，避免看起來矛盾
const spacesBlock = (value, status, kind) => {
  if (value.availableCar === null) {
    const total = Number(value.totalCar) > 0 ? `共 ${value.totalCar} 格・` : ''
    return {
      type: 'text',
      text: `${total}${KINDS[kind].noSpaces}`,
      size: 'sm',
      color: '#888888',
      wrap: true,
    }
  }
  const available = Number(value.availableCar)
  const total = Number(value.totalCar)
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      {
        type: 'text',
        text: String(available),
        size: '3xl',
        weight: 'bold',
        color: status.color,
        flex: 0,
      },
      {
        type: 'text',
        text: total > 0 && total >= available ? `格空位 / 共 ${total} 格` : '格空位',
        size: 'sm',
        color: '#666666',
      },
    ],
  }
}

// 汽車停車場與路邊停車格共用這個樣板，只有文字不同
const KINDS = {
  parking: {
    title: '汽車停車場',
    noSpaces: '這座停車場沒有提供即時車位',
    addressLabel: '地址',
    refreshText: '重新整理附近停車場',
  },
  street: {
    title: '路邊停車格',
    noSpaces: '這段路沒有提供即時車位',
    addressLabel: '路段',
    refreshText: '重新整理附近路邊停車格',
  },
}

// 導航的目的地：有入口座標時，導航到離查詢位置最近的入口（大型停車場的入口常在另一條路上）
// 回傳 { lat, lng, isEntrance, uri }
const navigation = (value, query) => {
  const entrances = value.entrances ?? []
  const away = (point) => distance(point.lat, point.lng, query.latitude, query.longitude, 'K')
  const target =
    entrances.length > 0
      ? entrances.reduce((best, entrance) => (away(entrance) < away(best) ? entrance : best))
      : value
  return {
    isEntrance: entrances.length > 0,
    uri: `https://www.google.com/maps/dir/?api=1&destination=${coords(target)}`,
  }
}

// 分享的文字：名稱、空位、收費、地址與導航連結（網址太長時先拿掉地址與收費）
const shareText = (value, kind, fee, nav) => {
  const spaces =
    value.availableCar === null
      ? ''
      : `剩 ${value.availableCar} 格空位（${formatTime(value.spacesAt)} 的資料）`
  return shareUri([
    { text: `🅿️ ${value.name}（${KINDS[kind].title}）` },
    { text: spaces },
    { text: fee.text !== '未提供' ? `${fee.label}：${fee.text}` : '', optional: true },
    { text: value.address ? `${KINDS[kind].addressLabel}：${value.address}` : '', optional: true },
    { text: `${nav.isEntrance ? '導航到入口' : '導航'}：${nav.uri}` },
  ])
}

// query 是使用者查詢的位置與條件，給「重新整理」重新查詢用；kind 是 parking 或 street
export default (value, query, kind = 'parking') => {
  const status = parkingStatus(value.availableCar, value.totalCar)
  const fee = summarizeFee(value.payment)
  const hours = formatServiceTime(value.hours)
  const nav = navigation(value, query)

  const body = [
    { type: 'text', text: value.name, weight: 'bold', size: 'lg', wrap: true, color: '#212121' },
    { ...spacesBlock(value, status, kind), margin: 'md' },
    {
      type: 'box',
      layout: 'horizontal',
      margin: 'sm',
      spacing: 'sm',
      contents: [pill(status), ...(value.charging ? [pill(CHARGING)] : []), { type: 'filler' }],
    },
    // 最近的空位變化，例如「📉 25 分鐘內少了 30 格，可能快滿了」（只有雙北有）
    ...(value.trend
      ? [
          {
            type: 'text',
            text: value.trend.text,
            size: 'xs',
            color: value.trend.color,
            weight: 'bold',
            margin: 'sm',
            wrap: true,
          },
        ]
      : []),
    panel(
      THEME,
      [
        row(fee.label, fee.text),
        ...(hours ? [row('營業', hours)] : []),
        row(KINDS[kind].addressLabel, value.address || '未提供'),
      ],
      { margin: 'lg' },
    ),
  ]
  if (value.availableCar !== null && value.spacesAt) {
    body.push({
      type: 'text',
      text: `車位更新於 ${formatTime(value.spacesAt)}`,
      size: 'xxs',
      color: '#aaaaaa',
      margin: 'lg',
    })
  }
  if (value.source === 'tdx') body.push(tdxCredit())

  return {
    type: 'bubble',
    // 停車場是開車去的，顯示開車時間
    header: cardHeader(
      THEME,
      KINDS[kind].title,
      formatDistanceDrive(value.distance),
      shareText(value, kind, fee, nav),
    ),
    body: { type: 'box', layout: 'vertical', contents: body },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: refreshAction(kind, query, KINDS[kind].refreshText),
        },
        {
          type: 'button',
          style: 'primary',
          color: THEME.main,
          height: 'sm',
          action: {
            type: 'uri',
            label: nav.isEntrance ? '導航到入口' : '開始導航',
            uri: nav.uri,
          },
        },
      ],
    },
  }
}
