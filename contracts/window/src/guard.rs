//! Every sale passes these checks first. A wrong price is the one thing that
//! could move money unfairly, so anything doubtful stops the sale.
use soroban_sdk::{Address, Env};

use crate::{
    math,
    oracle::{self, Asset, PriceData},
    types::{Config, Error, FundState},
};

pub const DAY: u64 = 86_400;
const MAX_CLOCK_SKEW: u64 = 60;
/// After this long without an accepted price the allowed band stops growing.
const MAX_BAND_DAYS: u64 = 10;

pub fn fresh_price(
    env: &Env,
    oracle: &Address,
    feed: &Asset,
    max_age: u64,
) -> Result<PriceData, Error> {
    let data = match oracle::Client::new(env, oracle).try_lastprice(feed) {
        Ok(Ok(Some(data))) if data.price > 0 => data,
        _ => return Err(Error::NoPrice),
    };
    let now = env.ledger().timestamp();
    if data.timestamp > now + MAX_CLOCK_SKEW {
        return Err(Error::PriceFromFuture);
    }
    if now.saturating_sub(data.timestamp) > max_age {
        return Err(Error::StalePrice);
    }
    Ok(data)
}

/// A fund's NAV creeps; it does not jump. The reference only moves once a day,
/// so a broken feed cannot walk the price away in many small steps.
pub fn check_nav(env: &Env, state: &FundState) -> Result<PriceData, Error> {
    let s = &state.settings;
    let data = fresh_price(env, &s.oracle, &s.feed, s.max_age_secs)?;
    let days = 1 + (data.timestamp.saturating_sub(state.reference.at) / DAY).min(MAX_BAND_DAYS - 1);
    if math::off_by_more_than(
        data.price,
        state.reference.price,
        s.max_move_bps as i128 * days as i128,
    )? {
        return Err(Error::PriceJump);
    }
    Ok(data)
}

/// NAV is in dollars but buyers pay in a stablecoin, so one must be worth the
/// other.
pub fn check_cash(env: &Env, config: &Config) -> Result<(), Error> {
    let data = fresh_price(
        env,
        &config.cash_oracle,
        &config.cash_feed,
        config.cash_max_age_secs,
    )?;
    let one = math::scale(oracle::Client::new(env, &config.cash_oracle).decimals())?;
    if math::off_by_more_than(data.price, one, config.max_depeg_bps as i128)? {
        return Err(Error::CashOffPeg);
    }
    Ok(())
}
