import { formatDistanceDrive, formatServiceTime, formatTime } from '../utils/format.js'
import { summarizeFee } from '../utils/parkingFee.js'
import { refreshAction } from '../utils/refresh.js'
import tdxCredit from './tdxCredit.js'

// 和圖文選單左邊的顏色一致
const THEME = '#5C6BC0'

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
      { type: 'text', text: label, color: '#aaaaaa', size: 'sm', flex: 2 },
      { type: 'text', text, wrap: true, color: '#666666', size: 'sm', flex: 6 },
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

// query 是使用者查詢的位置與條件，給「重新整理」重新查詢用；kind 是 parking 或 street
export default (value, query, kind = 'parking') => {
  const status = parkingStatus(value.availableCar, value.totalCar)
  const fee = summarizeFee(value.payment)
  const hours = formatServiceTime(value.hours)

  const body = [
    { type: 'text', text: value.name, weight: 'bold', size: 'lg', wrap: true },
    { ...spacesBlock(value, status, kind), margin: 'md' },
    {
      type: 'box',
      layout: 'horizontal',
      margin: 'sm',
      spacing: 'sm',
      contents: [pill(status), ...(value.charging ? [pill(CHARGING)] : []), { type: 'filler' }],
    },
    {
      type: 'box',
      layout: 'vertical',
      margin: 'lg',
      spacing: 'sm',
      contents: [
        row(fee.label, fee.text),
        ...(hours ? [row('營業', hours)] : []),
        row(KINDS[kind].addressLabel, value.address || '未提供'),
      ],
    },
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
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: THEME,
      paddingTop: '10px',
      paddingBottom: '10px',
      contents: [
        {
          type: 'text',
          // 停車場是開車去的，顯示開車時間
          text: `${KINDS[kind].title}・${formatDistanceDrive(value.distance)}`,
          color: '#FFFFFF',
          size: 'sm',
          weight: 'bold',
        },
      ],
    },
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
          color: THEME,
          height: 'sm',
          action: {
            type: 'uri',
            label: '開始導航',
            uri: `https://www.google.com/maps/dir/?api=1&destination=${value.lat},${value.lng}`,
          },
        },
      ],
    },
  }
}
