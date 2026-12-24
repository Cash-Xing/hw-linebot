import { iconUrl } from '../utils/icons.js'

// 卡片與圖文選單共用的配色：停車場紫藍色、公車橘色、天氣天空藍（改了漸層，要重新產生圖文選單的圖片並重新設定選單）
// strong 是重點文字的顏色，白底上的對比在 4.5 以上（亮橘色 #EF6C00 只有 3.1，所以公車用比較深的橘色）；
// panel 是內容區塊的淡底色
// gradient 是標頭、主要按鈕與圖文選單的漸層，有三個顏色：亮的顏色只在左上角（標頭的圖示後面），文字都在比較深的那一段，
// 白字才看得清楚
export const THEMES = {
  parking: {
    icon: 'parking',
    strong: '#3F51B5',
    gradient: ['#8C9EFF', '#4A5BC4', '#303F9F'],
    panel: '#F3F4FB',
    highlight: '#E8EAF6',
  },
  bus: {
    icon: 'bus',
    strong: '#C65200',
    gradient: ['#FFA726', '#DB5C00', '#B83E00'],
    panel: '#FFF8F0',
    highlight: '#FFF3E0',
  },
  weather: {
    icon: 'weather',
    strong: '#0277BD',
    gradient: ['#4FC3F7', '#0277BD', '#01579B'],
    panel: '#F1F8FD',
    highlight: '#E1F5FE',
  },
}

// 次要文字的灰色，在白底與淺灰底上都看得清楚
export const GRAY = '#616161'

// 實色底的標籤（公車的到站時間、停車場的車位狀態），文字與底色的對比都在 4.5 以上
export const SOLID = {
  red: { color: '#FFFFFF', background: '#D32F2F' },
  yellow: { color: '#212121', background: '#FFC107' },
  green: { color: '#FFFFFF', background: '#2E7D32' },
  blue: { color: '#FFFFFF', background: '#1565C0' },
}

// 漸層中間那個顏色的位置（圖文選單的圖片也用這個）
export const GRADIENT_CENTER = '25%'

// 左上到右下的漸層
const gradientOf = ({ gradient: [startColor, centerColor, endColor] }) => {
  return {
    type: 'linearGradient',
    angle: '135deg',
    startColor,
    centerColor,
    centerPosition: GRADIENT_CENTER,
    endColor,
  }
}

// 清單的標題列：左邊是標題，右邊是補充（例如「共 5 班車在路上」），沒有就不顯示
export const listHeading = (title, extra = null) => {
  return {
    type: 'box',
    layout: 'horizontal',
    margin: 'lg',
    paddingBottom: '6px',
    contents: [
      { type: 'text', text: title, size: 'xs', weight: 'bold', color: '#424242', flex: 0 },
      ...(extra ? [{ type: 'text', text: extra, size: 'xs', color: GRAY, align: 'end' }] : []),
    ],
  }
}

// 清單裡的一列：左邊是項目名稱，右邊是內容（例如「收費」與「30 元/時」）
export const infoRow = (label, text) => {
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

// 每一列的上下都用細線隔開
export const lined = (rows) => {
  const line = { type: 'separator' }
  return [...rows.flatMap((row) => [line, row]), line]
}

// 卡片下方的按鈕。LINE 的按鈕元件只能用單色，要漸層就得用可以點的區塊自己畫；
// 並排的按鈕都用這個畫，高度才會一樣。有給 theme 是漸層底白字的主要按鈕，沒有給是灰底的次要按鈕
export const footerButton = (action, theme = null) => {
  return {
    type: 'box',
    layout: 'vertical',
    height: '40px',
    cornerRadius: '8px',
    justifyContent: 'center',
    ...(theme ? { background: gradientOf(theme) } : { backgroundColor: '#DCDFE5' }),
    action,
    contents: [
      {
        type: 'text',
        text: action.label,
        align: 'center',
        // 三個按鈕並排時比較窄，放不下就縮小文字，不要變成「附近停…」
        adjustMode: 'shrink-to-fit',
        color: theme ? '#FFFFFF' : '#111111',
        ...(theme ? { weight: 'bold' } : {}),
      },
    ],
  }
}

// 標頭右邊的「分享」小按鈕（半透明白底）
const shareButton = (uri) => {
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    backgroundColor: '#FFFFFF33',
    cornerRadius: 'xxl',
    paddingStart: '10px',
    paddingEnd: '10px',
    paddingTop: '4px',
    paddingBottom: '4px',
    action: { type: 'uri', label: '分享', uri },
    contents: [{ type: 'text', text: '分享', color: '#FFFFFF', size: 'xs', weight: 'bold' }],
  }
}

// 卡片標頭：左邊是插畫小圖示，右邊兩行字（例如「汽車停車場」與「350 公尺・開車約 1 分鐘」）
// share 是分享按鈕的網址（utils/share.js），沒有就不顯示
export const cardHeader = (theme, title, subtitle, share = null) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    alignItems: 'center',
    paddingTop: '12px',
    paddingBottom: '12px',
    paddingStart: '16px',
    paddingEnd: '16px',
    background: gradientOf(theme),
    contents: [
      {
        type: 'box',
        layout: 'vertical',
        flex: 0,
        width: '44px',
        height: '44px',
        cornerRadius: '12px',
        backgroundColor: '#FFFFFF',
        contents: [
          {
            type: 'image',
            url: iconUrl(theme.icon),
            size: 'full',
            aspectRatio: '1:1',
            aspectMode: 'cover',
          },
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        flex: 1,
        contents: [
          { type: 'text', text: title, color: '#FFFFFF', size: 'md', weight: 'bold', wrap: true },
          ...(subtitle
            ? [
                {
                  type: 'text',
                  text: subtitle,
                  color: '#FFFFFF',
                  size: 'xs',
                  wrap: true,
                },
              ]
            : []),
        ],
      },
      ...(share ? [shareButton(share)] : []),
    ],
  }
}

// 淡底色的圓角區塊，用來放收費、地址、路線這類資訊
export const panel = (theme, contents, extra = {}) => {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: theme.panel,
    cornerRadius: 'lg',
    paddingAll: '12px',
    spacing: 'sm',
    contents,
    ...extra,
  }
}
