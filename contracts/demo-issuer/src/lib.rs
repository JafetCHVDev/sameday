//! Testnet only. Plays the part of the fund issuer so anyone can try the app:
//! it is the admin of the demo assets, approves whoever asks and hands out test
//! balances. A real issuer does this after checking the investor's identity.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::StellarAssetClient, Address, Env,
    Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyServedToday = 1,
    UnknownFund = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grant {
    pub token: Address,
    pub amount: i128,
    /// Funds need the issuer's approval before anyone can hold them.
    pub needs_approval: bool,
}

#[contracttype]
enum Key {
    Grants,
    Served(Address),
}

const DAY: u32 = 17_280;

#[contract]
pub struct DemoIssuer;

#[contractimpl]
impl DemoIssuer {
    pub fn __constructor(env: Env, grants: Vec<Grant>) {
        env.storage().instance().set(&Key::Grants, &grants);
    }

    /// Approves `investor` for every demo fund and mints the test balances.
    pub fn onboard(env: Env, investor: Address) -> Result<(), Error> {
        investor.require_auth();
        let key = Key::Served(investor.clone());
        if env.storage().temporary().has(&key) {
            return Err(Error::AlreadyServedToday);
        }
        env.storage().temporary().set(&key, &true);
        env.storage().temporary().extend_ttl(&key, DAY, DAY);
        env.storage().instance().extend_ttl(60 * DAY, 120 * DAY);
        for grant in Self::grants(env.clone()).iter() {
            let token = StellarAssetClient::new(&env, &grant.token);
            if grant.needs_approval {
                token.set_authorized(&investor, &true);
            }
            token.mint(&investor, &grant.amount);
        }
        Ok(())
    }

    /// Lets an investor see what a freeze by the issuer does to their own
    /// account. Nobody can freeze anybody else.
    pub fn set_own_freeze(
        env: Env,
        investor: Address,
        fund: Address,
        frozen: bool,
    ) -> Result<(), Error> {
        investor.require_auth();
        if !Self::grants(env.clone())
            .iter()
            .any(|g| g.needs_approval && g.token == fund)
        {
            return Err(Error::UnknownFund);
        }
        StellarAssetClient::new(&env, &fund).set_authorized(&investor, &!frozen);
        Ok(())
    }

    pub fn grants(env: Env) -> Vec<Grant> {
        env.storage().instance().get(&Key::Grants).unwrap()
    }
}
