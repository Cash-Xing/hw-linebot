import { TDX_ATTRIBUTION, TDX_LOGO_URL } from '../utils/tdx.js'

// 使用交通部 TDX 平臺資料的卡片，要標示資料來源並放上平臺標章
export default () => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    alignItems: 'center',
    margin: 'md',
    contents: [
      {
        type: 'image',
        url: TDX_LOGO_URL,
        // 標章原圖是 367 × 68
        aspectRatio: '367:68',
        size: '60px',
        flex: 0,
      },
      { type: 'text', text: TDX_ATTRIBUTION, size: 'xxs', color: '#aaaaaa', flex: 1 },
    ],
  }
}
