//! Share and cash amounts use the same number of decimals (checked when a fund
//! is listed), so the only scale left is the oracle's. Everything rounds down:
//! a buyer never pays more than their price, and the dust is below 1e-7.
use crate::types::Error;

pub const BPS: i128 = 10_000;

pub fn scale(decimals: u32) -> Result<i128, Error> {
    10i128.checked_pow(decimals).ok_or(Error::Overflow)
}

fn net_price(nav: i128, discount_bps: u32) -> Result<i128, Error> {
    nav.checked_mul(BPS - discount_bps as i128)
        .ok_or(Error::Overflow)
}

pub fn cash_for(shares: i128, nav: i128, discount_bps: u32, scale: i128) -> Result<i128, Error> {
    let net = net_price(nav, discount_bps)?;
    Ok(shares.checked_mul(net).ok_or(Error::Overflow)? / (scale * BPS))
}

pub fn shares_for(cash: i128, nav: i128, discount_bps: u32, scale: i128) -> Result<i128, Error> {
    let net = net_price(nav, discount_bps)?;
    Ok(cash.checked_mul(scale * BPS).ok_or(Error::Overflow)? / net)
}

pub fn fee(gross: i128, fee_bps: u32) -> Result<i128, Error> {
    Ok(gross.checked_mul(fee_bps as i128).ok_or(Error::Overflow)? / BPS)
}

pub fn off_by_more_than(value: i128, target: i128, bps: i128) -> Result<bool, Error> {
    let gap = value.checked_sub(target).ok_or(Error::Overflow)?.abs();
    Ok(gap.checked_mul(BPS).ok_or(Error::Overflow)?
        > target.checked_mul(bps).ok_or(Error::Overflow)?)
}
