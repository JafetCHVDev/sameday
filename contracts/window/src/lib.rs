//! Sameday: same-day cash for tokenized funds.
//!
//! Approved buyers lock cash and say how far below net asset value (NAV) they
//! will buy a fund. A holder sells into the best of those bids in one
//! transaction.
//!
//! The contract only ever holds cash. Fund shares move straight from seller to
//! buyer, so the issuer never has to approve a contract as a holder, and its
//! approval, freeze and clawback controls keep working on every trade.
#![no_std]

mod guard;
mod math;
mod oracle;
mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, panic_with_error,
    token::{StellarAssetClient, TokenClient},
    Address, Env, MuxedAddress, Vec,
};

pub use oracle::{Asset, PriceData};
pub use types::*;

const LEDGERS_PER_DAY: u32 = 17_280;
/// Bids live at most `MAX_BID_DAYS`, so their storage always outlives them.
const BID_TTL: u32 = 120 * LEDGERS_PER_DAY;
const INSTANCE_TTL: u32 = 120 * LEDGERS_PER_DAY;
const MAX_BID_SECS: u64 = 90 * 86_400;
/// Bids a sale can walk through. Keeps the worst case inside network limits.
pub const MAX_BOOK: u32 = 20;
pub const MAX_DISCOUNT_BPS: u32 = 2_000;
pub const MAX_FEE_BPS: u32 = 10;

#[contract]
pub struct Window;

#[contractimpl]
impl Window {
    /// The fee is fixed for the life of the contract, and there is no upgrade
    /// entry point: the admin can list and pause funds, never reach the cash.
    pub fn __constructor(env: Env, config: Config) {
        if config.fee_bps > MAX_FEE_BPS || config.min_bid <= 0 || config.max_depeg_bps > 1_000 {
            panic_with_error!(&env, Error::BadConfig);
        }
        env.storage().instance().set(&Key::Config, &config);
        env.storage().instance().set(&Key::NextBid, &1u64);
    }

    /// Lists a fund, or replaces its settings. Takes the current oracle price
    /// as the reference the price guard compares against. Admin only.
    pub fn list_fund(env: Env, fund: Address, settings: FundSettings) {
        let config = load_config(&env);
        config.admin.require_auth();
        if settings.max_move_bps == 0
            || settings.max_move_bps > 1_000
            || settings.max_age_secs == 0
            || fund == config.cash
            || TokenClient::new(&env, &fund).decimals()
                != TokenClient::new(&env, &config.cash).decimals()
        {
            panic_with_error!(&env, Error::BadConfig);
        }
        let price = guard::fresh_price(
            &env,
            &settings.oracle,
            &settings.feed,
            settings.max_age_secs,
        )
        .unwrap_or_else(|e| panic_with_error!(&env, e));
        let state = FundState {
            settings,
            paused: false,
            reference: Reference {
                price: price.price,
                at: price.timestamp,
            },
        };
        save_fund(&env, &fund, &state);
        let mut funds = Self::funds(env.clone());
        if !funds.contains(&fund) {
            funds.push_back(fund.clone());
            env.storage().instance().set(&Key::Funds, &funds);
        }
        FundListed {
            fund,
            nav: price.price,
        }
        .publish(&env);
    }

    /// Stops or resumes new bids and sales of one fund. Cancelling a bid keeps
    /// working while a fund is paused. Admin only.
    pub fn set_paused(env: Env, fund: Address, paused: bool) -> Result<(), Error> {
        load_config(&env).admin.require_auth();
        let mut state = load_fund(&env, &fund)?;
        state.paused = paused;
        save_fund(&env, &fund, &state);
        FundPaused { fund, paused }.publish(&env);
        Ok(())
    }

    /// Locks `cash` to buy `fund` at `discount_bps` below NAV. `max_nav` is the
    /// highest NAV, in oracle units, the buyer accepts. Returns the bid id.
    pub fn place_bid(
        env: Env,
        buyer: Address,
        fund: Address,
        cash: i128,
        discount_bps: u32,
        max_nav: i128,
        expires_at: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        let config = load_config(&env);
        let state = load_fund(&env, &fund)?;
        if state.paused {
            return Err(Error::Paused);
        }
        if cash < config.min_bid {
            return Err(Error::BidTooSmall);
        }
        if discount_bps > MAX_DISCOUNT_BPS {
            return Err(Error::DiscountTooHigh);
        }
        if max_nav <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now + MAX_BID_SECS {
            return Err(Error::BadExpiry);
        }
        if !can_hold(&env, &fund, &buyer) {
            return Err(Error::BuyerNotApproved);
        }
        // Bids stay open while the oracle is down, so fall back to the last
        // accepted price.
        let nav = guard::check_nav(&env, &state).map_or(state.reference.price, |p| p.price);
        if max_nav < nav {
            return Err(Error::MaxNavTooLow);
        }

        let id: u64 = env.storage().instance().get(&Key::NextBid).unwrap_or(1);
        let bid = Bid {
            id,
            buyer: buyer.clone(),
            fund: fund.clone(),
            cash,
            discount_bps,
            max_nav,
            expires_at,
            bought: 0,
        };
        insert_in_book(&env, &bid, nav)?;
        env.storage().instance().set(&Key::NextBid, &(id + 1));
        save_bid(&env, &bid);
        TokenClient::new(&env, &config.cash).transfer(
            &buyer,
            MuxedAddress::from(env.current_contract_address()),
            &cash,
        );
        BidPlaced {
            fund,
            buyer,
            id,
            cash,
            discount_bps,
            expires_at,
        }
        .publish(&env);
        Ok(id)
    }

    /// Returns a bid's unspent cash to its buyer. Always available: it does not
    /// depend on the oracle, the issuer, the admin or the fund being active.
    pub fn cancel_bid(env: Env, id: u64) -> Result<i128, Error> {
        let bid = load_bid(&env, id)?;
        bid.buyer.require_auth();
        let mut book = load_book(&env, &bid.fund);
        if let Some(i) = book.iter().position(|e| e.id == id) {
            book.remove(i as u32);
            save_book(&env, &bid.fund, &book);
        }
        env.storage().persistent().remove(&Key::Bid(id));
        if bid.cash > 0 {
            TokenClient::new(&env, &load_config(&env).cash).transfer(
                &env.current_contract_address(),
                MuxedAddress::from(bid.buyer.clone()),
                &bid.cash,
            );
        }
        BidCancelled {
            fund: bid.fund,
            buyer: bid.buyer,
            id,
            refunded: bid.cash,
        }
        .publish(&env);
        Ok(bid.cash)
    }

    /// Sells exactly `shares` into the best bids, or nothing at all. Fails if
    /// the seller would receive less than `min_cash` after the fee.
    pub fn sell(
        env: Env,
        seller: Address,
        fund: Address,
        shares: i128,
        min_cash: i128,
    ) -> Result<Receipt, Error> {
        seller.require_auth();
        let receipt = walk(&env, &seller, &fund, shares, true)?;
        if receipt.cash < min_cash {
            return Err(Error::BelowMinimum);
        }
        let config = load_config(&env);
        let cash = TokenClient::new(&env, &config.cash);
        let here = env.current_contract_address();
        cash.transfer(&here, MuxedAddress::from(seller.clone()), &receipt.cash);
        // Fees wait here until collected, so a fee account that cannot receive
        // cash never stops a sale.
        if receipt.fee > 0 {
            let fees: i128 = env.storage().instance().get(&Key::Fees).unwrap_or(0);
            env.storage()
                .instance()
                .set(&Key::Fees, &(fees + receipt.fee));
        }
        Sold {
            fund,
            seller,
            shares,
            cash: receipt.cash,
            fee: receipt.fee,
            nav: receipt.nav,
            nav_at: receipt.nav_at,
            fills: receipt.fills.len(),
        }
        .publish(&env);
        Ok(receipt)
    }

    /// Sends the fees collected so far to the fee account. Anyone may call it.
    pub fn collect_fees(env: Env) -> i128 {
        let config = load_config(&env);
        let fees: i128 = env.storage().instance().get(&Key::Fees).unwrap_or(0);
        if fees > 0 {
            env.storage().instance().set(&Key::Fees, &0i128);
            TokenClient::new(&env, &config.cash).transfer(
                &env.current_contract_address(),
                MuxedAddress::from(config.fee_to.clone()),
                &fees,
            );
            FeesCollected {
                to: config.fee_to,
                amount: fees,
            }
            .publish(&env);
        }
        fees
    }

    pub fn fees(env: Env) -> i128 {
        env.storage().instance().get(&Key::Fees).unwrap_or(0)
    }

    /// What `sell` would pay right now. Moves nothing.
    pub fn quote(env: Env, seller: Address, fund: Address, shares: i128) -> Result<Receipt, Error> {
        walk(&env, &seller, &fund, shares, false)
    }

    /// Moves the price guard's reference forward when a day has passed. Anyone
    /// may call it, and it only accepts prices the guard already accepts.
    pub fn sync_reference(env: Env, fund: Address) -> Result<Reference, Error> {
        let mut state = load_fund(&env, &fund)?;
        let price = guard::check_nav(&env, &state)?;
        roll_reference(&env, &fund, &mut state, &price);
        Ok(state.reference)
    }

    /// The price a sale would settle at, or the reason sales are refused.
    pub fn nav(env: Env, fund: Address) -> Result<PriceData, Error> {
        guard::check_cash(&env, &load_config(&env))?;
        guard::check_nav(&env, &load_fund(&env, &fund)?)
    }

    pub fn config(env: Env) -> Config {
        load_config(&env)
    }

    pub fn funds(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&Key::Funds)
            .unwrap_or(Vec::new(&env))
    }

    pub fn fund(env: Env, fund: Address) -> Result<FundState, Error> {
        load_fund(&env, &fund)
    }

    /// Bids a sale would walk through, best price for the seller first.
    pub fn book(env: Env, fund: Address) -> Vec<Bid> {
        let mut out = Vec::new(&env);
        for entry in load_book(&env, &fund).iter() {
            if let Ok(bid) = load_bid(&env, entry.id) {
                out.push_back(bid);
            }
        }
        out
    }

    pub fn bid(env: Env, id: u64) -> Result<Bid, Error> {
        load_bid(&env, id)
    }

    /// One more than the highest bid id ever issued.
    pub fn next_bid(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextBid).unwrap_or(1)
    }
}

/// Walks the book from the lowest discount up. With `settle`, shares move as it
/// goes; without it, the same path only adds up the result.
fn walk(
    env: &Env,
    seller: &Address,
    fund: &Address,
    shares: i128,
    settle: bool,
) -> Result<Receipt, Error> {
    if shares <= 0 {
        return Err(Error::InvalidAmount);
    }
    let config = load_config(env);
    let mut state = load_fund(env, fund)?;
    if state.paused {
        return Err(Error::Paused);
    }
    guard::check_cash(env, &config)?;
    let nav = guard::check_nav(env, &state)?;
    let scale = math::scale(oracle::Client::new(env, &state.settings.oracle).decimals())?;
    if settle {
        roll_reference(env, fund, &mut state, &nav);
    }

    let token = TokenClient::new(env, fund);
    let now = env.ledger().timestamp();
    let mut left = shares;
    let mut gross: i128 = 0;
    let mut fills: Vec<Fill> = Vec::new(env);
    let mut kept: Vec<BookEntry> = Vec::new(env);

    for entry in load_book(env, fund).iter() {
        if left == 0 {
            kept.push_back(entry);
            continue;
        }
        let mut bid = load_bid(env, entry.id)?;
        if bid.expires_at <= now {
            // Drops out of the book. The buyer still gets the cash back with
            // `cancel_bid`.
            continue;
        }
        if bid.buyer == *seller || nav.price > bid.max_nav || !can_hold(env, fund, &bid.buyer) {
            kept.push_back(entry);
            continue;
        }
        let take = left.min(math::shares_for(
            bid.cash,
            nav.price,
            bid.discount_bps,
            scale,
        )?);
        let pay = math::cash_for(take, nav.price, bid.discount_bps, scale)?;
        if take == 0 || pay == 0 {
            kept.push_back(entry);
            continue;
        }
        // A buyer whose trustline is full, or who loses approval in between,
        // must not be able to block everyone queued behind them.
        if settle {
            match token.try_transfer(seller, MuxedAddress::from(bid.buyer.clone()), &take) {
                Ok(Ok(())) => {}
                _ => {
                    kept.push_back(entry);
                    continue;
                }
            }
        }
        bid.cash -= pay;
        bid.bought += take;
        left -= take;
        gross += pay;
        // What is left cannot buy a useful amount: out of the book, still
        // refundable.
        let spent = bid.cash < config.min_bid / 100;
        if settle {
            save_bid(env, &bid);
            Filled {
                fund: fund.clone(),
                buyer: bid.buyer.clone(),
                id: bid.id,
                shares: take,
                cash: pay,
            }
            .publish(env);
        }
        if !spent {
            kept.push_back(entry);
        }
        fills.push_back(Fill {
            id: bid.id,
            buyer: bid.buyer,
            shares: take,
            cash: pay,
            discount_bps: bid.discount_bps,
        });
    }
    if left > 0 {
        return Err(Error::NotEnoughCash);
    }
    if settle {
        save_book(env, fund, &kept);
    }
    let fee = math::fee(gross, config.fee_bps)?;
    Ok(Receipt {
        shares,
        cash: gross - fee,
        fee,
        nav: nav.price,
        nav_at: nav.timestamp,
        fills,
    })
}

/// True when the issuer currently lets `who` receive the fund.
fn can_hold(env: &Env, fund: &Address, who: &Address) -> bool {
    matches!(
        StellarAssetClient::new(env, fund).try_authorized(who),
        Ok(Ok(true))
    )
}

/// Adds a bid behind every bid at the same price or better. A full book first
/// drops bids that cannot trade, then its weakest bid, if the new one beats it.
/// Dropped bids stay refundable, so nobody can hold a place for free.
fn insert_in_book(env: &Env, bid: &Bid, nav: i128) -> Result<(), Error> {
    let now = env.ledger().timestamp();
    let mut open: Vec<Bid> = Vec::new(env);
    for e in load_book(env, &bid.fund).iter() {
        if let Ok(b) = load_bid(env, e.id) {
            if b.expires_at > now {
                open.push_back(b);
            }
        }
    }
    if open.len() >= MAX_BOOK {
        let mut live: Vec<Bid> = Vec::new(env);
        for b in open.iter() {
            if b.max_nav >= nav && can_hold(env, &bid.fund, &b.buyer) {
                live.push_back(b);
            } else {
                publish_outbid(env, &b);
            }
        }
        open = live;
    }
    if open.len() >= MAX_BOOK {
        let (at, weakest) = weakest(&open).ok_or(Error::BookFull)?;
        let better = bid.discount_bps < weakest.discount_bps
            || (bid.discount_bps == weakest.discount_bps && bid.cash > weakest.cash);
        if !better {
            return Err(Error::BookFull);
        }
        open.remove(at);
        publish_outbid(env, &weakest);
    }

    let mut book: Vec<BookEntry> = Vec::new(env);
    for b in open.iter() {
        book.push_back(BookEntry {
            id: b.id,
            discount_bps: b.discount_bps,
        });
    }
    let at = book
        .iter()
        .position(|e| e.discount_bps > bid.discount_bps)
        .map_or(book.len(), |i| i as u32);
    book.insert(
        at,
        BookEntry {
            id: bid.id,
            discount_bps: bid.discount_bps,
        },
    );
    save_book(env, &bid.fund, &book);
    Ok(())
}

/// The bid with the highest discount; among equals the least cash, then the
/// newest.
fn weakest(bids: &Vec<Bid>) -> Option<(u32, Bid)> {
    let mut out: Option<(u32, Bid)> = None;
    for (i, b) in bids.iter().enumerate() {
        let weaker = out.as_ref().is_none_or(|(_, w)| {
            b.discount_bps > w.discount_bps
                || (b.discount_bps == w.discount_bps && b.cash <= w.cash)
        });
        if weaker {
            out = Some((i as u32, b));
        }
    }
    out
}

fn publish_outbid(env: &Env, bid: &Bid) {
    BidOutbid {
        fund: bid.fund.clone(),
        id: bid.id,
    }
    .publish(env);
}

fn roll_reference(env: &Env, fund: &Address, state: &mut FundState, price: &PriceData) {
    if price.timestamp >= state.reference.at + guard::DAY {
        state.reference = Reference {
            price: price.price,
            at: price.timestamp,
        };
        save_fund(env, fund, state);
    }
}

fn load_config(env: &Env) -> Config {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL / 2, INSTANCE_TTL);
    env.storage().instance().get(&Key::Config).unwrap()
}

fn load_fund(env: &Env, fund: &Address) -> Result<FundState, Error> {
    let key = Key::Fund(fund.clone());
    let state = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::UnknownFund)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, BID_TTL / 2, BID_TTL);
    Ok(state)
}

fn save_fund(env: &Env, fund: &Address, state: &FundState) {
    let key = Key::Fund(fund.clone());
    env.storage().persistent().set(&key, state);
    env.storage()
        .persistent()
        .extend_ttl(&key, BID_TTL / 2, BID_TTL);
}

fn load_bid(env: &Env, id: u64) -> Result<Bid, Error> {
    env.storage()
        .persistent()
        .get(&Key::Bid(id))
        .ok_or(Error::UnknownBid)
}

fn save_bid(env: &Env, bid: &Bid) {
    let key = Key::Bid(bid.id);
    env.storage().persistent().set(&key, bid);
    env.storage()
        .persistent()
        .extend_ttl(&key, BID_TTL, BID_TTL);
}

fn load_book(env: &Env, fund: &Address) -> Vec<BookEntry> {
    env.storage()
        .persistent()
        .get(&Key::Book(fund.clone()))
        .unwrap_or(Vec::new(env))
}

fn save_book(env: &Env, fund: &Address, book: &Vec<BookEntry>) {
    let key = Key::Book(fund.clone());
    env.storage().persistent().set(&key, book);
    env.storage()
        .persistent()
        .extend_ttl(&key, BID_TTL, BID_TTL);
}
