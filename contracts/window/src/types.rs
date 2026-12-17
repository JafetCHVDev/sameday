use soroban_sdk::{contracterror, contractevent, contracttype, Address, Vec};

use crate::oracle::Asset;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    UnknownFund = 2,
    UnknownBid = 3,
    Paused = 4,
    InvalidAmount = 5,
    BidTooSmall = 6,
    DiscountTooHigh = 7,
    BadExpiry = 8,
    BuyerNotApproved = 9,
    BookFull = 10,
    /// The bids that can trade now do not add up to the size asked for.
    NotEnoughCash = 11,
    BelowMinimum = 12,
    NoPrice = 13,
    StalePrice = 14,
    PriceFromFuture = 15,
    /// NAV moved further than this fund can plausibly move.
    PriceJump = 16,
    /// The settlement dollar is too far from one dollar.
    CashOffPeg = 17,
    Overflow = 18,
    /// A bid whose highest NAV is below today's could never trade.
    MaxNavTooLow = 19,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub cash: Address,
    pub fee_to: Address,
    pub fee_bps: u32,
    pub min_bid: i128,
    pub cash_oracle: Address,
    pub cash_feed: Asset,
    pub cash_max_age_secs: u64,
    pub max_depeg_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundSettings {
    pub oracle: Address,
    pub feed: Asset,
    pub max_age_secs: u64,
    /// Largest NAV move accepted per day since the reference price.
    pub max_move_bps: u32,
    /// Days the issuer takes to pay a redemption. Informational: lets clients
    /// turn a discount into a yearly yield.
    pub redemption_days: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reference {
    pub price: i128,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundState {
    pub settings: FundSettings,
    pub paused: bool,
    pub reference: Reference,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bid {
    pub id: u64,
    pub buyer: Address,
    pub fund: Address,
    /// Unspent cash the contract holds for this bid.
    pub cash: i128,
    pub discount_bps: u32,
    pub max_nav: i128,
    pub expires_at: u64,
    pub bought: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BookEntry {
    pub id: u64,
    pub discount_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Fill {
    pub id: u64,
    pub buyer: Address,
    pub shares: i128,
    pub cash: i128,
    pub discount_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub shares: i128,
    /// Cash to the seller, after the fee.
    pub cash: i128,
    pub fee: i128,
    pub nav: i128,
    pub nav_at: u64,
    pub fills: Vec<Fill>,
}

#[contracttype]
pub enum Key {
    Config,
    NextBid,
    Funds,
    Fund(Address),
    Book(Address),
    Bid(u64),
    Fees,
}

#[contractevent]
pub struct FundListed {
    #[topic]
    pub fund: Address,
    pub nav: i128,
}

#[contractevent]
pub struct FundPaused {
    #[topic]
    pub fund: Address,
    pub paused: bool,
}

#[contractevent]
pub struct BidPlaced {
    #[topic]
    pub fund: Address,
    #[topic]
    pub buyer: Address,
    pub id: u64,
    pub cash: i128,
    pub discount_bps: u32,
    pub expires_at: u64,
}

#[contractevent]
pub struct BidCancelled {
    #[topic]
    pub fund: Address,
    #[topic]
    pub buyer: Address,
    pub id: u64,
    pub refunded: i128,
}

#[contractevent]
pub struct BidOutbid {
    #[topic]
    pub fund: Address,
    pub id: u64,
}

#[contractevent]
pub struct Filled {
    #[topic]
    pub fund: Address,
    #[topic]
    pub buyer: Address,
    pub id: u64,
    pub shares: i128,
    pub cash: i128,
}

#[contractevent]
pub struct Sold {
    #[topic]
    pub fund: Address,
    #[topic]
    pub seller: Address,
    pub shares: i128,
    pub cash: i128,
    pub fee: i128,
    pub nav: i128,
    pub nav_at: u64,
    pub fills: u32,
}

#[contractevent]
pub struct FeesCollected {
    #[topic]
    pub to: Address,
    pub amount: i128,
}
