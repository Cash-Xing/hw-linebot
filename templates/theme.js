import { iconUrl } from '../utils/icons.js'

// 卡片的配色，和圖文選單一致：停車場紫藍色、公車橘色
// main 是按鈕與重點文字的顏色，gradient 是標頭的漸層，panel 是內容區塊的淡底色
// 公車的 strong 是比較深的橘色，用在公車卡片的文字：圖文選單的亮橘色（main）配白色對比只有 3.1，不夠清楚
// 公車的漸層有三個顏色，標頭與主要按鈕都用：亮橘色只在左上角（標頭的圖示後面），文字都在比較深的那一段，
// 白字才看得清楚；subtitle 是標頭第二行字的顏色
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
    strong: '#C65200',
    gradient: ['#FFA726', '#DB5C00', '#B83E00'],
    subtitle: '#FFFFFF',
    panel: '#FFF8F0',
    highlight: '#FFF3E0',
  },
}

// 左上到右下的漸層；有三個顏色時，中間的顏色在 25% 的位置
const gradientOf = ({ gradient }) => {
  const [startColor, ...rest] = gradient
  return {
    type: 'linearGradient',
    angle: '135deg',
    startColor,
    endColor: rest.at(-1),
    ...(rest.length > 1 ? { centerColor: rest[0], centerPosition: '25%' } : {}),
  }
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
                  color: theme.subtitle ?? '#FFFFFFDD',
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
