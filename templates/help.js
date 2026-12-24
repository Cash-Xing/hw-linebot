import { cardHeader, footerButton, GRAY, lined, THEMES } from './theme.js'

// 使用說明：輸入「說明」「怎麼用」或剛加入好友時顯示；範例可以直接點，送出那句話試試看
const example = (text, theme) => {
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    borderWidth: '1px',
    borderColor: theme.strong,
    cornerRadius: 'xxl',
    paddingStart: '10px',
    paddingEnd: '10px',
    paddingTop: '4px',
    paddingBottom: '4px',
    action: { type: 'message', label: text.slice(0, 20), text },
    contents: [{ type: 'text', text, size: 'xs', color: theme.strong, weight: 'bold' }],
  }
}

// 一個主題：標題、說明，以及可以點的範例
const section = (theme, title, lines, examples) => {
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'sm',
    paddingTop: '12px',
    paddingBottom: '12px',
    contents: [
      { type: 'text', text: title, weight: 'bold', size: 'md', color: theme.strong },
      ...lines.map((text) => ({ type: 'text', text, size: 'xs', color: '#424242', wrap: true })),
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'md',
        margin: 'md',
        contents: examples.map((text) => example(text, theme)),
      },
    ],
  }
}

export default () => {
  const parking = THEMES.parking
  const bus = THEMES.bus
  const weather = THEMES.weather
  return {
    type: 'flex',
    altText: '使用說明：輸入「台北101 停車場」「台北101 公車」「307」「東京天氣」就能查詢',
    contents: {
      type: 'bubble',
      header: cardHeader(parking, '使用說明', '點下面的範例試試看'),
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        paddingBottom: '12px',
        contents: [
          {
            type: 'text',
            text: '點選單後傳送位置，或直接輸入地名加上要查的東西：',
            size: 'sm',
            color: '#424242',
            wrap: true,
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'lg',
            contents: lined([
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
                  '附近站牌的到站時間，點路線可以看公車現在在哪；路線多的站牌可以看全部路線',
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
              section(
                weather,
                '查天氣',
                [
                  '世界各地目前的天氣與未來 4 天的預報，輸入城市或地名，也可以輸入「查詢天氣」再傳送位置',
                ],
                ['台北天氣', '東京天氣'],
              ),
            ]),
          },
          {
            type: 'text',
            text: '停車場與公車全台都可以查：雙北用政府開放資料，其他縣市用交通部 TDX 平臺',
            size: 'xxs',
            color: GRAY,
            wrap: true,
            margin: 'md',
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        contents: [
          footerButton(
            { type: 'message', label: '附近停車場', text: '查詢附近汽車停車場' },
            parking,
          ),
          footerButton({ type: 'message', label: '附近公車', text: '查詢附近公車' }, bus),
          footerButton({ type: 'message', label: '查天氣', text: '查詢天氣' }, weather),
        ],
      },
    },
  }
}
