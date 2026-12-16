#!/usr/bin/env bash
# Deploys the whole Sameday demo to Stellar testnet from nothing and writes the
# addresses to deployments/testnet.json. Safe to run again: it makes new
# accounts and contracts each time.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
TAG=${TAG:-sameday}
# Issuers are new on every run: an asset's admin can only be handed over once.
RUN=$(date +%s)
# Reflector's public testnet oracle (External CEXs & DEXs) for the USDC peg.
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63
FUNDS=(tUSDY tJTRSY)
REDEMPTION_DAYS=(3 1)

key() { stellar keys address "$1" 2>/dev/null || { stellar keys generate "$1" --network $NET --fund >/dev/null && stellar keys address "$1"; }; }
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --quiet --network $NET --source-account "$src" --id "$id" -- "$@"; }

echo "Building contracts"
stellar contract build --quiet >/dev/null 2>&1 || stellar contract build
WASM=target/wasm32v1-none/release

ADMIN=$(key $TAG-admin)
ISSUER=$(key $TAG-issuer-$RUN)
RELAYER=$(key $TAG-relayer)
# The test dollar comes from its own issuer with no approval flag, like USDC.
CASH_ISSUER=$(key $TAG-cash-issuer-$RUN)
echo "admin $ADMIN, fund issuer $ISSUER, cash issuer $CASH_ISSUER, relayer $RELAYER"

echo "Issuer flags: holders need approval, issuer can freeze and claw back"
stellar tx new set-options --network $NET --source-account $TAG-issuer-$RUN \
  --set-required --set-revocable --set-clawback-enabled --quiet >/dev/null

declare -A SAC
deploy_asset() {
  stellar contract asset deploy --network $NET --source-account "$1" --asset "$2:$3" --quiet >/dev/null 2>&1 || true
  SAC[$2]=$(stellar contract id asset --network $NET --asset "$2:$3")
  echo "$2 ${SAC[$2]}"
}
deploy_asset $TAG-cash-issuer-$RUN tUSD "$CASH_ISSUER"
for code in "${FUNDS[@]}"; do deploy_asset $TAG-issuer-$RUN "$code" "$ISSUER"; done

echo "Demo issuer contract, then hand it the admin role of each asset"
GRANTS="[{\"token\":\"${SAC[tUSD]}\",\"amount\":\"100000000000\",\"needs_approval\":false}"
for code in "${FUNDS[@]}"; do
  GRANTS+=",{\"token\":\"${SAC[$code]}\",\"amount\":\"10000000000\",\"needs_approval\":true}"
done
GRANTS+="]"
DEMO=$(stellar contract deploy --quiet --network $NET --source-account $TAG-admin \
  --wasm $WASM/sameday_demo_issuer.wasm -- --grants "$GRANTS")
inv "${SAC[tUSD]}" $TAG-cash-issuer-$RUN set_admin --new_admin "$DEMO" >/dev/null
for code in "${FUNDS[@]}"; do
  inv "${SAC[$code]}" $TAG-issuer-$RUN set_admin --new_admin "$DEMO" >/dev/null
done

echo "NAV mirror (8 decimals, like RedStone)"
MIRROR=$(stellar contract deploy --quiet --network $NET --source-account $TAG-admin \
  --wasm $WASM/sameday_nav_mirror.wasm -- --relayer "$RELAYER" --decimals 8)

cat > deployments/testnet.json <<J
{
  "network": "testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "admin": "$ADMIN",
  "issuer": "$ISSUER",
  "relayer": "$RELAYER",
  "demoIssuer": "$DEMO",
  "navMirror": "$MIRROR",
  "cashOracle": "$REFLECTOR",
  "cash": { "code": "tUSD", "issuer": "$CASH_ISSUER", "contract": "${SAC[tUSD]}" },
  "funds": [
    { "code": "tUSDY", "contract": "${SAC[tUSDY]}", "mirrors": "USDY", "mainnetFeed": "CB3YA656OYIHU57657I5KGSBRHE5I3OZU4VFC22PYAOANFZHEWNYGAGP", "issuer": "Ondo", "redemptionDays": 3 },
    { "code": "tJTRSY", "contract": "${SAC[tJTRSY]}", "mirrors": "deJTRSY", "mainnetFeed": "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV", "issuer": "Centrifuge (Janus Henderson Anemoy Treasury)", "redemptionDays": 1 }
  ],
  "window": null
}
J

echo "Copy today's mainnet NAVs to the mirror"
RELAYER_SECRET=$(stellar keys secret $TAG-relayer) node scripts/mirror-nav.ts

echo "Window contract"
CONFIG="{\"admin\":\"$ADMIN\",\"cash\":\"${SAC[tUSD]}\",\"fee_to\":\"$ADMIN\",\"fee_bps\":5,\"min_bid\":\"1000000000\",\"cash_oracle\":\"$REFLECTOR\",\"cash_feed\":{\"Other\":\"USDC\"},\"cash_max_age_secs\":3600,\"max_depeg_bps\":50}"
WINDOW=$(stellar contract deploy --quiet --network $NET --source-account $TAG-admin \
  --wasm $WASM/sameday_window.wasm -- --config "$CONFIG")
echo "window $WINDOW"
node -e 'const f="deployments/testnet.json",j=require("./"+f);j.window=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$WINDOW"

for i in "${!FUNDS[@]}"; do
  code=${FUNDS[$i]}
  inv "$WINDOW" $TAG-admin list_fund --fund "${SAC[$code]}" --settings \
    "{\"oracle\":\"$MIRROR\",\"feed\":{\"Stellar\":\"${SAC[$code]}\"},\"max_age_secs\":93600,\"max_move_bps\":50,\"redemption_days\":${REDEMPTION_DAYS[$i]}}" >/dev/null
  echo "listed $code"
done
echo "Done. Next: npm run seed"
