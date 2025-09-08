const url: string = "https://yields.llama.fi/pools";

const fetchData = async () => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  const data = await response.json();
  return data.data || [];
};

// Extract fee from poolMeta string
const extractFee = (meta: any): number | null => {
  if (typeof meta === "string") {
    const match = meta.match(/(\d+\.?\d*)%/);
    if (match) {
      return parseFloat(match[1]);
    }
  }
  return null;
};

// Fetch prices from DefiLlama coins API
const getPrices = async (chain: string, addr: string, span: number) => {
  const url = `https://coins.llama.fi/chart/${chain}:${addr}?span=${span}`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const json = await response.json();
    const coin = Object.values(json.coins)[0] as any;
    const prices = coin.prices.map((p: any) => ({
      price: p[1],
      date: new Date(p[0] * 1000) // timestamp in seconds → ms
    }));
    return prices;
  } catch (e) {
    console.error(e);
    return [];
  }
};

// Compute daily volatility (%)
const computeDailyVolPct = (
  prices: { date: Date; price: number }[],
  windowDays: number
): number | null => {
  if (prices.length < 2) return null;

  const rets: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const p0 = prices[i - 1].price;
    const p1 = prices[i].price;
    if (p0 > 0 && p1 > 0) {
      rets.push(Math.log(p1 / p0));
    }
  }

  if (rets.length < 2) return null;

  const w = Math.min(windowDays - 1, rets.length);
  if (w < 2) return null;

  const window = rets.slice(-w);
  const mean = window.reduce((a, b) => a + b, 0) / window.length;
  const variance =
    window.reduce((a, b) => a + (b - mean) ** 2, 0) / (window.length - 1);
  const std = Math.sqrt(variance);

  return std * 100.0;
};

// Fetch implied volatility for SOL options expiring tomorrow
const getNextDayImpliedVol = async (): Promise<string | null> => {
  try {
    const resp = await fetch("https://eapi.binance.com/eapi/v1/mark");
    if (!resp.ok) throw new Error(`HTTP error! status: ${resp.status}`);
    const data = await resp.json();

    // Compute tomorrow's date in yymmdd (like "250907")
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);

    const y = tomorrow.getFullYear().toString().slice(-2);
    const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
    const d = String(tomorrow.getDate()).padStart(2, "0");
    const tomorrowCode = `${y}${m}${d}`;

    // Filter SOL options expiring tomorrow with positive delta
    const filtered = data
      .filter(
        (opt: any) =>
          opt.symbol.includes(`SOL-${tomorrowCode}`) &&
          parseFloat(opt.delta) > 0
      )
      .sort((a: any, b: any) => parseFloat(a.delta) - parseFloat(b.delta));

    if (filtered.length === 0) return null;

    return filtered[0].markIV; // string, like "1.2"
  } catch (err) {
    console.error(err);
    return null;
  }
};

// (async () => {
//   const pools = await fetchData();

//   // Filter only raydium pools
//   const raydiumPools = pools.filter((element: any) => element.project === "raydium-amm");

//   // Enrich with feeTier
//   const withFee = raydiumPools.map((pool: any) => ({
//     ...pool,
//     feeTier: extractFee(pool.poolMeta)
//   }));

//   // Filter by TVL > 200k
//   const filtered = withFee.filter((pool: any) => pool.tvlUsd > 200_000 && pool.feeTier !== null);

//   // Calculate metric
//   const withMetric = filtered.map((pool: any) => ({
//     ...pool,
//     metric: (pool.volumeUsd1d * (pool.feeTier / 100)) / pool.tvlUsd
//   }));

//   // Sort by metric descending
//   const ranked = withMetric.sort((a: any, b: any) => b.metric - a.metric);

//   console.log(ranked.slice(0, 10)); // top 10 pools
// })();



(async () => {
  const iv = await getNextDayImpliedVol();
  console.log("Next-day SOL implied vol:", iv);
})();
