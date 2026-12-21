import axios from 'axios'

// 開放資料的請求時間上限（從開始連線算到下載完）
// 不設上限時，伺服器連不上要等作業系統的連線逾時（約 20 秒）才會失敗
// 即時資料（到站時間、剩餘車位）10 秒；站牌、停車場這種資料量大、一天才更新一次的 15 秒
// （平常都在 1 秒內抓完）
export const REALTIME_TIMEOUT_MS = 10 * 1000
export const STATIC_TIMEOUT_MS = 15 * 1000

export const getData = async (url, { timeout = REALTIME_TIMEOUT_MS, ...options } = {}) => {
  try {
    const { data } = await axios.get(url, { ...options, signal: AbortSignal.timeout(timeout) })
    return data
  } catch (error) {
    if (axios.isCancel(error)) {
      throw new Error(`連線逾時（超過 ${timeout / 1000} 秒）`, { cause: error })
    }
    throw error
  }
}

// 沒有收到伺服器的回應（連不上、逾時），不是資料本身的問題，馬上重試通常也沒用
export const isConnectionError = (error) => !error?.response
