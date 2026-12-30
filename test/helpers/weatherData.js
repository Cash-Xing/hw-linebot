// 假的天氣資料，格式照 OpenWeather 與 Open-Meteo 的官方文件

// OpenWeather：目前天氣，以及從下一個 3 小時整點開始、共 40 筆的預報
export const openWeatherData = ({ now = Date.now(), offset = 0 } = {}) => {
  const step = 3 * 60 * 60
  const first = Math.ceil(now / 1000 / step) * step
  return {
    current: {
      coord: { lon: 139.69, lat: 35.69 },
      weather: [{ id: 800, main: 'Clear', description: 'clear sky', icon: '01d' }],
      main: { temp: 14.2, feels_like: 12.8, temp_min: 13, temp_max: 15, humidity: 55 },
      wind: { speed: 4, deg: 180 },
      dt: Math.floor(now / 1000),
      timezone: offset,
      name: 'Tokyo',
      cod: 200,
    },
    forecast: {
      cod: '200',
      cnt: 40,
      list: Array.from({ length: 40 }, (_, i) => ({
        dt: first + i * step,
        main: { temp: 6, feels_like: 4, temp_min: 6, temp_max: 6, humidity: 60 },
        weather: [{ id: 804, main: 'Clouds', description: 'overcast clouds', icon: '04d' }],
        wind: { speed: 3 },
        pop: 0,
      })),
      city: { name: 'Tokyo', country: 'JP', timezone: offset },
    },
  }
}

// Open-Meteo：2026-12-24 12:15 的東京
export const openMeteoData = () => ({
  latitude: 35.7,
  longitude: 139.6875,
  utc_offset_seconds: 9 * 60 * 60,
  timezone: 'Asia/Tokyo',
  current: {
    time: '2026-12-24T12:15',
    interval: 900,
    temperature_2m: 14.4,
    apparent_temperature: 12.8,
    relative_humidity_2m: 55,
    weather_code: 0,
    wind_speed_10m: 4,
    is_day: 1,
  },
  hourly: {
    time: ['2026-12-24T12:00', '2026-12-24T13:00', '2026-12-24T14:00'],
    precipitation_probability: [0, 40, null],
    temperature_2m: [14, 13.6, 12.7],
    weather_code: [0, 61, 3],
    is_day: [1, 1, 1],
  },
  daily: {
    time: ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'],
    weather_code: [63, 63, 3, 71, 0],
    temperature_2m_max: [15.9, 7, 7.5, 3.9, 7.4],
    temperature_2m_min: [4.5, 3.6, 1.8, -3.4, -2.1],
    precipitation_probability_max: [100, 100, 64, 8, 0],
  },
})

// OpenWeather 空氣品質：最近 13 小時每小時一筆
export const airData = (components = {}, now = Date.now()) => {
  const hour = 60 * 60
  const last = Math.floor(now / 1000 / hour) * hour
  return {
    coord: { lon: 139.69, lat: 35.69 },
    list: Array.from({ length: 13 }, (_, i) => ({
      dt: last - (12 - i) * hour,
      main: { aqi: 2 },
      components: {
        ...{ co: 200, no: 0, no2: 10, o3: 40, so2: 5, pm2_5: 20, pm10: 25, nh3: 0 },
        ...components,
      },
    })),
  }
}
