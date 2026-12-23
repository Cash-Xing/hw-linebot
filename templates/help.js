import { cardHeader, panel, THEMES } from './theme.js'

// 使用說明：輸入「說明」「怎麼用」或剛加入好友時顯示；範例可以直接點，送出那句話試試看
const example = (text, theme) => {
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    backgroundColor: '#FFFFFF',
    cornerRadius: 'xxl',
    paddingStart: '10px',
    paddingEnd: '10px',
    paddingTop: '4px',
    paddingBottom: '4px',
    action: { type: 'message', label: text.slice(0, 20), text },
    contents: [{ type: 'text', text, size: 'xs', color: theme.main, weight: 'bold' }],
  }
}

// 一個主題：標題、說明，以及可以點的範例
const section = (theme, title, lines, examples) => {
  return panel(
    theme,
    [
      { type: 'text', text: title, weight: 'bold', size: 'sm', color: theme.main },
      ...lines.map((text) => ({ type: 'text', text, size: 'xs', color: '#424242', wrap: true })),
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'sm',
        contents: [...examples.map((text) => example(text, theme)), { type: 'filler' }],
      },
    ],
    { margin: 'md' },
  )
}

export default () => {
  const parking = THEMES.parking
  const bus = THEMES.bus
  return {
    type: 'flex',
    altText: '使用說明：輸入「台北101 停車場」「台北101 公車」「307」就能查詢',
    contents: {
      type: 'bubble',
      header: cardHeader(parking, '使用說明', '點下面的範例試試看'),
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'text',
            text: '點選單後傳送位置，或直接輸入地名加上要查的東西：',
            size: 'sm',
            color: '#424242',
            wrap: true,
          },
          section(
            parking,
            '找停車場',
            [
              '即時空位、收費、現在有沒有營業，可以改看最便宜、只看有空位（句子裡加「便宜」「有空位」也可以），或估算停車費',
              '也能查路邊停車格，以及機車停車場（目前只有臺北市、新北市）',
            ],
            ['台北101 停車場', '西門町 機車停車場'],
          ),
          section(
            bus,
            '找公車',
            [
              '附近站牌的到站時間，按「看車子到哪了」可以看公車現在在哪；路線多的站牌可以看全部路線',
              '地名加路線，只看經過這條路線的站牌',
            ],
            ['台北車站 公車', '台北101 307'],
          ),
          section(
            bus,
            '直接查路線',
            [
              '只輸入路線（或「307 到哪了」），用上次查詢的位置找最近的站，直接看兩個方向的公車在哪',
            ],
            ['307', '紅25'],
          ),
          {
            type: 'text',
            text: '全台都可以查：雙北用政府開放資料，其他縣市用交通部 TDX 平臺',
            size: 'xxs',
            color: '#9E9E9E',
            wrap: true,
            margin: 'lg',
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: parking.main,
            height: 'sm',
            action: { type: 'message', label: '附近停車場', text: '查詢附近汽車停車場' },
          },
          {
            type: 'button',
            style: 'primary',
            color: bus.main,
            height: 'sm',
            action: { type: 'message', label: '附近公車', text: '查詢附近公車' },
          },
        ],
      },
    },
  }
}
