import { recordFailure, recordSuccess, registerSource } from './sourceStatus.js'

// 兩種快取：cached 快取「一份資料的抓取結果」（例如整個城市的停車場）；
// createCache 是依 key 存很多份的快取（例如 TDX 每個格子的站牌、每個站位的到站時間）

// 快取「抓取的結果」：同時來的查詢共用同一次抓取；過期（ttl）後重新抓
// options：
// - background：已經有資料時，過期後先回傳舊資料、在背景重新抓，查詢不用等
//   （站牌、停車場這種一天才更新一次的資料）；重新抓取失敗時一直沿用舊資料
// - staleMs：重新抓取失敗時，沿用抓到後這麼久以內的舊資料（即時資料用，卡片上會顯示資料時間）
// - retryMs：抓取失敗後，這段時間內不再重抓：有舊資料就用舊資料，沒有就直接回報同樣的錯誤
//   （資料來源連不上時，查詢不用每次都等到逾時）
// - label：這份資料的名稱，例如「臺北市剩餘車位」；有 label 的就是一個資料來源，
//   抓取成功或失敗都會記下來，顯示在 GET /health（utils/sourceStatus.js），改用舊資料時的紀錄也會用到
// 背景更新一次只做一份：更新時新舊資料會同時在記憶體裡，好幾份同時更新會讓記憶體用量暴增
let backgroundQueue = Promise.resolve()

export const cached = (load, ttl, options = {}) => {
  const { background = false, staleMs = 0, retryMs = 0, label = '資料' } = options
  const isSource = options.label !== undefined
  if (isSource) registerSource(label)
  // 最近一次成功的結果 { at, value }、進行中的抓取、最近一次失敗 { at, error }
  let saved = null
  let pending = null
  let failure = null
  // 已經排進背景更新的佇列，還沒開始抓
  let queued = false

  // 抓取失敗時可以改用的舊資料
  const fallback = () => {
    if (!saved) return null
    return background || Date.now() - saved.at <= staleMs ? saved : null
  }

  const refresh = () => {
    pending ??= load()
      .then((value) => {
        saved = { at: Date.now(), value }
        failure = null
        if (isSource) recordSuccess(label, saved.at)
        return value
      })
      .catch((error) => {
        failure = { at: Date.now(), error }
        if (isSource) recordFailure(label, error, failure.at)
        if (fallback()) console.error(`${label}抓取失敗，暫時沿用舊資料`, error.message)
        throw error
      })
      .finally(() => {
        pending = null
      })
    return pending
  }

  const orFallback = (promise) => {
    return promise.catch((error) => {
      const old = fallback()
      if (old) return old.value
      throw error
    })
  }

  return () => {
    const now = Date.now()
    if (saved && now - saved.at <= ttl) return Promise.resolve(saved.value)
    const recentlyFailed = failure !== null && now - failure.at < retryMs
    if (background && saved) {
      if (!pending && !queued && !recentlyFailed) {
        queued = true
        backgroundQueue = backgroundQueue.then(() => {
          queued = false
          return refresh().catch(() => {})
        })
      }
      return Promise.resolve(saved.value)
    }
    if (pending) return orFallback(pending)
    if (recentlyFailed) return orFallback(Promise.reject(failure.error))
    return orFallback(refresh())
  }
}

// 簡單的快取：key → { value, at }；超過上限時刪掉最早存的
export const createCache = (ttl, limit = 500) => {
  const entries = new Map()
  return {
    get: (key) => {
      const entry = entries.get(key)
      return entry && Date.now() - entry.at < ttl ? entry.value : undefined
    },
    set: (key, value) => {
      entries.delete(key)
      entries.set(key, { value, at: Date.now() })
      if (entries.size > limit) entries.delete(entries.keys().next().value)
    },
  }
}
