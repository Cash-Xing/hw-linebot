// 附近公車站牌的排列：有班車在路上的站牌排前面，只有尚未發車、末班已過這類路線的其次，
// 完全沒有到站資料的排最後；同一類照距離，取前 limit 個
// 站牌附近常有同名、但目前沒有班車的站牌（例如轉運站的其他月台），避免它們把有車的站牌擠掉
// stops 的每一項要有 count（在路上的班次數）、buses（列出的班次與路線）、distance
export const pickStops = (stops, limit) => {
  const activity = (stop) => (stop.count > 0 ? 0 : stop.buses.length > 0 ? 1 : 2)
  return [...stops]
    .sort((a, b) => activity(a) - activity(b) || a.distance - b.distance)
    .slice(0, limit)
}
