// 停車場空位的變化（雙北的停車場卡片用）；單純的計算，方便測試
// available 是現在的空位、previous 是之前的空位、total 是總車位、minutes 是相隔幾分鐘
// 回傳 { text, color }；變化不大（少於 3 格，或少於總車位 5%）時回傳 null
export const spacesTrend = (available, previous, total, minutes) => {
  if (available === null || previous === null || previous === undefined) return null
  const change = Number(available) - Number(previous)
  const threshold = Math.max(3, Number(total) > 0 ? Math.ceil(Number(total) * 0.05) : 0)
  if (!Number.isFinite(change) || Math.abs(change) < threshold) return null
  if (change > 0) {
    return { text: `📈 ${minutes} 分鐘內多了 ${change} 格`, color: '#2E7D32' }
  }
  // 照這個速度，剩下的空位撐不過同樣長的時間，提醒可能快滿了
  const soon = Number(available) <= -change ? '，可能快滿了' : ''
  return { text: `📉 ${minutes} 分鐘內少了 ${-change} 格${soon}`, color: '#C62828' }
}
