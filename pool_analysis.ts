interface Pool {
    id: string;
    mintA: string;
    mintB: string;
    tvl: number;
    week: {
      volume: number;
      volumeFee: number;
      [key: string]: any;
    };
    [key: string]: any;
  }
  
  interface PriceData {
    price: number;
    date: Date;
  }
  
  interface PoolWithMetrics {
    poolId: string;
    mintA: string;
    mintB: string;
    weeklyYieldPercent: number;
    volatility30d: number | null;
    tvlUSD: number;
    weeklyFeesUSD: number;
  }
  
  // Fetch prices from DefiLlama coins API
  const getPrices_ = async (chain: string, addr: string, span: number): Promise<PriceData[]> => {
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
      console.error(`Failed to fetch prices for ${chain}:${addr}:`, e);
      return [];
    }
  };
  
  // Build ratio series (tokenA / tokenB) aligned by timestamp
  const computePriceRatioSeries_ = (
    pricesA: PriceData[],
    pricesB: PriceData[]
  ): PriceData[] => {
    if (pricesA.length === 0 || pricesB.length === 0) return [];

    const mapB = new Map<number, number>();
    for (const p of pricesB) {
      mapB.set(p.date.getTime(), p.price);
    }

    const ratioSeries: PriceData[] = [];
    for (const a of pricesA) {
      const t = a.date.getTime();
      const pb = mapB.get(t);
      if (pb && pb > 0 && a.price > 0) {
        ratioSeries.push({ price: a.price / pb, date: a.date });
      }
    }

    // Fallback: if timestamps don't match exactly, align by nearest index length
    if (ratioSeries.length === 0) {
      const n = Math.min(pricesA.length, pricesB.length);
      for (let i = pricesA.length - n, j = pricesB.length - n; i < pricesA.length && j < pricesB.length; i++, j++) {
        const pa = pricesA[i].price;
        const pb = pricesB[j].price;
        if (pa > 0 && pb > 0) {
          const date = pricesA[i].date || pricesB[j].date;
          ratioSeries.push({ price: pa / pb, date });
        }
      }
    }

    return ratioSeries;
  };

  // Compute daily volatility (%)
  const computeDailyVolPct_ = (
    prices: PriceData[],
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
  
  // Calculate weekly yield percentage
  const calculateWeeklyYield = (pool: Pool): number => {
    if (!pool.week || !pool.tvl || pool.tvl === 0) return 0;
    
    const weeklyFeesUSD = pool.week.volumeFee || 0;
    return (weeklyFeesUSD / pool.tvl) * 100;
  };
  
  // Get token address from mint (Solana tokens)
  const getTokenAddress = (mint: string): string => {
    // For Solana, the mint address is the token address
    return mint;
  };
  
  // Determine which token to use for volatility calculation
  // (Kept for compatibility but not used anymore; volatility now uses A/B ratio)
  const getPrimaryTokenForVolatility = (pool: Pool): {chain: string, address: string} => {
    return { chain: 'solana', address: getTokenAddress(pool.mintA) };
  };
   
  // Calculate volatility for a pool
  const calculateVolatilityForPool = async (pool: Pool): Promise<number | null> => {
    try {
      // Fetch both token price series (Solana mints as addresses)
      const [pricesA, pricesB] = await Promise.all([
        getPrices_('solana', getTokenAddress(pool.mintA), 30),
        getPrices_('solana', getTokenAddress(pool.mintB), 30)
      ]);

      if (pricesA.length === 0 || pricesB.length === 0) {
        console.log(`No price data for pair ${pool.mintA}/${pool.mintB}`);
        return null;
      }

      // Build ratio A/B series and compute volatility on that
      const ratioSeries = computePriceRatioSeries_(pricesA, pricesB);
      if (ratioSeries.length < 2) return null;

      const volatility = computeDailyVolPct_(ratioSeries, 30); // 30-day window
      return volatility;
    } catch (error) {
      console.error(`Error calculating volatility for pool ${pool.id}:`, error);
      return null;
    }
  };
  
  // Main function to process pools
  const analyzeTopPools = async (pools: Pool[], topN: number = 20): Promise<PoolWithMetrics[]> => {
    console.log(`Processing ${pools.length} pools...`);
  
    // Step 1: Calculate weekly yield for all pools
    const poolsWithYield = pools.map(pool => ({
      pool,
      weeklyYieldPercent: calculateWeeklyYield(pool)
    }));
  
    // Step 2: Filter out invalid pools (zero yield or TVL)
    const validPools = poolsWithYield.filter(item => 
      item.weeklyYieldPercent > 0 && item.pool.tvl > 0
    );
  
    // Step 3: Sort by weekly yield (descending)
    const sortedPools = validPools.sort((a, b) => 
      b.weeklyYieldPercent - a.weeklyYieldPercent
    );
  
    // Step 4: Take top N pools
    const topPools = sortedPools.slice(0, topN);
  
    console.log(`Selected top ${topPools.length} pools by yield`);
  
    // Step 5: Calculate volatility for each top pool
    const results: PoolWithMetrics[] = [];
  
    for (const item of topPools) {
      const pool = item.pool;
      
      console.log(`Calculating volatility for pool ${pool.id}...`);
      
      const volatility = await calculateVolatilityForPool(pool);
      
      results.push({
        poolId: pool.id,
        mintA: pool.mintA,
        mintB: pool.mintB,
        weeklyYieldPercent: item.weeklyYieldPercent,
        volatility30d: volatility,
        tvlUSD: pool.tvl,
        weeklyFeesUSD: pool.week.volumeFee || 0
      });
  
      // Add delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  
    return results;
  };
  
  // Utility function to format results
  const formatResults = (results: PoolWithMetrics[]): string => {
    return results.map((pool, index) => 
      `${index + 1}. ${pool.poolId.slice(0, 8)}... - ` +
      `Yield: ${pool.weeklyYieldPercent.toFixed(2)}% - ` +
      `Volatility: ${pool.volatility30d !== null ? pool.volatility30d.toFixed(2) + '%' : 'N/A'} - ` +
      `TVL: $${pool.tvlUSD.toFixed(2)}`
    ).join('\n');
  };
  
  // Example usage
  const main = async () => {
    try {
      // Fetch pools from Raydium API (you'll need to implement this)
      const pools = await fetchRaydiumPools(); // Your implementation here
      
      // Analyze top 20 pools
      const results = await analyzeTopPools(pools, 20);
      
      // Sort results by yield (already sorted, but just in case)
      const sortedResults = results.sort((a, b) => 
        b.weeklyYieldPercent - a.weeklyYieldPercent
      );
      
      console.log('\n=== TOP 20 POOLS ANALYSIS ===');
      console.log(formatResults(sortedResults));
      
      // Save to file or database
      const output = {
        timestamp: new Date().toISOString(),
        results: sortedResults
      };
      
      // Save as JSON file
      const fs = require('fs').promises;
      await fs.writeFileSync('top_pools_analysis.json', JSON.stringify(output, null, 2));
      
      return output;
      
    } catch (error) {
      console.error('Error in main analysis:', error);
      throw error;
    }
  };
  
  // Helper function to fetch Raydium pools (you need to implement this)
  const fetchRaydiumPools = async (): Promise<Pool[]> => {
    try {
      const response = await fetch('https://api.raydium.io/v2/ammV3/ammPools');
      const data = await response.json();
      return data.data || [];
    } catch (error) {
      console.error('Failed to fetch Raydium pools:', error);
      return [];
    }
  };
  
  // Enhanced version with error handling and caching
  class PoolAnalyzer {
    private cache = new Map<string, PriceData[]>();
    private readonly RATE_LIMIT_DELAY = 200;
  
    async analyzeWithRetry(pools: Pool[], topN: number = 20, maxRetries: number = 3): Promise<PoolWithMetrics[]> {
      const results = await analyzeTopPools(pools, topN);
      
      // Retry for pools that failed volatility calculation
      const failedPools = results.filter(pool => pool.volatility30d === null);
      
      if (failedPools.length > 0 && maxRetries > 0) {
        console.log(`Retrying ${failedPools.length} failed pools...`);
        
        for (const poolData of failedPools) {
          const originalPool = pools.find(p => p.id === poolData.poolId);
          if (originalPool) {
            const retryVolatility = await this.calculateVolatilityWithRetry(originalPool, maxRetries);
            poolData.volatility30d = retryVolatility;
            await new Promise(resolve => setTimeout(resolve, this.RATE_LIMIT_DELAY));
          }
        }
      }
      
      return results;
    }
  
    private async calculateVolatilityWithRetry(pool: Pool, retries: number): Promise<number | null> {
      for (let attempt = 1; attempt <= retries; attempt++) {
        try {
          const volatility = await calculateVolatilityForPool(pool);
          if (volatility !== null) return volatility;
          
          await new Promise(resolve => setTimeout(resolve, this.RATE_LIMIT_DELAY * attempt));
        } catch (error) {
          console.log(`Attempt ${attempt} failed for pool ${pool.id}`);
        }
      }
      return null;
    }
  }
  
  // Run the analysis
  main().catch(console.error);