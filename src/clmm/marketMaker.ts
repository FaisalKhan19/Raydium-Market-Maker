import { CLMM_PROGRAM_ID, DEVNET_PROGRAM_ID, TickUtils, Raydium } from '@raydium-io/raydium-sdk-v2'
import { initSdk } from '../config'
import cron from 'node-cron'
import Decimal from 'decimal.js'
import { PoolUtils } from '@raydium-io/raydium-sdk-v2'
import { txVersion } from '../config'
import BN from 'bn.js'

let raydium: Raydium | undefined
const poolId = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv"
const createDeviation = !isNaN(Number(process.argv[3])) ? Number(process.argv[3]) : 2.0
const closeDeviation = !isNaN(Number(process.argv[4])) ? Number(process.argv[4]) : 1.5
const inputBaseAmount = !isNaN(Number(process.argv[5])) ? new BN(process.argv[5]) : new BN(10000)
const graceMinutes = !isNaN(Number(process.argv[6])) ? Number(process.argv[6]) : 5
const graceMs = graceMinutes * 60 * 1000
const usdPerPosition = !isNaN(Number(process.argv[7])) ? Number(process.argv[7]) : 2

// track when a position first went out of range, keyed by nft mint
const outOfRangeSince: Record<string, number> = {}

async function checkPosition() {
  if (!poolId) {
    console.log('please provide pool id')
    return
  }

  if (!raydium) raydium = await initSdk()

  const data = await raydium.clmm.getPoolInfoFromRpc(poolId)
  if (data.poolInfo) {
    console.log('running time:', Date.now())
    console.log(`\nConcentrated pool: ${poolId}`)
    console.log(`\nclose deviation setting: ${closeDeviation}%, create deviation setting: ${createDeviation}%`)
    console.log(`base amount(default): ${inputBaseAmount.toString()}, grace minutes: ${graceMinutes}, usdPerPosition: ${usdPerPosition}`)
    const currentPrice = new Decimal(data.poolInfo.price)
    const allPosition = await raydium.clmm.getOwnerPositionInfo({ programId: CLMM_PROGRAM_ID })
    const poolPositions = allPosition.filter((p) => p.poolId.toBase58() === poolId)

    poolPositions.forEach(async (position, idx) => {
      const priceLower = TickUtils.getTickPrice({
        poolInfo: data.poolInfo,
        tick: position.tickLower,
        baseIn: true,
      }).price
      const priceUpper = TickUtils.getTickPrice({
        poolInfo: data.poolInfo,
        tick: position.tickUpper,
        baseIn: true,
      }).price

      console.log(
        `\n===== position ${idx + 1} =====\n`,
        `current price: ${currentPrice}\n`,
        `priceLower: ${priceLower.toString()}\n`,
        `priceUpper: ${priceUpper.toString()}`
      )
      // Determine if current price is outside the position bounds with a closeDeviation buffer
      const deviation = new Decimal(closeDeviation).div(100)
      const closeLowerBound = priceLower.mul(new Decimal(1).sub(deviation))
      const closeUpperBound = priceUpper.mul(new Decimal(1).add(deviation))

      if (currentPrice.lt(closeLowerBound) || currentPrice.gt(closeUpperBound)) {
        const key = position.nftMint.toBase58()
        const firstSeen = outOfRangeSince[key]
        if (!firstSeen) {
          outOfRangeSince[key] = Date.now()
          console.log('\n⚠️ position out of range. Starting grace period before closing...')
          console.log(`firstSeen: ${new Date(outOfRangeSince[key]).toISOString()}, grace: ${graceMinutes}m`)
          return
        }

        const elapsed = Date.now() - firstSeen
        if (elapsed < graceMs) {
          const remainingSec = Math.max(0, Math.ceil((graceMs - elapsed) / 1000))
          console.log(`\n⏳ still out of range, waiting ${remainingSec}s before close`)
          return
        }

        console.log('\n⛔ close position triggered after grace period!')
        console.log(`closeLowerBound:${closeLowerBound}\ncurrentPrice:${currentPrice}\ncloseUpperBound: ${closeUpperBound}`)

        /* close position here */
        const { execute: executeClose } = await raydium!.clmm.decreaseLiquidity({
          poolInfo: data.poolInfo,
          poolKeys: data.poolKeys,
          ownerPosition: position,
          ownerInfo: {
            useSOLBalance: true,
            // if liquidity wants to decrease doesn't equal to position liquidity, set closePosition to false
            closePosition: true,
          },
          liquidity: position.liquidity,
          amountMinA: new BN(0),
          amountMinB: new BN(0),
          txVersion,
          // optional: set up priority fee here
          // computeBudgetConfig: {
          //   units: 600000,
          //   microLamports: 46591500,
          // },
        })
        await executeClose({ sendAndConfirm: true })
        delete outOfRangeSince[key]

        const [recreateLower, recreateUpper] = [
          currentPrice.mul((100 - createDeviation) / 100),
          currentPrice.mul((100 + createDeviation) / 100),
        ]
        console.log('\n ✅ create new position')
        console.log(`priceLower:${recreateLower}\npriceUpper: ${recreateUpper}`)

        /* create position here */
        const { tick: lowerTick } = TickUtils.getPriceAndTick({
          poolInfo: data.poolInfo,
          price: recreateLower,
          baseIn: true,
        })
        const { tick: upperTick } = TickUtils.getPriceAndTick({
          poolInfo: data.poolInfo,
          price: recreateUpper,
          baseIn: true,
        })

        const epochInfo = await raydium!.fetchEpochInfo()

        // determine if pool has USDC and use fixed USD allocation if so
        const mintASymbol = (data.poolInfo.mintA as any).symbol as string | undefined
        const mintBSymbol = (data.poolInfo.mintB as any).symbol as string | undefined
        const mintADecimals = (data.poolInfo.mintA as any).decimals as number | undefined
        const mintBDecimals = (data.poolInfo.mintB as any).decimals as number | undefined
        const usdcSide = mintASymbol === 'USDC' ? 'A' : mintBSymbol === 'USDC' ? 'B' : undefined
        const provideA = usdcSide === 'A'
        const baseForUsd = (() => {
          if (!usdcSide) return inputBaseAmount
          const dec = usdcSide === 'A' ? (mintADecimals ?? 6) : (mintBDecimals ?? 6)
          const units = new BN(10).pow(new BN(dec))
          // usdPerPosition assumed integer dollars
          return units.muln(usdPerPosition)
        })()
        const res = await PoolUtils.getLiquidityAmountOutFromAmountIn({
          poolInfo: data.poolInfo,
          slippage: 0,
          inputA: provideA ?? true,
          tickUpper: Math.max(lowerTick, upperTick),
          tickLower: Math.min(lowerTick, upperTick),
          amount: baseForUsd,
          add: true,
          amountHasFee: true,
          epochInfo,
        })

        const { execute: executeOpen } = await raydium!.clmm.openPositionFromBase({
          poolInfo: data.poolInfo,
          poolKeys: data.poolKeys,
          tickUpper: Math.max(lowerTick, upperTick),
          tickLower: Math.min(lowerTick, upperTick),
          base: provideA ? 'MintA' : 'MintB',
          ownerInfo: {
            useSOLBalance: true,
          },
          baseAmount: baseForUsd,
          otherAmountMax: provideA ? res.amountSlippageB.amount : (res as any).amountSlippageA.amount,
          txVersion,
          // optional: set up priority fee here
          //   computeBudgetConfig: {
          //     units: 600000,
          //     microLamports: 100000,
          //   },
        })
        await executeOpen({ sendAndConfirm: true })

        return
      }
      const key = position.nftMint.toBase58()
      if (outOfRangeSince[key]) delete outOfRangeSince[key]
      console.log('position in range, no action needed')
    })
  }
}

// run every minutes
const job = cron.schedule('*/1 * * * *', checkPosition, {
  scheduled: false,
})

if (poolId) {
  checkPosition()
  job.start()
} else {
  console.log('please provide pool id')
}
