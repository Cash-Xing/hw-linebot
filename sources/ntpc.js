import { getData } from '../utils/http.js'

// 新北市資料開放平臺（data.ntpc.gov.tw）的 API 是分頁的，每頁最多 1000 筆
const PAGE_SIZE = 1000

// 一次平行抓 parallel 頁；只要有一頁不滿 1000 筆，就代表已經到最後一頁，不用再抓空頁確認
// 每抓到一頁就用 map 整理成需要的格式（回傳 null 的略過），不保留原始資料，省記憶體
// 回傳的資料依頁的順序排（不是依抓完的先後），每次結果一致
// parallel 依資料量選：停車場約 1,300 筆，2 頁一輪就抓完；公車站位有好幾萬筆，一輪抓 8 頁
export const fetchNtpc = async (url, { map, timeout, parallel = 2 }) => {
  const rows = []
  for (let start = 0; ; start += parallel) {
    const pages = await Promise.all(
      Array.from({ length: parallel }, async (_, i) => {
        const data = await getData(url, { params: { page: start + i, size: PAGE_SIZE }, timeout })
        return { size: data.length, rows: data.map(map).filter(Boolean) }
      }),
    )
    for (const page of pages) rows.push(...page.rows)
    if (pages.some((page) => page.size < PAGE_SIZE)) return rows
  }
}
