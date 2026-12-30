// 查詢附近汽車、機車停車場：雙北的開放資料，雙北以外加上 TDX 的資料；篩選、排序後回覆停車場卡片
import { distance } from '../utils/distance.js'
import { altText, formatDistance } from '../utils/format.js'
import templateParking, { parkingStatus } from '../templates/parking.js'
import { estimateFee, hourlyMidPrice } from '../utils/parkingFee.js'
import { openState } from '../utils/serviceTime.js'
import { PARKING_HOURS, quickReplyItem, refreshAction, retryReply } from '../utils/refresh.js'
import { cityName, DOUBLE_TAIPEI, hasTdxKey, tdxUnavailableText } from '../utils/tdx.js'
import { cities, FROZEN_MS, loadCity } from '../sources/parkingOpenData.js'
import { hasStreetData, loadTdxCarParks } from '../sources/parkingTdx.js'

// 只顯示這個距離內的停車場；查不到時可以擴大到 EXPAND_KM
const NEARBY_KM = 3
const EXPAND_KM = 5
const SHOW_PLACES = 5

// 車種：car 汽車、motor 機車。action 是按鈕用的查詢種類，name 用在回覆的文字
// 機車只有雙北的資料（TDX 的停車場只查汽車位）
const VEHICLES = {
  car: { action: 'parking', name: '汽車停車場' },
  motor: { action: 'motor', name: '機車停車場' },
}
const vehicleOf = (query) => (query.vehicle === 'motor' ? 'motor' : 'car')
// 縣市不知道（只查雙北）或在雙北，才有機車停車場的資料
const hasMotorData = (city) => !city || DOUBLE_TAIPEI.includes(city)

const isFull = (place) => place.available !== null && Number(place.available) === 0
// 現在是休息時間（只判斷每天固定時段的營業時間，見 utils/serviceTime.js）
const isClosed = (place) => place.open?.state === 'closed'
// 排在後面的程度：休息中的排最後，已滿的其次
const rank = (place) => (isClosed(place) ? 2 : isFull(place) ? 1 : 0)

// 通知與聊天列表的預覽文字，例如「板橋車站地下停車場（76 公尺）剩 318 格、市民廣場地下停車場（1.2 公里）已滿」
const summary = (places) => {
  return places
    .map((place) => {
      let spaces = `剩 ${place.available} 格`
      if (isClosed(place)) spaces = '休息中'
      else if (place.available === null || Number(place.available) === 0) {
        spaces = parkingStatus(place.available, place.total).text
      }
      return `${place.name}（${formatDistance(place.distance)}）${spaces}`
    })
    .join('、')
}

// 排序方式：預設休息中、已滿的排最後，其餘照距離；cheap 照每小時價格的中間值（抓不到價格的排後面，
// 有估算停車費時照停 hours 小時的估計價格）；
// available 只留確定有空位、而且不在休息時間的；charging 只留有充電樁的，照預設的方式排
// 估算停車費預設停幾小時，以及結果前面的說明
const DEFAULT_HOURS = 2
const ESTIMATE_NOTE =
  '停車費是依收費說明估算的：分時段、平假日價格不同時是一個範圍，未滿 1 小時等計費規則沒有算進去，實際以現場公告為準'
// 雙北的即時車位資料停止更新、或剛啟動還不確定時，不顯示車位數（sources/parkingOpenData.js），說明原因
// 「只看有空位」不會列出這些停車場，也要說明，才不會以為附近都滿了；同一個城市只說明一次
const hiddenNotes = (places, sort) => {
  const cities = new Map(
    places
      .filter((place) => place.hiddenSpaces)
      .map(({ hiddenSpaces }) => [hiddenSpaces.city, hiddenSpaces.reason]),
  )
  return [...cities].map(([city, reason]) => {
    const why =
      reason === 'checking'
        ? `機器人剛啟動，還在確認${city}的即時車位資料有沒有更新`
        : `${city}的即時車位資料已經超過 ${FROZEN_MS / 60000} 分鐘沒有更新`
    return sort === 'available'
      ? `${why}，所以沒有列入${city}的停車場`
      : `${why}，先不顯示${city}停車場的車位數`
  })
}
const SORT_NOTES = {
  cheap: '依每小時價格由低到高排列（分時段計費的取中間值，抓不到價格的排在後面）',
  available: '只列出目前確定有空位、不在休息時間的停車場',
  charging: '只列出有充電樁的停車場（充電樁有沒有人在用、能不能用，請以現場為準）',
}
const pickPlaces = (places, sort, hours = null) => {
  if (sort === 'available') {
    return places
      .filter((place) => Number(place.available) > 0 && !isClosed(place))
      .sort((a, b) => a.distance - b.distance)
  }
  if (sort === 'cheap') {
    const price = (place) => {
      if (!hours) return hourlyMidPrice(place.payment) ?? Infinity
      // 估計是一個範圍時（例如夜間便宜很多）取中間值，避免只有夜間便宜的排到前面
      const estimate = estimateFee(place.payment, hours)
      return estimate ? (estimate.low + estimate.high) / 2 : Infinity
    }
    return places.sort(
      (a, b) => rank(a) - rank(b) || price(a) - price(b) || a.distance - b.distance,
    )
  }
  const kept = sort === 'charging' ? places.filter((place) => place.charging) : places
  return kept.sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)
}

// 結果下方的快速回覆：切換排序方式、看路邊停車格、切換汽車／機車停車場
// 機車不提供「最便宜」：機車多半是計次收費，和計時的價格不能直接比較
// 汽車停車場還有「估算停車費」（預設停 2 小時），估算中可以改成停幾小時；estimate 是 false 時不放這些按鈕
const optionItems = (query, { estimate = true } = {}) => {
  const vehicle = vehicleOf(query)
  const { action, name } = VEHICLES[vehicle]
  const sorts = [
    [null, '照距離', `依距離查詢附近${name}`],
    ...(vehicle === 'car' ? [['cheap', '最便宜', `依價格查詢附近${name}`]] : []),
    ['available', '只看有空位', `只看有空位的${name}`],
    ...(vehicle === 'car' ? [['charging', '有充電樁', `只看有充電樁的${name}`]] : []),
  ]
  const items = sorts
    .filter(([sort]) => sort !== (query.sort ?? null))
    .map(([sort, label, text]) =>
      quickReplyItem(refreshAction(action, { ...query, sort }, text, label)),
    )
  if (vehicle === 'car' && estimate) {
    const hours = query.hours
      ? PARKING_HOURS.filter((value) => value !== query.hours)
      : [DEFAULT_HOURS]
    for (const value of hours) {
      const label = query.hours ? `停 ${value} 小時` : '估算停車費'
      const text = `估算停 ${value} 小時的停車費`
      items.push(quickReplyItem(refreshAction(action, { ...query, hours: value }, text, label)))
    }
  }
  if (vehicle === 'car' && hasStreetData(query.city)) {
    items.push(
      quickReplyItem(
        refreshAction(
          'street',
          { ...query, radius: null, sort: null },
          '查詢附近路邊停車格',
          '路邊停車格',
        ),
      ),
    )
  }
  const other = vehicle === 'car' ? 'motor' : 'car'
  if (other === 'car' || hasMotorData(query.city)) {
    const { action: otherAction, name: otherName } = VEHICLES[other]
    items.push(
      quickReplyItem(
        refreshAction(otherAction, { ...query, sort: null }, `查詢附近${otherName}`, otherName),
      ),
    )
  }
  return items
}

// 查不到時的回覆；還能擴大範圍時多一個「擴大到 5 公里」按鈕
const emptyReply = (text, query, radius) => {
  const { action, name } = VEHICLES[vehicleOf(query)]
  const items = optionItems(query, { estimate: false }).filter(
    (item) => item.action.data.includes('sort=') === false,
  )
  if (radius < EXPAND_KM) {
    items.unshift(
      quickReplyItem(
        refreshAction(
          action,
          { ...query, radius: EXPAND_KM },
          `擴大到 ${EXPAND_KM} 公里查詢${name}`,
          `擴大到 ${EXPAND_KM} 公里`,
        ),
      ),
    )
  }
  return items.length > 0 ? { type: 'text', text, quickReply: { items } } : text
}

// query 是 { latitude, longitude, city, radius, sort, vehicle }
// city 是 TDX 縣市代碼，雙北以外才會用到；vehicle 是 motor 時查機車停車場（沒有就是汽車）
export default async (event, query = event.message) => {
  const vehicle = vehicleOf(query)
  const { action, name } = VEHICLES[vehicle]
  try {
    const { latitude, longitude } = query
    const radius = query.radius ?? NEARBY_KM
    // 機車不提供「最便宜」「有充電樁」（按鈕資料被改過才會有）
    const sort = vehicle === 'motor' && query.sort !== 'available' ? null : query.sort
    // 估算停車費的時數（只有汽車停車場）
    const hours = vehicle === 'car' ? (query.hours ?? null) : null
    const tdxCity =
      vehicle === 'car' && query.city && !DOUBLE_TAIPEI.includes(query.city) && hasTdxKey()
        ? query.city
        : null

    // 雙北的資料一律查（在雙北邊界附近也找得到）；雙北以外再加上該縣市的 TDX 資料（只有汽車）
    const tdxSource = (area) => ({
      name: `${cityName(area)}（TDX）`,
      area,
      load: () => loadTdxCarParks(area, query, radius),
    })
    const sources = [
      ...cities.map((city) => ({ name: city.name, city, load: () => loadCity(city, vehicle) })),
      ...(tdxCity ? [tdxSource(tdxCity)] : []),
    ]
    const results = await Promise.allSettled(sources.map((source) => source.load()))
    // 雙北的開放資料抓不到、查詢位置又在那個城市時，改查 TDX 的停車場（新北市的 TDX 資料沒有即時車位）
    const backups = cities
      .filter((city, i) => results[i].status === 'rejected' && city.tdx === query.city)
      .filter(() => vehicle === 'car' && hasTdxKey() && !tdxCity)
      .map((city) => tdxSource(city.tdx))
    if (backups.length > 0) {
      sources.push(...backups)
      results.push(...(await Promise.allSettled(backups.map((source) => source.load()))))
    }
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        console.error(`${sources[i].name}停車場資料抓取失敗`, result.reason?.message)
      }
    })
    const loaded = results.filter((result) => result.status === 'fulfilled')
    const failed = sources.filter((source, i) => results[i].status === 'rejected')
    const tdxFailed = failed.find((source) => source.area)
    const tdxError = tdxFailed && results[sources.indexOf(tdxFailed)].reason
    // 抓不到、也沒有改用 TDX 補上的資料
    const isPartial = failed.some((source) => {
      return (
        !source.city ||
        !sources.some((other, i) => {
          return other.area === source.city.tdx && results[i].status === 'fulfilled'
        })
      )
    })

    // 雙北以外查機車停車場時，往下說明只有雙北的資料
    if (loaded.length === 0 && (vehicle === 'car' || hasMotorData(query.city))) {
      await event.reply(retryReply(`${name}資料暫時無法取得，請稍後再試`, action, query))
      return
    }

    // 營業時間用同一個時間判斷，排序和卡片才會一致
    const now = new Date()
    const candidates = loaded
      .flatMap((result) => result.value)
      .map((place) => ({
        ...place,
        distance: distance(place.lat, place.lng, latitude, longitude, 'K'),
      }))
      .filter((place) => place.distance <= radius)
      .map((place) => ({ ...place, open: openState(place.hours, now) }))
    const nearest = pickPlaces(candidates, sort, hours).slice(0, SHOW_PLACES)

    // 雙北以外查機車停車場：說明只有雙北的資料（不管雙北的資料有沒有抓到）
    if (nearest.length === 0 && vehicle === 'motor' && !hasMotorData(query.city)) {
      await event.reply(
        emptyReply(
          `附近 ${radius} 公里內查無機車停車場（機車停車場目前只有臺北市、新北市的資料）`,
          query,
          radius,
        ),
      )
      return
    }
    // 有資料抓不到時，查不到可能只是少了那部分資料，不要說附近沒有停車場
    if (nearest.length === 0 && tdxError) {
      await event.reply(tdxUnavailableText(`${cityName(tdxFailed.area)}的停車場資料`, tdxError))
      return
    }
    if (nearest.length === 0 && isPartial) {
      await event.reply(retryReply('部分停車場資料暫時無法取得，請稍後再試', action, query))
      return
    }
    if (nearest.length === 0 && sort === 'available' && candidates.length > 0) {
      const text = `附近 ${radius} 公里內沒有確定有空位、不在休息時間的${name}`
      const reasons = hiddenNotes(candidates, sort)
      await event.reply(
        emptyReply(
          reasons.length > 0
            ? [text, ...reasons].join('\n')
            : `${text}（有些停車場沒有提供即時車位）`,
          query,
          radius,
        ),
      )
      return
    }
    if (nearest.length === 0 && sort === 'charging' && candidates.length > 0) {
      // 新北市的開放資料沒有充電樁的欄位（charging 是 null），不能說附近沒有
      const unknown = candidates.some((place) => place.charging === null)
      const text = `附近 ${radius} 公里內查無有充電樁的${name}`
      await event.reply(
        emptyReply(unknown ? `${text}（新北市的資料沒有提供充電樁資訊）` : text, query, radius),
      )
      return
    }
    if (nearest.length === 0) {
      let text = `附近 ${radius} 公里內查無${name}`
      if (vehicle === 'car' && !hasTdxKey()) text += '（目前只提供臺北市與新北市的停車場資料）'
      await event.reply(emptyReply(text, query, radius))
      return
    }

    const cards = {
      type: 'flex',
      altText: altText(`附近${name}：${summary(nearest)}`),
      contents: {
        type: 'carousel',
        contents: nearest.map((place) => templateParking(place, query, action)),
      },
      quickReply: { items: optionItems(query) },
    }
    // 換了排序方式或範圍時，先說明這次是怎麼列的
    const notes = [
      ...hiddenNotes(sort === 'available' ? candidates : nearest, sort),
      radius !== NEARBY_KM ? `查詢範圍：附近 ${radius} 公里內` : '',
      sort === 'charging' && candidates.some((place) => place.charging === null)
        ? '新北市的資料沒有提供充電樁資訊，所以沒有列入'
        : '',
      sort === 'cheap' && hours
        ? `依停 ${hours} 小時的估計停車費由低到高排列（是範圍的取中間值，抓不到價格的排在後面）`
        : (SORT_NOTES[sort] ?? ''),
      hours ? ESTIMATE_NOTE : '',
    ].filter(Boolean)
    await event.reply(notes.length > 0 ? [notes.join('\n'), cards] : cards)
  } catch (error) {
    console.error('停車場查詢失敗', error)
    await event
      .reply(retryReply(`${name}資料暫時無法取得，請稍後再試`, action, query))
      .catch((replyError) => console.error(replyError.message))
  }
}
