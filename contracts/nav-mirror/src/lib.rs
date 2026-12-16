//! Testnet only. RedStone publishes fund NAVs on Stellar mainnet, not on
//! testnet, so a relayer copies the mainnet price and its original timestamp
//! here. It serves the same SEP-40 calls, so on mainnet the window points at
//! RedStone directly and this contract is not needed.
#![no_std]
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Relayer,
    Decimals,
    Price(Asset),
    Assets,
}

#[contractevent]
pub struct PriceMirrored {
    #[topic]
    pub asset: Asset,
    pub price: i128,
    pub timestamp: u64,
}

const TTL: u32 = 120 * 17_280;

#[contract]
pub struct NavMirror;

#[contractimpl]
impl NavMirror {
    pub fn __constructor(env: Env, relayer: Address, decimals: u32) {
        env.storage().instance().set(&Key::Relayer, &relayer);
        env.storage().instance().set(&Key::Decimals, &decimals);
    }

    pub fn set_price(env: Env, asset: Asset, price: i128, timestamp: u64) {
        let relayer: Address = env.storage().instance().get(&Key::Relayer).unwrap();
        relayer.require_auth();
        let key = Key::Price(asset.clone());
        let mut assets = Self::assets(env.clone());
        if !assets.contains(&asset) {
            assets.push_back(asset.clone());
            env.storage().instance().set(&Key::Assets, &assets);
        }
        env.storage()
            .persistent()
            .set(&key, &PriceData { price, timestamp });
        env.storage().persistent().extend_ttl(&key, TTL / 2, TTL);
        env.storage().instance().extend_ttl(TTL / 2, TTL);
        PriceMirrored {
            asset,
            price,
            timestamp,
        }
        .publish(&env);
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().persistent().get(&Key::Price(asset))
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        env.storage()
            .instance()
            .get(&Key::Assets)
            .unwrap_or(Vec::new(&env))
    }
}
