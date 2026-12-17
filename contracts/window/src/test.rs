extern crate std;

use sameday_nav_mirror::{Asset as MirrorAsset, NavMirror, NavMirrorClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

use crate::{Asset, Config, Error, FundSettings, Window, WindowClient, MAX_BOOK};

const UNIT: i128 = 10_000_000; // 7 decimals, like every Stellar asset
const NAV: i128 = 108_371_900; // USTRY's mainnet NAV on 2026-12-16, 8 decimals
const DAY: u64 = 86_400;
const START: u64 = 1_797_400_000;

struct T<'a> {
    env: Env,
    window: WindowClient<'a>,
    oracle: NavMirrorClient<'a>,
    fund: Address,
    fund_admin: StellarAssetClient<'a>,
    fund_token: TokenClient<'a>,
    usd: TokenClient<'a>,
    usd_admin: StellarAssetClient<'a>,
    admin: Address,
    fee_to: Address,
}

impl<'a> T<'a> {
    fn new() -> Self {
        Self::with_fee(5)
    }

    fn with_fee(fee_bps: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);

        // The fund works like BENJI: holders need approval, and the issuer can
        // freeze and claw back.
        let issuer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(issuer.clone());
        sac.issuer().set_flag(IssuerFlags::RequiredFlag);
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
        let fund = sac.address();
        let usd = env.register_stellar_asset_contract_v2(Address::generate(&env));
        // The dollar works like USDC on mainnet: revocable, no approval needed.
        usd.issuer().set_flag(IssuerFlags::RevocableFlag);
        let usd = usd.address();

        let relayer = Address::generate(&env);
        let oracle_id = env.register(NavMirror, (relayer, 8u32));
        let oracle = NavMirrorClient::new(&env, &oracle_id);
        oracle.set_price(&MirrorAsset::Stellar(fund.clone()), &NAV, &START);
        oracle.set_price(
            &MirrorAsset::Other(symbol_short!("USDC")),
            &100_000_000,
            &START,
        );

        let admin = Address::generate(&env);
        let fee_to = Address::generate(&env);
        let config = Config {
            admin: admin.clone(),
            cash: usd.clone(),
            fee_to: fee_to.clone(),
            fee_bps,
            min_bid: 100 * UNIT,
            cash_oracle: oracle_id.clone(),
            cash_feed: Asset::Other(symbol_short!("USDC")),
            cash_max_age_secs: DAY,
            max_depeg_bps: 50,
        };
        let window_id = env.register(Window, (config,));
        let window = WindowClient::new(&env, &window_id);
        window.list_fund(&fund, &settings(&env, &oracle_id, &fund));

        T {
            window,
            oracle,
            fund_admin: StellarAssetClient::new(&env, &fund),
            fund_token: TokenClient::new(&env, &fund),
            usd_admin: StellarAssetClient::new(&env, &usd),
            usd: TokenClient::new(&env, &usd),
            fund,
            admin,
            fee_to,
            env,
        }
    }

    fn approved_buyer(&self, cash: i128) -> Address {
        let who = Address::generate(&self.env);
        self.fund_admin.set_authorized(&who, &true);
        self.usd_admin.mint(&who, &cash);
        who
    }

    fn holder(&self, shares: i128) -> Address {
        let who = Address::generate(&self.env);
        self.fund_admin.set_authorized(&who, &true);
        self.fund_admin.mint(&who, &shares);
        who
    }

    fn bid(&self, buyer: &Address, cash: i128, discount_bps: u32) -> u64 {
        self.window.place_bid(
            buyer,
            &self.fund,
            &cash,
            &discount_bps,
            &(NAV * 2),
            &(self.now() + 7 * DAY),
        )
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn set_nav(&self, price: i128, at: u64) {
        self.oracle
            .set_price(&MirrorAsset::Stellar(self.fund.clone()), &price, &at);
    }

    fn set_usdc(&self, price: i128, at: u64) {
        self.oracle
            .set_price(&MirrorAsset::Other(symbol_short!("USDC")), &price, &at);
    }

    fn advance(&self, secs: u64) {
        self.env.ledger().set_timestamp(self.now() + secs);
    }
}

fn settings(env: &Env, oracle: &Address, fund: &Address) -> FundSettings {
    let _ = env;
    FundSettings {
        oracle: oracle.clone(),
        feed: Asset::Stellar(fund.clone()),
        max_age_secs: DAY + 3_600,
        max_move_bps: 50,
        redemption_days: 1,
    }
}

/// Cash for `shares` at `bps` under NAV, computed the slow way.
fn expected(shares: i128, bps: i128) -> i128 {
    shares * NAV * (10_000 - bps) / (100_000_000 * 10_000)
}

#[test]
fn sells_into_the_best_bids_first() {
    let t = T::new();
    let cheap = t.approved_buyer(1_000 * UNIT);
    let best = t.approved_buyer(1_000 * UNIT);
    let worst = t.approved_buyer(1_000 * UNIT);
    t.bid(&cheap, 1_000 * UNIT, 30);
    t.bid(&best, 1_000 * UNIT, 8);
    t.bid(&worst, 1_000 * UNIT, 150);
    let seller = t.holder(1_500 * UNIT);

    let quote = t.window.quote(&seller, &t.fund, &(1_500 * UNIT));
    let receipt = t.window.sell(&seller, &t.fund, &(1_500 * UNIT), &0);
    assert_eq!(quote, receipt);

    // 1,000 USD at 8 bps buys this many shares; the rest goes to the 30 bps bid.
    let first = 1_000 * UNIT * 100_000_000 * 10_000 / (NAV * 9_992);
    let second = 1_500 * UNIT - first;
    assert_eq!(receipt.fills.len(), 2);
    assert_eq!(receipt.fills.get(0).unwrap().buyer, best);
    assert_eq!(receipt.fills.get(0).unwrap().shares, first);
    assert_eq!(receipt.fills.get(1).unwrap().buyer, cheap);
    assert_eq!(receipt.fills.get(1).unwrap().shares, second);

    let gross = expected(first, 8) + expected(second, 30);
    assert_eq!(receipt.fee, gross * 5 / 10_000);
    assert_eq!(receipt.cash, gross - receipt.fee);
    assert_eq!(t.usd.balance(&seller), receipt.cash);
    assert_eq!(t.window.fees(), receipt.fee);
    assert_eq!(t.window.collect_fees(), receipt.fee);
    assert_eq!(t.usd.balance(&t.fee_to), receipt.fee);
    assert_eq!(t.window.fees(), 0);
    assert_eq!(t.fund_token.balance(&best), first);
    assert_eq!(t.fund_token.balance(&cheap), second);
    assert_eq!(t.fund_token.balance(&seller), 0);
    assert_eq!(t.fund_token.balance(&worst), 0);
    // About 1,622.85 USD for 1,500 shares at a NAV of 1.083719.
    assert!(receipt.cash > 1_622 * UNIT && receipt.cash < 1_624 * UNIT);
}

#[test]
fn the_contract_never_holds_or_needs_approval_for_fund_shares() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    t.bid(&buyer, 1_000 * UNIT, 10);
    let seller = t.holder(500 * UNIT);
    t.window.sell(&seller, &t.fund, &(500 * UNIT), &0);

    assert_eq!(t.fund_token.balance(&t.window.address), 0);
    assert!(!t.fund_admin.authorized(&t.window.address));
    // Unspent bid cash and uncollected fees are all the contract holds.
    let left = t.window.bid(&1).cash;
    assert_eq!(t.usd.balance(&t.window.address), left + t.window.fees());
}

#[test]
fn issuer_controls_still_apply_to_every_trade() {
    let t = T::new();
    let frozen = t.approved_buyer(1_000 * UNIT);
    let fine = t.approved_buyer(1_000 * UNIT);
    t.bid(&frozen, 1_000 * UNIT, 5);
    t.bid(&fine, 1_000 * UNIT, 20);

    // The issuer freezes the best bidder after it bid. The sale skips it.
    t.fund_admin.set_authorized(&frozen, &false);
    let seller = t.holder(100 * UNIT);
    let receipt = t.window.sell(&seller, &t.fund, &(100 * UNIT), &0);
    assert_eq!(receipt.fills.len(), 1);
    assert_eq!(receipt.fills.get(0).unwrap().buyer, fine);
    assert_eq!(t.fund_token.balance(&frozen), 0);

    // Clawback still reaches shares bought here.
    t.fund_admin.clawback(&fine, &(10 * UNIT));
    assert_eq!(t.fund_token.balance(&fine), 90 * UNIT);

    // A frozen seller cannot sell at all.
    let seller2 = t.holder(50 * UNIT);
    t.fund_admin.set_authorized(&seller2, &false);
    assert!(t
        .window
        .try_sell(&seller2, &t.fund, &(50 * UNIT), &0)
        .is_err());
}

#[test]
fn only_approved_holders_can_bid() {
    let t = T::new();
    let stranger = Address::generate(&t.env);
    t.usd_admin.mint(&stranger, &(1_000 * UNIT));
    let r = t.window.try_place_bid(
        &stranger,
        &t.fund,
        &(500 * UNIT),
        &10,
        &NAV,
        &(t.now() + DAY),
    );
    assert_eq!(r, Err(Ok(Error::BuyerNotApproved)));
}

#[test]
fn a_failed_transfer_moves_nothing() {
    let t = T::new();
    let a = t.approved_buyer(1_000 * UNIT);
    let b = t.approved_buyer(1_000 * UNIT);
    t.bid(&a, 1_000 * UNIT, 5);
    t.bid(&b, 1_000 * UNIT, 20);
    // The quote assumes the seller has the shares; the transfers do not.
    let seller = t.holder(10 * UNIT);
    assert!(t.window.try_quote(&seller, &t.fund, &(50 * UNIT)).is_ok());
    let r = t.window.try_sell(&seller, &t.fund, &(50 * UNIT), &0);
    assert_eq!(r, Err(Ok(Error::NotEnoughCash)));
    assert_eq!(t.fund_token.balance(&seller), 10 * UNIT);
    assert_eq!(t.window.bid(&1).cash, 1_000 * UNIT);
    assert_eq!(t.window.bid(&2).cash, 1_000 * UNIT);
}

#[test]
fn refuses_old_future_and_missing_prices() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    t.bid(&buyer, 1_000 * UNIT, 10);
    let seller = t.holder(10 * UNIT);

    t.advance(DAY + 3_601);
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(10 * UNIT), &0),
        Err(Ok(Error::StalePrice))
    );
    t.set_usdc(100_000_000, t.now());

    t.set_nav(NAV, t.now() + 61);
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(10 * UNIT), &0),
        Err(Ok(Error::PriceFromFuture))
    );

    t.set_nav(0, t.now());
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(10 * UNIT), &0),
        Err(Ok(Error::NoPrice))
    );

    t.set_nav(NAV, t.now());
    assert!(t
        .window
        .try_sell(&seller, &t.fund, &(10 * UNIT), &0)
        .is_ok());
}

#[test]
fn a_nav_jump_stops_sales_and_the_band_widens_one_day_at_a_time() {
    let t = T::new();
    let buyer = t.approved_buyer(10_000 * UNIT);
    t.window.place_bid(
        &buyer,
        &t.fund,
        &(10_000 * UNIT),
        &10,
        &(NAV * 2),
        &(t.now() + 30 * DAY),
    );
    let seller = t.holder(100 * UNIT);

    // 50 bps a day is allowed; 80 bps on the same day is not.
    t.set_nav(NAV * 10_080 / 10_000, t.now());
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(UNIT), &0),
        Err(Ok(Error::PriceJump))
    );
    t.set_nav(NAV * 9_920 / 10_000, t.now());
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(UNIT), &0),
        Err(Ok(Error::PriceJump))
    );

    // A day later the band is 100 bps, so the same price is fine.
    t.advance(DAY);
    t.set_usdc(100_000_000, t.now());
    t.set_nav(NAV * 10_080 / 10_000, t.now());
    assert!(t.window.try_sell(&seller, &t.fund, &(UNIT), &0).is_ok());

    // That sale moved the reference, so the band starts again from there.
    let reference = t.window.fund(&t.fund).reference;
    assert_eq!(reference.price, NAV * 10_080 / 10_000);
    t.set_nav(NAV * 10_080 / 10_000 * 10_060 / 10_000, t.now());
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(UNIT), &0),
        Err(Ok(Error::PriceJump))
    );
}

#[test]
fn many_small_steps_on_one_day_cannot_walk_the_price() {
    let t = T::new();
    let buyer = t.approved_buyer(10_000 * UNIT);
    t.bid(&buyer, 10_000 * UNIT, 10);
    let seller = t.holder(100 * UNIT);
    let mut price = NAV;
    for _ in 0..3 {
        price = price * 10_040 / 10_000;
        t.advance(60);
        t.set_nav(price, t.now());
        let _ = t.window.try_sell(&seller, &t.fund, &(UNIT), &0);
        let _ = t.window.try_sync_reference(&t.fund);
    }
    assert_eq!(t.window.fund(&t.fund).reference.price, NAV);
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(UNIT), &0),
        Err(Ok(Error::PriceJump))
    );
}

#[test]
fn stops_when_the_dollar_is_off_peg() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    t.bid(&buyer, 1_000 * UNIT, 10);
    let seller = t.holder(10 * UNIT);
    t.set_usdc(99_400_000, t.now());
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &(10 * UNIT), &0),
        Err(Ok(Error::CashOffPeg))
    );
    t.set_usdc(99_600_000, t.now());
    assert!(t
        .window
        .try_sell(&seller, &t.fund, &(10 * UNIT), &0)
        .is_ok());
}

#[test]
fn buyers_cap_the_nav_they_pay() {
    let t = T::new();
    let careful = t.approved_buyer(1_000 * UNIT);
    let other = t.approved_buyer(1_000 * UNIT);
    t.window.place_bid(
        &careful,
        &t.fund,
        &(1_000 * UNIT),
        &5,
        &NAV,
        &(t.now() + DAY),
    );
    t.bid(&other, 1_000 * UNIT, 25);
    t.set_nav(NAV + 1, t.now());
    let seller = t.holder(10 * UNIT);
    let r = t.window.sell(&seller, &t.fund, &(10 * UNIT), &0);
    assert_eq!(r.fills.get(0).unwrap().buyer, other);
}

#[test]
fn all_or_nothing_with_a_minimum() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    t.bid(&buyer, 1_000 * UNIT, 10);
    let seller = t.holder(2_000 * UNIT);

    let r = t.window.try_sell(&seller, &t.fund, &(2_000 * UNIT), &0);
    assert_eq!(r, Err(Ok(Error::NotEnoughCash)));
    assert_eq!(t.fund_token.balance(&seller), 2_000 * UNIT);
    assert_eq!(t.window.bid(&1).cash, 1_000 * UNIT);

    let q = t.window.quote(&seller, &t.fund, &(100 * UNIT));
    let r = t
        .window
        .try_sell(&seller, &t.fund, &(100 * UNIT), &(q.cash + 1));
    assert_eq!(r, Err(Ok(Error::BelowMinimum)));
    assert!(t
        .window
        .try_sell(&seller, &t.fund, &(100 * UNIT), &q.cash)
        .is_ok());
}

#[test]
fn sellers_skip_their_own_bids() {
    let t = T::new();
    let both = t.holder(100 * UNIT);
    t.usd_admin.mint(&both, &(1_000 * UNIT));
    t.bid(&both, 1_000 * UNIT, 1);
    let other = t.approved_buyer(1_000 * UNIT);
    t.bid(&other, 1_000 * UNIT, 40);
    let r = t.window.sell(&both, &t.fund, &(10 * UNIT), &0);
    assert_eq!(r.fills.get(0).unwrap().buyer, other);
}

#[test]
fn expired_bids_drop_out_but_stay_refundable() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    t.window.place_bid(
        &buyer,
        &t.fund,
        &(1_000 * UNIT),
        &5,
        &(NAV * 2),
        &(t.now() + 3_600),
    );
    let late = t.approved_buyer(1_000 * UNIT);
    t.bid(&late, 1_000 * UNIT, 50);
    t.advance(3_601);
    let seller = t.holder(10 * UNIT);
    let r = t.window.sell(&seller, &t.fund, &(10 * UNIT), &0);
    assert_eq!(r.fills.get(0).unwrap().buyer, late);
    assert_eq!(t.window.book(&t.fund).len(), 1);
    assert_eq!(t.window.cancel_bid(&1), 1_000 * UNIT);
    assert_eq!(t.usd.balance(&buyer), 1_000 * UNIT);
}

#[test]
fn cancelling_works_when_everything_else_is_broken() {
    let t = T::new();
    let buyer = t.approved_buyer(1_000 * UNIT);
    let id = t.bid(&buyer, 1_000 * UNIT, 10);
    t.window.set_paused(&t.fund, &true);
    t.set_nav(0, 0);
    t.fund_admin.set_authorized(&buyer, &false);
    assert_eq!(t.window.cancel_bid(&id), 1_000 * UNIT);
    assert_eq!(t.usd.balance(&buyer), 1_000 * UNIT);
    assert_eq!(t.window.try_bid(&id), Err(Ok(Error::UnknownBid)));
    assert_eq!(t.window.try_cancel_bid(&id), Err(Ok(Error::UnknownBid)));
}

#[test]
fn a_full_book_takes_only_better_prices() {
    let t = T::new();
    // The test host's own bookkeeping runs out here, not the contract's budget:
    // scripts/stress.ts measures this case on testnet.
    t.env.cost_estimate().budget().reset_unlimited();
    for i in 0..MAX_BOOK {
        let b = t.approved_buyer(100 * UNIT);
        t.bid(&b, 100 * UNIT, 100 + i);
    }
    let late = t.approved_buyer(200 * UNIT);
    let r = t
        .window
        .try_place_bid(&late, &t.fund, &(100 * UNIT), &500, &NAV, &(t.now() + DAY));
    assert_eq!(r, Err(Ok(Error::BookFull)));

    let id = t.bid(&late, 100 * UNIT, 50);
    let book = t.window.book(&t.fund);
    assert_eq!(book.len(), MAX_BOOK);
    assert_eq!(book.get(0).unwrap().id, id);
    // The pushed-out bid keeps its cash and can take it back.
    let worst = MAX_BOOK as u64;
    assert_eq!(t.window.bid(&worst).cash, 100 * UNIT);
    assert_eq!(t.window.cancel_bid(&worst), 100 * UNIT);
}

#[test]
fn a_spent_bid_leaves_the_book() {
    let t = T::new();
    let buyer = t.approved_buyer(100 * UNIT);
    t.bid(&buyer, 100 * UNIT, 0);
    let seller = t.holder(1_000 * UNIT);
    let shares = 100 * UNIT * 100_000_000 / NAV;
    t.window.sell(&seller, &t.fund, &shares, &0);
    assert_eq!(t.window.book(&t.fund).len(), 0);
    assert!(t.window.bid(&1).cash < UNIT / 1_000_000 * 10);
}

#[test]
fn checks_bid_inputs() {
    let t = T::new();
    let b = t.approved_buyer(10_000 * UNIT);
    let w = &t.window;
    let f = &t.fund;
    let soon = t.now() + DAY;
    assert_eq!(
        w.try_place_bid(&b, f, &(99 * UNIT), &10, &NAV, &soon),
        Err(Ok(Error::BidTooSmall))
    );
    assert_eq!(
        w.try_place_bid(&b, f, &(100 * UNIT), &2_001, &NAV, &soon),
        Err(Ok(Error::DiscountTooHigh))
    );
    assert_eq!(
        w.try_place_bid(&b, f, &(100 * UNIT), &10, &NAV, &t.now()),
        Err(Ok(Error::BadExpiry))
    );
    assert_eq!(
        w.try_place_bid(&b, f, &(100 * UNIT), &10, &NAV, &(t.now() + 91 * DAY)),
        Err(Ok(Error::BadExpiry))
    );
    assert_eq!(
        w.try_place_bid(&b, f, &(100 * UNIT), &10, &0, &soon),
        Err(Ok(Error::InvalidAmount))
    );
    let seller = t.holder(UNIT);
    assert_eq!(
        w.try_sell(&seller, f, &0, &0),
        Err(Ok(Error::InvalidAmount))
    );
    let unknown = Address::generate(&t.env);
    assert_eq!(
        w.try_place_bid(&b, &unknown, &(100 * UNIT), &10, &NAV, &soon),
        Err(Ok(Error::UnknownFund))
    );
}

#[test]
fn paused_funds_take_no_bids_or_sales() {
    let t = T::new();
    let b = t.approved_buyer(1_000 * UNIT);
    t.bid(&b, 500 * UNIT, 10);
    t.window.set_paused(&t.fund, &true);
    let seller = t.holder(UNIT);
    assert_eq!(
        t.window.try_sell(&seller, &t.fund, &UNIT, &0),
        Err(Ok(Error::Paused))
    );
    assert_eq!(
        t.window
            .try_place_bid(&b, &t.fund, &(100 * UNIT), &10, &NAV, &(t.now() + DAY)),
        Err(Ok(Error::Paused))
    );
    t.window.set_paused(&t.fund, &false);
    assert!(t.window.try_sell(&seller, &t.fund, &UNIT, &0).is_ok());
}

#[test]
fn only_the_admin_lists_and_pauses() {
    let t = T::new();
    t.window.set_paused(&t.fund, &true);
    let auths = t.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, t.admin);
}

#[test]
fn sellers_and_buyers_sign_for_themselves() {
    let t = T::new();
    let b = t.approved_buyer(1_000 * UNIT);
    t.bid(&b, 1_000 * UNIT, 10);
    assert_eq!(t.env.auths()[0].0, b);
    let s = t.holder(UNIT);
    t.window.sell(&s, &t.fund, &UNIT, &0);
    assert_eq!(t.env.auths()[0].0, s);
}

#[test]
#[should_panic]
fn the_fee_is_capped() {
    T::with_fee(11);
}

#[test]
fn no_fee_means_the_seller_gets_everything() {
    let t = T::with_fee(0);
    let b = t.approved_buyer(1_000 * UNIT);
    t.bid(&b, 1_000 * UNIT, 10);
    let s = t.holder(100 * UNIT);
    let r = t.window.sell(&s, &t.fund, &(100 * UNIT), &0);
    assert_eq!(r.fee, 0);
    assert_eq!(r.cash, expected(100 * UNIT, 10));
}

#[test]
fn a_fee_account_that_cannot_receive_never_blocks_sales() {
    let t = T::new();
    let b = t.approved_buyer(1_000 * UNIT);
    t.bid(&b, 1_000 * UNIT, 10);
    // The fee account loses the right to hold cash.
    t.usd_admin.set_authorized(&t.fee_to, &false);
    let s = t.holder(100 * UNIT);
    let r = t.window.sell(&s, &t.fund, &(100 * UNIT), &0);
    assert!(r.fee > 0);
    assert!(t.window.try_collect_fees().is_err());
    assert_eq!(t.window.fees(), r.fee);
}

#[test]
fn a_bid_capped_below_nav_is_refused() {
    let t = T::new();
    let b = t.approved_buyer(1_000 * UNIT);
    let until = t.now() + DAY;
    let r = t
        .window
        .try_place_bid(&b, &t.fund, &(100 * UNIT), &0, &(NAV - 1), &until);
    assert_eq!(r, Err(Ok(Error::MaxNavTooLow)));
    assert_eq!(t.usd.balance(&b), 1_000 * UNIT);
}

#[test]
fn bids_that_cannot_trade_give_up_their_place_when_the_book_is_full() {
    let t = T::new();
    let until = t.now() + 7 * DAY;
    // Nineteen zero-discount bids that stop trading as soon as NAV ticks up,
    // and one from a buyer the issuer then freezes.
    let squatter = t.approved_buyer(1_900 * UNIT);
    for _ in 0..MAX_BOOK - 1 {
        t.window
            .place_bid(&squatter, &t.fund, &(100 * UNIT), &0, &NAV, &until);
    }
    let frozen = t.approved_buyer(100 * UNIT);
    let frozen_bid = t.bid(&frozen, 100 * UNIT, 0);
    t.fund_admin.set_authorized(&frozen, &false);
    t.advance(3_600);
    t.set_nav(NAV + 1, t.now());

    let desk = t.approved_buyer(1_000 * UNIT);
    let id = t.bid(&desk, 1_000 * UNIT, 10);
    let book = t.window.book(&t.fund);
    assert_eq!(book.len(), 1);
    assert_eq!(book.get(0).unwrap().id, id);
    // Everyone who lost a place can still take the cash back.
    assert_eq!(t.window.cancel_bid(&1), 100 * UNIT);
    assert_eq!(t.window.cancel_bid(&frozen_bid), 100 * UNIT);
}

#[test]
fn at_the_same_price_a_larger_bid_replaces_the_smallest() {
    let t = T::new();
    // The test host's own bookkeeping runs out here, not the contract's budget:
    // scripts/stress.ts measures this case on testnet.
    t.env.cost_estimate().budget().reset_unlimited();
    for i in 0..MAX_BOOK {
        let cash = if i == 7 { 100 } else { 200 } * UNIT;
        let b = t.approved_buyer(cash);
        t.bid(&b, cash, 0);
    }
    let desk = t.approved_buyer(1_000 * UNIT);
    let same = t
        .window
        .try_place_bid(&desk, &t.fund, &(100 * UNIT), &0, &NAV, &(t.now() + DAY));
    assert_eq!(same, Err(Ok(Error::BookFull)));

    let id = t.bid(&desk, 900 * UNIT, 0);
    let book = t.window.book(&t.fund);
    assert_eq!(book.len(), MAX_BOOK);
    assert_eq!(book.last().unwrap().id, id);
    assert!(book.iter().all(|b| b.id != 8));
    assert_eq!(t.window.cancel_bid(&8), 100 * UNIT);
}

#[test]
fn bids_can_be_placed_while_the_price_is_stale() {
    let t = T::new();
    t.advance(3 * DAY);
    let b = t.approved_buyer(100 * UNIT);
    t.bid(&b, 100 * UNIT, 10);
    assert_eq!(t.window.book(&t.fund).len(), 1);
}
