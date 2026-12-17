# Security notes

What could go wrong, what the contract does about it, and what it does not
cover. Every defence names the test that proves it
(`contracts/window/src/test.rs`). This is the author's own review, not an audit.

## Who can do what

| Role | Can | Cannot |
| --- | --- | --- |
| Admin | List a fund, change its settings (oracle included), pause it | Touch bids or fees in flight, change the fee, upgrade the code, block a cancel |
| Buyer | Bid and cancel own bids | Buy a fund the issuer has not approved them for |
| Seller | Sell own shares | Trade without signing, or receive less than `min_cash` |
| Fund issuer | Approve, freeze and claw back holders, as before | Be bypassed by a trade here |
| Anyone | Read, `sync_reference`, `collect_fees` (always to the fixed fee account) | Move anyone's cash or shares |

## Threats and defences

| Threat | Defence | Test |
| --- | --- | --- |
| The oracle reports a wrong price | Daily band around a reference that moves at most once a day | `a_nav_jump_stops_sales_and_the_band_widens_one_day_at_a_time`, `many_small_steps_on_one_day_cannot_walk_the_price` |
| The oracle stops, or dates a price in the future | Age and clock checks stop sales | `refuses_old_future_and_missing_prices` |
| The dollar token loses its peg | Sales stop beyond 0.5% | `stops_when_the_dollar_is_off_peg` |
| Cash gets trapped | `cancel_bid` ignores the oracle, the issuer, the pause and the book | `cancelling_works_when_everything_else_is_broken`, `expired_bids_drop_out_but_stay_refundable` |
| A frozen buyer blocks the queue | Its transfer fails alone and the sale moves on | `issuer_controls_still_apply_to_every_trade` |
| Someone fills the book with bids that never trade | Such bids are refused, or lose their place first when the book is full | `a_bid_capped_below_nav_is_refused`, `bids_that_cannot_trade_give_up_their_place_when_the_book_is_full` |
| Someone fills the book with tiny bids | At the same price, more cash replaces the smallest bid | `at_the_same_price_a_larger_bid_replaces_the_smallest` |
| The fee account breaks | Fees wait in the contract | `a_fee_account_that_cannot_receive_never_blocks_sales` |
| A sale is half done | Any unfilled share reverts everything | `all_or_nothing_with_a_minimum`, `a_failed_transfer_moves_nothing` |
| The book grows past network limits | 20 bids at most; worst case measured on testnet | [`stress-testnet.json`](stress-testnet.json) |

Two of these came from reviewing the contract after it first worked on testnet:
fees used to be sent during the sale, and zero-discount bids with an unreachable
NAV cap could hold all 20 places. Both are fixed, with tests.

## What is left

- **The admin chooses the oracle.** A dishonest admin could point a fund at a
  bad feed. Each buyer's `max_nav` and each seller's `min_cash` bound the loss on
  a trade, but on mainnet the admin should be a multisig with a delay.
- **NAV is updated about once a day.** Between updates a sale settles at the last
  published NAV. For a treasury fund that is about one basis point a day.
- **A slow drift inside the band is accepted.** The guard stops jumps. It cannot
  tell a wrong price from a right one when both are within the band.
- **The testnet mirror trusts its relayer.** It exists because RedStone's feeds
  for these funds are on mainnet. On mainnet the window reads RedStone directly.
- **The cash issuer can freeze balances,** as with any regulated stablecoin.
