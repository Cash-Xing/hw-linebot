import { iconUrl } from '../utils/icons.js'

// 卡片的配色，和圖文選單一致：停車場紫藍色、公車橘色
// main 是按鈕與重點文字的顏色，gradient 是標頭的漸層，panel 是內容區塊的淡底色
// strong 是比較深的主題色，用在公車卡片的文字與按鈕：main 的橘色配淺色底對比不夠，長輩不容易看清楚
export const THEMES = {
  parking: {
    icon: 'parking',
    main: '#3F51B5',
    gradient: ['#7986CB', '#3F51B5'],
    panel: '#F3F4FB',
    highlight: '#E8EAF6',
  },
  bus: {
    icon: 'bus',
    main: '#EF6C00',
    strong: '#BF4A00',
    gradient: ['#FFB74D', '#F57C00'],
    panel: '#FFF8F0',
    highlight: '#FFF3E0',
  },
}

// 公車卡片的文字：會自動換行，並跟著使用者在 LINE 設定的字體大小縮放（LINE 13.6.0 以上）
export const scaledText = (text, style = {}) => {
  return { type: 'text', text, wrap: true, scaling: true, ...style }
}

// 標頭右邊的「分享」小按鈕（半透明白底）
const shareButton = (uri, large) => {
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
    contents: [
      { type: 'text', text: '分享', color: '#FFFFFF', size: large ? 'sm' : 'xs', weight: 'bold' },
    ],
  }
}

// 卡片標頭：左邊是插畫小圖示，右邊兩行字（例如「汽車停車場」與「350 公尺・開車約 1 分鐘」）
// share 是分享按鈕的網址（utils/share.js），沒有就不顯示；large 是大字版（公車的卡片）
export const cardHeader = (theme, title, subtitle, share = null, { large = false } = {}) => {
  const titleStyle = { color: '#FFFFFF', size: large ? 'lg' : 'md', weight: 'bold', wrap: true }
  const subtitleStyle = large
    ? { color: '#FFFFFF', size: 'sm', wrap: true }
    : { color: '#FFFFFFDD', size: 'xs', wrap: true }
  const scaling = large ? { scaling: true } : {}
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    alignItems: 'center',
    paddingTop: '12px',
    paddingBottom: '12px',
    paddingStart: '16px',
    paddingEnd: '16px',
    background: {
      type: 'linearGradient',
      angle: '135deg',
      startColor: theme.gradient[0],
      endColor: theme.gradient[1],
    },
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
          { type: 'text', text: title, ...titleStyle, ...scaling },
          ...(subtitle ? [{ type: 'text', text: subtitle, ...subtitleStyle, ...scaling }] : []),
        ],
      },
      ...(share ? [shareButton(share, large)] : []),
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
