import { aw } from "@raydium-io/raydium-sdk-v2/lib/api-d02dd7b5";
import { NewFuturesOrderParams, USDMClient, FuturesPositionV3 } from "binance";
const client = new USDMClient({
  api_key: 'I366XZQovEYC9e0Wxk98vyY6o0Pp3ZoomE8njXeUBfil3onDCeMzioC4lHePhzjE',
  api_secret: 'VEDdTzT01g76SHJavnBjzlo1E8ISEw2iXuDMcBbOmfLP8srE3YNWZfauhzpPW9qW',
});

// ---- 1. Get latest tick ----
export const getLatestTick = async (symbol: string) => {
  try {
    const tick = await client.getSymbolPriceTicker({symbol}); // returns all futures prices
    return tick; // e.g., tick["BTCUSDT"]
  } catch (err) {
    console.error("Error fetching tick:", err);
    return null;
  }
};

// ---- 2. Open position (long/short) ----
export const openPosition = async (
  symbol: string,
  orderParams: NewFuturesOrderParams,
  leverage = 10
) => {
  try {
    // set leverage first
    await client.setLeverage({ symbol, leverage });

    // open market order
    const result = await client.submitNewOrder(orderParams);
    return result;
  } catch (err) {
    console.error("Error opening position:", err);
    return null;
  }
};

// ---- 3. Close position for symbol ----
export const closePosition = async (symbol: string) => {
  try {
    // Get position information
    const positions = await client.getPositionsV3({ symbol });
    const position = positions[0] as FuturesPositionV3;

    if (!position || parseFloat(position.positionAmt.toString()) === 0) {
      console.log(`No open position found for ${symbol}`);
      return null;
    }

    const amount = Math.abs(parseFloat(position.positionAmt.toString()));

    // Create order parameters to close position
    const closeOrderParams: NewFuturesOrderParams = {
      symbol: symbol,
      side: parseFloat(position.positionAmt.toString()) > 0 ? "SELL" : "BUY",
      type: "MARKET",
      quantity: amount, // 🔑 convert number → string
    };

    // Submit order to close position
    const result = await client.submitNewOrder(closeOrderParams);
    return result;
  } catch (err) {
    console.error("Error closing position:", err);
    return null;
  }
};


const order: NewFuturesOrderParams = {
  symbol: "BTCUSDT",
  side: "BUY",
  type: "MARKET",
  quantity: 0.001,
};


( async () => {
  await closePosition("BTCUSDT")
  const tick = await getLatestTick("BTCUSDT")
  console.log("Price Tick", tick)
})();