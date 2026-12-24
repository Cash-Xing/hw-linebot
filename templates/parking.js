import { distance } from '../utils/distance.js'
import { formatDistanceDrive, formatServiceTime, formatTime } from '../utils/format.js'
import { estimateFee, summarizeFee, summarizeMotorFee } from '../utils/parkingFee.js'
import { refreshAction } from '../utils/refresh.js'
import { coords, shareUri } from '../utils/share.js'
import tdxCredit from './tdxCredit.js'
import { cardHeader, footerButton, GRAY, lined, listHeading, SOLID, THEMES } from './theme.js'

const THEME = THEMES.parking

// 車位狀態：文字、標籤的顏色（實色底；沒有即時資料時維持淺灰底，比較不搶眼）、空位數字的顏色
const STATUS = {
  plenty: { text: '車位充足', ...SOLID.green, number: '#2E7D32' },
  few: { text: '剩不多', ...SOLID.yellow, number: '#B26A00' },
  full: { text: '已滿', ...SOLID.red, number: '#C62828' },
  unknown: { text: '無即時資料', color: GRAY, background: '#EEEEEE' },
}

// 剩 0 格是已滿；剩 3 格以下，或少於總車位一成，算剩不多
// available、total 是剩餘與總車位（汽車停車場是汽車位，機車停車場是機車位）
export const parkingStatus = (available, total) => {
  if (available === null || available === undefined) return STATUS.unknown
  const left = Number(available)
  if (left === 0) return STATUS.full
  const all = Number(total)
  const fewLimit = Math.max(3, all > 0 ? Math.ceil(all * 0.1) : 0)
  return left <= fewLimit ? STATUS.few : STATUS.plenty
}

// 營業時間的標籤（只有每天固定時段的停車場才有，24 小時的不顯示），例如「營業到 23:00」「休息中・07:00 開」
const openPill = (open) => {
  if (!open) return null
  if (open.state === 'closed') {
    return { text: `休息中・${open.opensAt} 開`, color: '#C62828', background: '#FDECEA' }
  }
  if (open.state === 'closing') {
    return { text: `營業到 ${open.closesAt}`, color: '#B26A00', background: '#FFF4E0' }
  }
  return { text: '營業中', color: '#2E7D32', background: '#E8F5E9' }
}

// 標籤排成一列；沒有標籤就不顯示
const pillRow = (pills) => {
  if (pills.length === 0) return []
  return [
    { type: 'box', layout: 'horizontal', margin: 'sm', spacing: 'md', contents: pills.map(pill) },
  ]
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

// 停車費試算的文字，例如「停 2 小時：約 60 元」「停 8 小時：150 元（當日最高）」
const estimateText = (payment, hours) => {
  return `停 ${hours} 小時：${estimateFee(payment, hours)?.text ?? '無法估算'}`
}

// 有充電樁的停車場多一個標籤
const CHARGING = { text: '⚡ 充電樁', color: '#00796B', background: '#E0F2F1' }

const row = (label, text) => {
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    paddingTop: '8px',
    paddingBottom: '8px',
    contents: [
      { type: 'text', text: label, color: GRAY, size: 'sm', flex: 2 },
      { type: 'text', text, wrap: true, color: '#212121', size: 'sm', flex: 6 },
    ],
  }
}

// 剩餘車位用大字；剩餘比總車位多（資料有誤）時不顯示總車位，避免看起來矛盾
const HIDDEN_SPACES = {
  frozen: '即時車位資料沒有更新，先不顯示',
  checking: '還在確認即時車位資料有沒有更新，先不顯示',
}
const spacesBlock = (value, status, kind) => {
  if (value.available === null || value.available === undefined) {
    const total = Number(value.total) > 0 ? `共 ${value.total} 格・` : ''
    // hiddenSpaces：有即時車位，但不確定整個城市的資料有沒有在更新（sources/parkingOpenData.js）
    const reason = HIDDEN_SPACES[value.hiddenSpaces?.reason] ?? KINDS[kind].noSpaces
    return {
      type: 'text',
      text: `${total}${reason}`,
      size: 'sm',
      color: GRAY,
      wrap: true,
    }
  }
  const available = Number(value.available)
  const total = Number(value.total)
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
        color: status.number,
        flex: 0,
      },
      {
        type: 'text',
        text: total > 0 && total >= available ? `格空位 / 共 ${total} 格` : '格空位',
        size: 'sm',
        color: '#424242',
        wrap: true,
      },
    ],
  }
}

// 汽車停車場、機車停車場與路邊停車格共用這個樣板，只有文字與收費的解析不同
const KINDS = {
  parking: {
    title: '汽車停車場',
    noSpaces: '這座停車場沒有提供即時車位',
    addressLabel: '地址',
    refreshText: '重新整理附近停車場',
    fee: summarizeFee,
  },
  motor: {
    title: '機車停車場',
    noSpaces: '這座停車場沒有提供即時機車位',
    addressLabel: '地址',
    refreshText: '重新整理附近機車停車場',
    fee: summarizeMotorFee,
  },
  street: {
    title: '路邊停車格',
    noSpaces: '這段路沒有提供即時車位',
    addressLabel: '路段',
    refreshText: '重新整理附近路邊停車格',
    fee: summarizeFee,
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
    value.available === null || value.available === undefined
      ? ''
      : `剩 ${value.available} 格空位（${formatTime(value.spacesAt)} 的資料）`
  return shareUri([
    { text: `🅿️ ${value.name}（${KINDS[kind].title}）` },
    { text: spaces },
    { text: fee.text !== '未提供' ? `${fee.label}：${fee.text}` : '', optional: true },
    { text: value.address ? `${KINDS[kind].addressLabel}：${value.address}` : '', optional: true },
    { text: `${nav.isEntrance ? '導航到入口' : '導航'}：${nav.uri}` },
  ])
}

// query 是使用者查詢的位置與條件，給「重新整理」重新查詢用；kind 是 parking、motor 或 street
// value.available、value.total 是剩餘與總車位；value.open 是營業狀態（utils/serviceTime.js 的 openState）
// query.hours 有值時（汽車停車場的「估算停車費」），多一列停這麼多小時大約要多少錢
export default (value, query, kind = 'parking') => {
  const status = parkingStatus(value.available, value.total)
  const fee = KINDS[kind].fee(value.payment)
  const estimate =
    kind === 'parking' && query.hours ? estimateText(value.payment, query.hours) : null
  const hours = formatServiceTime(value.hours)
  const nav = navigation(value, query)
  const open = openPill(value.open)
  // 休息中比車位重要，放在最前面；營業中、營業到幾點放在車位下面
  const isClosed = value.open?.state === 'closed'

  const hasSpaces = value.available !== null && value.available !== undefined

  // 剩餘車位：左邊是數字（或沒有即時車位的說明），右邊是狀態標籤，下面是其他標籤與最近的變化
  const spaces = {
    type: 'box',
    layout: 'vertical',
    paddingTop: '8px',
    paddingBottom: '8px',
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'md',
        alignItems: 'center',
        contents: [spacesBlock(value, status, kind), pill(status)],
      },
      ...pillRow([...(open && !isClosed ? [open] : []), ...(value.charging ? [CHARGING] : [])]),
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
    ],
  }

  const body = [
    { type: 'text', text: value.name, weight: 'bold', size: 'lg', wrap: true, color: '#212121' },
    ...(value.address
      ? [{ type: 'text', text: value.address, size: 'xs', color: GRAY, margin: 'xs', wrap: true }]
      : []),
    ...(open && isClosed ? pillRow([open]) : []),
    listHeading(
      '剩餘車位',
      hasSpaces && value.spacesAt ? `車位更新於 ${formatTime(value.spacesAt)}` : null,
    ),
    ...lined([
      spaces,
      row(fee.label, fee.text),
      ...(estimate ? [row('估算', estimate)] : []),
      ...(hours ? [row('營業', hours)] : []),
    ]),
  ]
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
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '16px',
      paddingBottom: '12px',
      contents: body,
    },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        footerButton(refreshAction(kind, query, KINDS[kind].refreshText)),
        footerButton(
          { type: 'uri', label: nav.isEntrance ? '導航到入口' : '開始導航', uri: nav.uri },
          THEME,
        ),
      ],
    },
  }
}
